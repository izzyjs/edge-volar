import path from 'node:path'
import * as vscode from 'vscode'
import { LanguageClient, TransportKind, type ServerOptions } from 'vscode-languageclient/node.js'
import { findProjectRoot, findTemplateLinks, viewRootsFor } from './ts_links.ts'

let client: LanguageClient | undefined
let activeHybridMode = false

const bootedRoots = new Map<string, Promise<void>>()

type TsServerBody = Record<string, unknown> | null

function unwrapTsResponse(res: unknown): { retryable: boolean; body: TsServerBody } {
  if (!res || typeof res !== 'object') {
    return { retryable: true, body: null }
  }

  const obj = res as { type?: string; success?: boolean; message?: string; body?: TsServerBody }

  if (obj.type === 'noServer' || obj.type === 'cancelled' || obj.type === 'noContent') {
    return { retryable: true, body: null }
  }

  if (obj.success === false) {
    throw new Error(String(obj.message ?? 'Unrecognized command'))
  }

  if ('body' in obj) {
    return { retryable: false, body: obj.body ?? null }
  }

  return { retryable: false, body: res as TsServerBody }
}

/**
 * Ensures VS Code's tsserver has loaded edge-volar-ts-plugin for a project (needed when a .edge file is opened
 * before any .ts file in that workspace) by briefly opening an in-memory anchor file under projectRoot.
 */
function bootTsPlugin(projectRoot: string): Promise<void> {
  const existing = bootedRoots.get(projectRoot)

  if (existing) {
    return existing
  }

  const anchor = path.join(projectRoot, '__edge_boot__.ts').replaceAll('\\', '/')

  const promise = (async () => {
    try {
      await vscode.commands.executeCommand('typescript.tsserverRequest', 'updateOpen', {
        openFiles: [
          {
            file: anchor,
            fileContent: 'export {}\n',
            scriptKindName: 'TS',
            projectRootPath: projectRoot.replaceAll('\\', '/'),
          },
        ],
      })
      await vscode.commands.executeCommand('typescript.tsserverRequest', 'updateOpen', {
        closedFiles: [anchor],
      })
    } catch {
      bootedRoots.delete(projectRoot)
    }
  })()

  bootedRoots.set(projectRoot, promise)

  return promise
}

async function sendToTsServer(command: string, args: unknown): Promise<TsServerBody> {
  const root = (args as { projectRoot?: string } | undefined)?.projectRoot

  const run = async () => {
    const res = await vscode.commands.executeCommand('typescript.tsserverRequest', command, args)

    return unwrapTsResponse(res)
  }

  try {
    const first = await run()

    if (first.retryable && root) {
      await bootTsPlugin(root)

      return (await run()).body
    }

    return first.body
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)

    if (root && /unrecognized|not found|unknown command/i.test(message)) {
      await bootTsPlugin(root)

      try {
        return (await run()).body
      } catch {
        return null
      }
    }

    return null
  }
}

async function resolveHybridMode(): Promise<boolean> {
  const configured = vscode.workspace.getConfiguration('edgeLsp').get('hybridMode', true)

  if (!configured) {
    return false
  }

  const tsExt = vscode.extensions.getExtension('vscode.typescript-language-features')

  if (!tsExt) {
    return false
  }

  try {
    if (!tsExt.isActive) {
      await tsExt.activate()
    }

    return true
  } catch {
    return false
  }
}

function createClient(context: vscode.ExtensionContext, hybridMode: boolean) {
  const module = context.asAbsolutePath('dist/server.cjs')

  const serverOptions: ServerOptions = {
    run: { module, transport: TransportKind.stdio },
    debug: { module, transport: TransportKind.stdio, options: { execArgv: ['--nolazy', '--inspect=6011'] } },
  }

  const lc = new LanguageClient('edgeLsp', 'Edge LSP', serverOptions, {
    documentSelector: [{ scheme: 'file', language: 'edge' }],
    // plug-ins run code from the project's dependencies: not in Restricted Mode
    initializationOptions: { trusted: vscode.workspace.isTrusted, hybridMode },
    outputChannelName: 'Edge LSP',
  })

  if (hybridMode) {
    lc.onNotification('tsserver/request', async (payload: { id: number; command: string; args: unknown }) => {
      const result = await sendToTsServer(payload.command, payload.args)
      void lc.sendNotification('tsserver/response', { id: payload.id, result })
    })
  }

  return lc
}

async function start(context: vscode.ExtensionContext) {
  if (!vscode.workspace.getConfiguration('edgeLsp').get('enable', true)) {
    return
  }

  bootedRoots.clear()
  activeHybridMode = await resolveHybridMode()
  client = createClient(context, activeHybridMode)
  await client.start()
}

async function stop() {
  const current = client
  client = undefined
  await current?.stop()
}

function registerTsTemplateLinks(): vscode.Disposable {
  const selector: vscode.DocumentSelector = [
    { scheme: 'file', language: 'typescript' },
    { scheme: 'file', language: 'javascript' },
  ]

  return vscode.languages.registerDocumentLinkProvider(selector, {
    provideDocumentLinks(document) {
      const root = findProjectRoot(document.uri.fsPath)

      if (!root) {
        return []
      }

      const viewRoots = viewRootsFor(root)

      return findTemplateLinks(document.getText(), viewRoots).map((link) => {
        const range = new vscode.Range(document.positionAt(link.start), document.positionAt(link.end))

        return new vscode.DocumentLink(range, vscode.Uri.file(link.target))
      })
    },
  })
}

export async function activate(context: vscode.ExtensionContext) {
  const restart = async () => {
    if (activeHybridMode) {
      await vscode.commands.executeCommand('typescript.restartTsServer')
    }

    await stop()
    await start(context)
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('edgeLsp.restart', restart),
    vscode.workspace.onDidGrantWorkspaceTrust(restart),
    vscode.workspace.onDidChangeConfiguration(async (e) => {
      if (e.affectsConfiguration('edgeLsp.enable') || e.affectsConfiguration('edgeLsp.hybridMode')) {
        await restart()
      }
    }),
    registerTsTemplateLinks(),
  )
  await start(context)
}

export function deactivate() {
  return stop()
}
