import { spawn } from 'node:child_process'
// The language server over stdio, as an editor drives it, on a copy of tests/fixtures/workspace.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test } from '@japa/runner'
import {
  createProtocolConnection,
  StreamMessageReader,
  StreamMessageWriter,
  type FileSystemWatcher,
} from 'vscode-languageserver-protocol/node'

// EDGE_VOLAR_SERVER runs the same checks on a bundle (packages/vscode/dist/server.cjs) instead of the sources
const SERVER = process.env.EDGE_VOLAR_SERVER ?? fileURLToPath(new URL('../bin/server.ts', import.meta.url))
const FIXTURE = fileURLToPath(new URL('./fixtures/workspace', import.meta.url))

/** The textDocument/* requests below all name the open template. */
interface RequestParams {
  textDocument: { uri: string }
  position?: { line: number; character: number }
}

interface Located {
  uri?: string
  targetUri?: string
  range?: { start: { line: number } }
  targetSelectionRange?: { start: { line: number } }
}

function copyFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-volar-lsp-'))
  fs.cpSync(FIXTURE, root, { recursive: true })

  return root
}

async function startServer(root: string, trusted: boolean) {
  const proc = spawn(process.execPath, ['--conditions=source', '--import=@poppinss/ts-exec', SERVER, '--stdio'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })

  const conn = createProtocolConnection(new StreamMessageReader(proc.stdout), new StreamMessageWriter(proc.stdin))
  const logs: string[] = []
  const watchers: FileSystemWatcher[] = []
  conn.onNotification('window/logMessage', (m: { message: string }) => {
    logs.push(m.message)
  })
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
    workspaceFolders: [{ uri: rootUri, name: 'workspace' }],
    capabilities: {
      textDocument: { diagnostic: {}, completion: {}, hover: { contentFormat: ['markdown'] }, definition: {} },
      workspace: { didChangeWatchedFiles: { dynamicRegistration: true } },
    },
    initializationOptions: { trusted },
  })
  conn.sendNotification('initialized', {})

  const file = path.join(root, 'resources/views/counter.edge')
  const uri = pathToFileURL(file).href
  const src = fs.readFileSync(file, 'utf8')
  conn.sendNotification('textDocument/didOpen', { textDocument: { uri, languageId: 'edge', version: 1, text: src } })

  const request = <T>(method: string, params: RequestParams) => conn.sendRequest<T>(method, params)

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

  return { conn, logs, watchers, uri, src, request, stop }
}

/** LSP position of the nth occurrence of needle in text, moved by delta characters */
function positionOf(text: string, needle: string, delta = 0) {
  const before = text.slice(0, text.indexOf(needle) + delta).split('\n')

  return { line: before.length - 1, character: (before.at(-1) ?? '').length }
}

const at = (p: { line: number; character: number }) => `${p.line + 1}:${p.character + 1}`

type Server = Awaited<ReturnType<typeof startServer>>

async function diagnosticStarts(server: Server) {
  const report = await server.request<{
    items?: { range: { start: { line: number; character: number } } }[]
  }>('textDocument/diagnostic', { textDocument: { uri: server.uri } })

  return (report.items ?? []).map((d) => at(d.range.start))
}

async function completionLabels(server: Server, position: { line: number; character: number }) {
  const list = await server.request<{ items: { label: string }[] } | { label: string }[] | null>(
    'textDocument/completion',
    { textDocument: { uri: server.uri }, position },
  )

  const items = Array.isArray(list) ? list : (list?.items ?? [])

  return items.map((i) => i.label)
}

async function definitions(server: Server, position: { line: number; character: number }) {
  const result = await server.request<Located | Located[] | null>('textDocument/definition', {
    textDocument: { uri: server.uri },
    position,
  })

  return [result].flat().filter((d): d is Located => !!d)
}

test.group('language server (trusted workspace)', (group) => {
  let root: string
  let server: Server

  group.setup(async () => {
    root = copyFixture()
    server = await startServer(root, true)

    return async () => {
      await server.stop()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('syncs runtime, plug-in and views typings into node_modules/.edge-lsp', ({ assert }) => {
    const out = path.join(root, 'node_modules/.edge-lsp')

    for (const f of ['runtime.d.ts', 'fixture.d.ts', 'views.d.ts']) {
      assert.isTrue(fs.existsSync(path.join(out, f)), f)
    }

    assert.include(fs.readFileSync(path.join(out, 'views.d.ts'), 'utf8'), "'components/ui/button'")
  })

  test('reports a prop outside the component Props and a name outside the state', async ({ assert }) => {
    const starts = await diagnosticStarts(server)
    assert.includeMembers(starts, [at(positionOf(server.src, "size: 'xl'")), at(positionOf(server.src, 'contt'))])
    assert.notInclude(starts, at(positionOf(server.src, '{{ count', 3)))
    assert.notInclude(starts, at(positionOf(server.src, 'item.name', 5)))
  })

  test('hover reads the type from the plug-in state', async ({ assert }) => {
    const hover = await server.request('textDocument/hover', {
      textDocument: { uri: server.uri },
      position: positionOf(server.src, '{{ count', 5),
    })

    assert.match(JSON.stringify(hover), /number/)
  })

  test('completes prop values (TypeScript) and HTML tags (HTML service)', async ({ assert }) => {
    const values = await completionLabels(server, positionOf(server.src, "size: 'xl'", 7))
    assert.includeMembers(values, ['sm', 'md'])
    const tags = await completionLabels(server, positionOf(server.src, '<di', 3))
    assert.include(tags, 'div')
  })

  test('go-to opens the state class and the component template', async ({ assert }) => {
    const toClass = await definitions(server, positionOf(server.src, '{{ count', 5))
    assert.isTrue(toClass.some((d) => /app\/counter\.ts$/.test(d.uri ?? d.targetUri ?? '')))
    const toComponent = await definitions(server, positionOf(server.src, 'ui.button', 3))
    assert.isTrue(toComponent.some((d) => (d.uri ?? d.targetUri ?? '').endsWith('components/ui/button.edge')))
  })

  test('go-to follows a state class edited on disk', async ({ assert }) => {
    assert.isTrue(server.watchers.some((w) => /\bts\b/.test(String(w.globPattern))))

    const line = async () => {
      const found = await definitions(server, positionOf(server.src, '{{ count', 5))
      const d = found.find((x) => /counter\.ts$/.test(x.uri ?? x.targetUri ?? ''))

      return (d?.targetSelectionRange ?? d?.range)?.start.line
    }

    const before = await line()
    const cls = path.join(root, 'app/counter.ts')
    fs.writeFileSync(cls, `\n\n\n${fs.readFileSync(cls, 'utf8')}`)
    server.conn.sendNotification('workspace/didChangeWatchedFiles', {
      changes: [{ uri: pathToFileURL(cls).href, type: 2 }],
    })
    await new Promise((r) => setTimeout(r, 100))
    const after = await line()
    assert.equal(after, (before ?? 0) + 3)
  })

  test('keeps completing after an edit leaves a mustache open', async ({ assert }) => {
    const edited = server.src.replace('{{ item.name }}', '{{ item.')
    server.conn.sendNotification('textDocument/didChange', {
      textDocument: { uri: server.uri, version: 2 },
      contentChanges: [{ text: edited }],
    })
    const labels = await completionLabels(server, positionOf(edited, '{{ item.', 8))
    assert.includeMembers(labels, ['name', 'id'])
  })
})

test.group('language server (Restricted Mode)', () => {
  test('loads no plug-in, writes nothing and still answers', async ({ assert }) => {
    const root = copyFixture()
    const server = await startServer(root, false)

    try {
      const starts = await diagnosticStarts(server)
      assert.isArray(starts)
      assert.isTrue(server.logs.some((l) => l.includes('plug-ins disabled')))
      assert.isFalse(fs.existsSync(path.join(root, 'node_modules/.edge-lsp')))
    } finally {
      await server.stop()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
