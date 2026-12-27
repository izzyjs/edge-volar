// Zero-dependency LSP stdio client that drives the bundled Edge (Volar) language server.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { DiagnosticSeverity, EdgeDiagnostic } from './protocol.ts'

interface LspPosition {
  line: number
  character: number
}

interface LspRange {
  start: LspPosition
  end: LspPosition
}

interface LspDiagnostic {
  range: LspRange
  severity?: number
  code?: number | string
  source?: string
  message: string
}

interface JsonRpcMessage {
  jsonrpc?: string
  id?: number | string
  method?: string
  params?: unknown
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

export interface EdgeLspSession {
  readonly rootDir: string
  checkFile(filePath: string, text?: string): Promise<EdgeDiagnostic[]>
  checkWorkspace(maxFiles?: number): Promise<{ filesChecked: number; diagnostics: EdgeDiagnostic[] }>
  notifyFileSaved(filePath: string): void
  stop(): Promise<void>
}

export interface StartSessionOptions {
  trusted: boolean
  log?: (message: string) => void
  serverPath?: string
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.adonisjs',
  '.orca',
  '.next',
  '.nuxt',
  'tmp',
  'coverage',
  'vendor',
])

const MAX_EDGE_FILES = 300

export function resolveServerPath(): string {
  if (process.env.EDGE_VOLAR_SERVER && fs.existsSync(process.env.EDGE_VOLAR_SERVER)) {
    return process.env.EDGE_VOLAR_SERVER
  }

  const candidates = [
    fileURLToPath(new URL('../dist/server.cjs', import.meta.url)),
    fileURLToPath(new URL('../../language_server/build/bin/server.js', import.meta.url)),
  ]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }

  throw new Error(
    'Edge (Volar) language server bundle not found (expected dist/server.cjs). Run `npm run build -w orca-edge-volar`.',
  )
}

/**
 * Orca hosts plugins in `orca-runtime`, a Bun binary that cannot run script files, so
 * `process.execPath` is only usable when it is a real Node (or Electron) executable.
 */
export function resolveNodePath(execPath = process.execPath): string {
  if (process.env.EDGE_VOLAR_NODE) {
    return process.env.EDGE_VOLAR_NODE
  }

  if (!path.basename(execPath).startsWith('orca-runtime')) {
    return execPath
  }

  // shortcut: only the macOS bundle layout is known, add the others once checked on Windows/Linux
  const electron = path.resolve(path.dirname(execPath), '../../../MacOS/Orca')

  return fs.existsSync(electron) ? electron : 'node'
}

export function findEdgeFiles(rootDir: string, maxFiles = MAX_EDGE_FILES): string[] {
  const results: string[] = []

  const walk = (dir: string) => {
    if (results.length >= maxFiles) {
      return
    }

    let entries: fs.Dirent[]

    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }

    entries.sort((a, b) => a.name.localeCompare(b.name))

    for (const entry of entries) {
      if (results.length >= maxFiles) {
        return
      }

      const fullPath = path.join(dir, entry.name)

      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
          walk(fullPath)
        }
      } else if (entry.isFile() && entry.name.endsWith('.edge')) {
        results.push(fullPath)
      }
    }
  }

  walk(rootDir)

  return results
}

function toSeverity(code?: number): DiagnosticSeverity {
  switch (code) {
    case 1:
      return 'error'
    case 2:
      return 'warning'
    case 3:
      return 'info'
    case 4:
      return 'hint'
    default:
      return 'error'
  }
}

function toWorkspaceRelativePath(rootDir: string, filePath: string): string {
  const rel = path.relative(rootDir, filePath)

  return rel.split(path.sep).join('/')
}

function normalizeDiagnostics(rootDir: string, filePath: string, items: LspDiagnostic[]): EdgeDiagnostic[] {
  const relFile = toWorkspaceRelativePath(rootDir, filePath)

  return items.map((item, idx) => {
    const line = (item.range?.start?.line ?? 0) + 1
    const column = (item.range?.start?.character ?? 0) + 1
    const endLine = (item.range?.end?.line ?? 0) + 1
    const endColumn = (item.range?.end?.character ?? 0) + 1
    const code = item.code !== undefined && item.code !== null ? String(item.code) : null
    const source = typeof item.source === 'string' && item.source.length > 0 ? item.source : null

    return {
      id: `${relFile}:${line}:${column}:${idx}`,
      file: relFile,
      line,
      column,
      endLine,
      endColumn,
      severity: toSeverity(item.severity),
      message: item.message,
      code,
      source,
    }
  })
}

class StdioJsonRpcClient {
  #proc: ChildProcessWithoutNullStreams
  #nextId = 1
  #buffer: Buffer = Buffer.alloc(0)
  #pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  #closed = false
  #stderrTail = ''
  #log?: (message: string) => void

  constructor(proc: ChildProcessWithoutNullStreams, log?: (message: string) => void) {
    this.#proc = proc
    this.#log = log

    proc.stdout.on('data', (chunk: Buffer) => this.#onData(chunk))
    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim()

      if (text) {
        this.#stderrTail = `${this.#stderrTail}\n${text}`.trim().slice(-500)
        this.#log?.(`[edge-lsp stderr] ${text}`)
      }
    })
    proc.on('error', (err) => {
      this.#failAll(new Error(`Edge LSP process error: ${err.message}`))
    })
    // `close` rather than `exit`: stderr is fully read by then
    proc.on('close', (code, signal) => {
      const reason = this.#stderrTail ? `: ${this.#stderrTail}` : ''
      this.#failAll(new Error(`Edge LSP process exited unexpectedly (code=${code}, signal=${signal})${reason}`))
    })
  }

  #failAll(error: Error): void {
    this.#closed = true

    for (const entry of this.#pending.values()) {
      entry.reject(error)
    }

    this.#pending.clear()
  }

  #write(payload: Record<string, unknown>): void {
    if (this.#closed || this.#proc.stdin.destroyed) {
      throw new Error('Edge LSP connection is closed')
    }

    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...payload }), 'utf8')
    const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii')
    this.#proc.stdin.write(Buffer.concat([header, body]))
  }

  #onData(chunk: Buffer): void {
    this.#buffer = Buffer.concat([this.#buffer, chunk])

    while (true) {
      const headerEnd = this.#buffer.indexOf('\r\n\r\n')

      if (headerEnd === -1) {
        return
      }

      const headerText = this.#buffer.subarray(0, headerEnd).toString('ascii')
      const match = /content-length:\s*(\d+)/i.exec(headerText)

      if (!match) {
        this.#buffer = this.#buffer.subarray(headerEnd + 4)
        continue
      }

      const contentLength = Number.parseInt(match[1], 10)
      const bodyStart = headerEnd + 4

      if (this.#buffer.length < bodyStart + contentLength) {
        return
      }

      const bodyBytes = this.#buffer.subarray(bodyStart, bodyStart + contentLength)
      this.#buffer = this.#buffer.subarray(bodyStart + contentLength)

      try {
        const message = JSON.parse(bodyBytes.toString('utf8')) as JsonRpcMessage
        this.#handleMessage(message)
      } catch (err) {
        this.#log?.(`[edge-lsp] failed to parse JSON-RPC frame: ${String(err)}`)
      }
    }
  }

  #handleMessage(message: JsonRpcMessage): void {
    // Server -> Client request (e.g. client/registerCapability): reply null so server does not block
    if (message.id !== undefined && typeof message.method === 'string') {
      try {
        this.#write({ id: message.id, result: null })
      } catch {
        // ignore if closing
      }

      return
    }

    // Response to our request
    if (typeof message.id === 'number') {
      const pending = this.#pending.get(message.id)

      if (pending) {
        this.#pending.delete(message.id)

        if (message.error) {
          pending.reject(new Error(message.error.message ?? 'LSP request failed'))
        } else {
          pending.resolve(message.result)
        }

        return
      }
    }

    // Server notification
    if (message.method === 'window/logMessage') {
      const params = message.params as { message?: string } | undefined

      if (params?.message) {
        this.#log?.(`[edge-lsp] ${params.message}`)
      }
    }
  }

  request<T>(method: string, params?: unknown, timeoutMs = 20_000): Promise<T> {
    if (this.#closed) {
      return Promise.reject(new Error('Edge LSP connection is closed'))
    }

    const id = this.#nextId++

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#pending.delete(id)) {
          reject(new Error(`Edge LSP request "${method}" timed out after ${timeoutMs}ms`))
        }
      }, timeoutMs)

      this.#pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value as T)
        },
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })

      try {
        this.#write({ id, method, params })
      } catch (err) {
        clearTimeout(timer)
        this.#pending.delete(id)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  notify(method: string, params?: unknown): void {
    if (this.#closed) {
      return
    }

    this.#write({ method, params })
  }

  async stop(): Promise<void> {
    if (this.#closed) {
      return
    }

    try {
      await this.request('shutdown', null, 2_000)
    } catch {
      // ignore shutdown errors
    }

    try {
      this.notify('exit')
    } catch {
      // ignore
    }

    this.#closed = true

    const exited = new Promise<void>((resolve) => {
      if (this.#proc.exitCode !== null || this.#proc.killed) {
        resolve()

        return
      }

      this.#proc.once('exit', () => resolve())
    })

    const killer = setTimeout(() => {
      try {
        this.#proc.kill()
      } catch {
        // ignore
      }
    }, 1_500)

    await exited
    clearTimeout(killer)
  }
}

export async function startEdgeLspSession(rootDir: string, options: StartSessionOptions): Promise<EdgeLspSession> {
  const serverPath = options.serverPath ?? resolveServerPath()

  const proc = spawn(resolveNodePath(), [serverPath, '--stdio'], {
    cwd: rootDir,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  const rpc = new StdioJsonRpcClient(proc, options.log)
  const rootUri = pathToFileURL(rootDir).href

  await rpc.request('initialize', {
    processId: process.pid,
    rootUri,
    workspaceFolders: [{ uri: rootUri, name: path.basename(rootDir) }],
    capabilities: {
      textDocument: {
        diagnostic: {},
      },
      workspace: {
        didChangeWatchedFiles: { dynamicRegistration: true },
      },
    },
    initializationOptions: {
      trusted: options.trusted,
      hybridMode: false,
    },
  })
  rpc.notify('initialized', {})

  const openVersions = new Map<string, number>()

  const syncDocument = (filePath: string, text?: string): string => {
    const absPath = path.isAbsolute(filePath) ? filePath : path.join(rootDir, filePath)
    const content = text ?? fs.readFileSync(absPath, 'utf8')
    const uri = pathToFileURL(absPath).href
    const prevVersion = openVersions.get(uri)

    if (prevVersion === undefined) {
      openVersions.set(uri, 1)
      rpc.notify('textDocument/didOpen', {
        textDocument: { uri, languageId: 'edge', version: 1, text: content },
      })
    } else {
      const nextVersion = prevVersion + 1
      openVersions.set(uri, nextVersion)
      rpc.notify('textDocument/didChange', {
        textDocument: { uri, version: nextVersion },
        contentChanges: [{ text: content }],
      })
    }

    return uri
  }

  const checkFile = async (filePath: string, text?: string): Promise<EdgeDiagnostic[]> => {
    const absPath = path.isAbsolute(filePath) ? filePath : path.join(rootDir, filePath)
    const uri = syncDocument(absPath, text)

    const report = await rpc.request<{ items?: LspDiagnostic[] }>('textDocument/diagnostic', {
      textDocument: { uri },
    })

    return normalizeDiagnostics(rootDir, absPath, report?.items ?? [])
  }

  const checkWorkspace = async (
    maxFiles = MAX_EDGE_FILES,
  ): Promise<{ filesChecked: number; diagnostics: EdgeDiagnostic[] }> => {
    const files = findEdgeFiles(rootDir, maxFiles)
    const allDiagnostics: EdgeDiagnostic[] = []

    for (const file of files) {
      const items = await checkFile(file)
      allDiagnostics.push(...items)
    }

    return { filesChecked: files.length, diagnostics: allDiagnostics }
  }

  const notifyFileSaved = (filePath: string): void => {
    const absPath = path.isAbsolute(filePath) ? filePath : path.join(rootDir, filePath)
    rpc.notify('workspace/didChangeWatchedFiles', {
      changes: [{ uri: pathToFileURL(absPath).href, type: 2 }],
    })
  }

  const stop = async (): Promise<void> => {
    openVersions.clear()
    await rpc.stop()
  }

  return {
    rootDir,
    checkFile,
    checkWorkspace,
    notifyFileSaved,
    stop,
  }
}
