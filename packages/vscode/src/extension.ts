import * as vscode from 'vscode'
import { LanguageClient, TransportKind, type ServerOptions } from 'vscode-languageclient/node.js'
import { findProjectRoot, findTemplateLinks, viewRootsFor } from './ts_links.ts'

let client: LanguageClient | undefined

function createClient(context: vscode.ExtensionContext) {
  const module = context.asAbsolutePath('dist/server.cjs')

  const serverOptions: ServerOptions = {
    run: { module, transport: TransportKind.stdio },
    debug: { module, transport: TransportKind.stdio, options: { execArgv: ['--nolazy', '--inspect=6011'] } },
  }

  return new LanguageClient('edgeLsp', 'Edge LSP', serverOptions, {
    documentSelector: [{ scheme: 'file', language: 'edge' }],
    // plug-ins run code from the project's dependencies: not in Restricted Mode
    initializationOptions: { trusted: vscode.workspace.isTrusted },
    outputChannelName: 'Edge LSP',
  })
}

async function start(context: vscode.ExtensionContext) {
  if (!vscode.workspace.getConfiguration('edgeLsp').get('enable', true)) {
    return
  }

  client = createClient(context)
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
    await stop()
    await start(context)
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('edgeLsp.restart', restart),
    vscode.workspace.onDidGrantWorkspaceTrust(restart),
    vscode.workspace.onDidChangeConfiguration(async (e) => {
      if (e.affectsConfiguration('edgeLsp.enable')) {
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
