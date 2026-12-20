import * as vscode from 'vscode'
import { LanguageClient, TransportKind, type ServerOptions } from 'vscode-languageclient/node.js'
import { findProjectRoot, findTemplateLinks, viewRootsFor } from './ts_links.ts'

let client: LanguageClient | undefined
let bootPromise: Promise<boolean> | undefined
let bootDoc: vscode.TextDocument | undefined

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

async function pingTsPlugin(): Promise<boolean> {
  try {
    const res = await vscode.commands.executeCommand('typescript.tsserverRequest', '_edge:ping', {})
    const unwrapped = unwrapTsResponse(res)

    return Boolean(!unwrapped.retryable && unwrapped.body && unwrapped.body.ok === true)
  } catch {
    return false
  }
}

/**
 * Ensures VS Code's tsserver has loaded `edge-volar-ts-plugin` and registered `_edge:*` session handlers.
 * Opening an empty, clean untitled TypeScript document via `openTextDocument` (no initial content, no visible
 * editor tab, so it stays clean with zero save prompt) prompts VS Code's `typescript-language-features`
 * BufferSyncSupport to boot tsserver when a `.edge` file is opened before any `.ts` file.
 */
function ensureTsPluginLoaded(): Promise<boolean> {
  if (bootPromise) {
    return bootPromise
  }

  bootPromise = (async () => {
    const alive = await pingTsPlugin()

    if (alive) {
      return true
    }

    try {
      if (!bootDoc || bootDoc.isClosed) {
        bootDoc = await vscode.workspace.openTextDocument({ language: 'typescript' })
      }
    } catch {
      bootPromise = undefined

      return false
    }

    // Wait for tsserver to create its project and load the global plugin
    for (let attempt = 0; attempt < 16; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 250))
      const ready = await pingTsPlugin()

      if (ready) {
        return true
      }
    }

    bootPromise = undefined

    return false
  })()

  return bootPromise
}

async function sendToTsServer(command: string, args: unknown, token?: vscode.CancellationToken): Promise<TsServerBody> {
  if (token?.isCancellationRequested) {
    return null
  }

  const run = async () => {
    const res = await vscode.commands.executeCommand('typescript.tsserverRequest', command, args, undefined, token)

    return unwrapTsResponse(res)
  }

  try {
    const first = await run()

    if (first.retryable && !token?.isCancellationRequested) {
      bootPromise = undefined
      const loaded = await ensureTsPluginLoaded()

      if (loaded) {
        const retried = await run()

        return retried.body
      }

      return null
    }

    return first.body
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)

    if (!token?.isCancellationRequested && /unrecognized|not found|unknown command/i.test(message)) {
      bootPromise = undefined
      const loaded = await ensureTsPluginLoaded()

      if (loaded) {
        try {
          const retried = await run()

          return retried.body
        } catch {
          return null
        }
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

    return await ensureTsPluginLoaded()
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
    lc.onRequest('tsserver/request', (payload: { command: string; args: unknown }, token) =>
      sendToTsServer(payload.command, payload.args, token),
    )
  }

  return lc
}

async function start(context: vscode.ExtensionContext) {
  if (!vscode.workspace.getConfiguration('edgeLsp').get('enable', true)) {
    return
  }

  bootPromise = undefined
  const hybridMode = await resolveHybridMode()
  client = createClient(context, hybridMode)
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
  const restart = async (restartTs = false) => {
    if (restartTs) {
      await vscode.commands.executeCommand('typescript.restartTsServer')
    }

    await stop()
    await start(context)
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('edgeLsp.restart', () => restart(false)),
    vscode.workspace.onDidGrantWorkspaceTrust(() => restart(false)),
    vscode.workspace.onDidChangeConfiguration(async (e) => {
      if (e.affectsConfiguration('edgeLsp.hybridMode')) {
        await restart(true)
      } else if (e.affectsConfiguration('edgeLsp.enable')) {
        await restart(false)
      }
    }),
    registerTsTemplateLinks(),
  )
  await start(context)
}

export function deactivate() {
  return stop()
}
