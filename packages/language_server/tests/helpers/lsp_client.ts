import { spawn } from 'node:child_process'
// Drives the language server over stdio, as an editor does.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  createProtocolConnection,
  StreamMessageReader,
  StreamMessageWriter,
  type FileSystemWatcher,
} from 'vscode-languageserver-protocol/node'

// EDGE_VOLAR_SERVER runs the same checks on a bundle (packages/vscode/dist/server.cjs) instead of the sources
const SERVER = process.env.EDGE_VOLAR_SERVER ?? fileURLToPath(new URL('../../bin/server.ts', import.meta.url))

export interface Position {
  line: number
  character: number
}

interface Located {
  uri?: string
  targetUri?: string
  range?: { start: Position }
  targetSelectionRange?: { start: Position }
}

/** LSP position of the first occurrence of needle in text, moved by delta characters */
export function positionOf(text: string, needle: string, delta = 0): Position {
  const before = text.slice(0, text.indexOf(needle) + delta).split('\n')

  return { line: before.length - 1, character: (before.at(-1) ?? '').length }
}

/** 1-based "line:col", how diagnostics are compared */
export const at = (p: Position) => `${p.line + 1}:${p.character + 1}`

/** File a location points at, whether the server answered with a Location or a LocationLink */
export const targetOf = (d: Located) => d.uri ?? d.targetUri ?? ''

export type TsServerResult = Record<string, unknown> | null

export async function startServer(
  root: string,
  {
    trusted = true,
    hybridMode = false,
    onTsServerRequest,
  }: {
    trusted?: boolean
    hybridMode?: boolean
    onTsServerRequest?: (command: string, args: unknown) => Promise<TsServerResult>
  } = {},
) {
  const proc = spawn(process.execPath, ['--conditions=source', '--import=@poppinss/ts-exec', SERVER, '--stdio'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })

  const conn = createProtocolConnection(new StreamMessageReader(proc.stdout), new StreamMessageWriter(proc.stdin))
  const logs: string[] = []
  const watchers: FileSystemWatcher[] = []
  conn.onNotification('window/logMessage', (m: { message: string }) => {
    logs.push(m.message)
  })

  if (onTsServerRequest) {
    conn.onRequest('tsserver/request', async (payload: { command: string; args: unknown }) => {
      try {
        return await onTsServerRequest(payload.command, payload.args)
      } catch (error) {
        logs.push(`[test tsserver error] ${error instanceof Error ? error.message : String(error)}`)

        return null
      }
    })
  }

  conn.onRequest(
    'client/registerCapability',
    (p: { registrations: { method: string; registerOptions?: { watchers: FileSystemWatcher[] } }[] }) => {
      for (const r of p.registrations) {
        if (r.method === 'workspace/didChangeWatchedFiles') {
          watchers.push(...(r.registerOptions?.watchers ?? []))
        }
      }

      return null
    },
  )
  conn.listen()
  const rootUri = pathToFileURL(root).href
  await conn.sendRequest('initialize', {
    processId: process.pid,
    rootUri,
    workspaceFolders: [{ uri: rootUri, name: path.basename(root) }],
    capabilities: {
      textDocument: { diagnostic: {}, completion: {}, hover: { contentFormat: ['markdown'] }, definition: {} },
      workspace: { didChangeWatchedFiles: { dynamicRegistration: true } },
    },
    initializationOptions: { trusted, hybridMode },
  })
  conn.sendNotification('initialized', {})

  let version = 0

  /** Opens a file with its disk text, or with text (edits stay in memory). Returns its URI. */
  const open = (file: string, text = fs.readFileSync(file, 'utf8')) => {
    const uri = pathToFileURL(file).href
    version += 1
    conn.sendNotification('textDocument/didOpen', { textDocument: { uri, languageId: 'edge', version, text } })

    return uri
  }

  const change = (uri: string, text: string) => {
    version += 1
    conn.sendNotification('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text }] })
  }

  const close = (uri: string) => {
    conn.sendNotification('textDocument/didClose', { textDocument: { uri } })
  }

  const saved = (files: string[]) =>
    conn.sendNotification('workspace/didChangeWatchedFiles', {
      changes: files.map((f) => ({ uri: pathToFileURL(f).href, type: 2 })),
    })

  const diagnostics = async (uri: string) => {
    const report = await conn.sendRequest<{
      items?: { range: { start: Position }; message: string; code?: number | string; tags?: number[] }[]
    }>('textDocument/diagnostic', { textDocument: { uri } })

    return report.items ?? []
  }

  const completionItems = async (uri: string, position: Position) => {
    const list = await conn.sendRequest<
      | { items: { label: string; detail?: string; documentation?: unknown; data?: unknown }[] }
      | { label: string; detail?: string; documentation?: unknown; data?: unknown }[]
      | null
    >('textDocument/completion', { textDocument: { uri }, position })

    return Array.isArray(list) ? list : (list?.items ?? [])
  }

  const completions = async (uri: string, position: Position) => {
    const items = await completionItems(uri, position)

    return items.map((i) => i.label)
  }

  const resolveCompletion = (item: Record<string, unknown>) =>
    conn.sendRequest<Record<string, unknown>>('completionItem/resolve', item)

  const hover = (uri: string, position: Position) =>
    conn.sendRequest<unknown>('textDocument/hover', { textDocument: { uri }, position })

  const definitions = async (uri: string, position: Position) => {
    const result = await conn.sendRequest<Located | Located[] | null>('textDocument/definition', {
      textDocument: { uri },
      position,
    })

    return [result].flat().filter((d): d is Located => !!d)
  }

  const references = async (uri: string, position: Position) => {
    const result = await conn.sendRequest<Located[] | null>('textDocument/references', {
      textDocument: { uri },
      position,
      context: { includeDeclaration: true },
    })

    return result ?? []
  }

  const prepareRename = (uri: string, position: Position) =>
    conn.sendRequest<{ start: Position; end: Position } | null>('textDocument/prepareRename', {
      textDocument: { uri },
      position,
    })

  const rename = (uri: string, position: Position, newName: string) =>
    conn.sendRequest<{
      changes?: Record<string, { range: { start: Position; end: Position }; newText: string }[]>
    } | null>('textDocument/rename', { textDocument: { uri }, position, newName })

  const signatureHelp = (uri: string, position: Position) =>
    conn.sendRequest<{ signatures?: { label: string }[] } | null>('textDocument/signatureHelp', {
      textDocument: { uri },
      position,
    })

  const documentHighlight = async (uri: string, position: Position) => {
    const result = await conn.sendRequest<{ range: { start: Position; end: Position }; kind?: number }[] | null>(
      'textDocument/documentHighlight',
      { textDocument: { uri }, position },
    )

    return result ?? []
  }

  // shutdown, then exit, then wait for the process: killing it first leaves the exit write on a closed pipe
  const stop = async () => {
    await conn.sendRequest('shutdown')
    const exited = new Promise((resolve) => proc.once('exit', resolve))
    await conn.sendNotification('exit')
    const timer = setTimeout(() => proc.kill(), 2000)
    await exited
    clearTimeout(timer)
    conn.dispose()
  }

  return {
    logs,
    watchers,
    open,
    change,
    close,
    saved,
    diagnostics,
    completionItems,
    completions,
    resolveCompletion,
    hover,
    definitions,
    references,
    prepareRename,
    rename,
    signatureHelp,
    documentHighlight,
    stop,
  }
}

export type Server = Awaited<ReturnType<typeof startServer>>
