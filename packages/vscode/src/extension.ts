import * as vscode from 'vscode'
import { LanguageClient, TransportKind, type ServerOptions } from 'vscode-languageclient/node.js'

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
  )
  await start(context)
}

export function deactivate() {
  return stop()
}
