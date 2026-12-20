// End-to-end Hybrid Mode test: spawns a real tsserver with our bundled edge-volar-ts-plugin and connects it to
// edge-volar-lsp running with `hybridMode: true` (no duplicate TypeScript instance inside the LSP).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { at, positionOf, startServer, targetOf, type Server, type TsServerResult } from './helpers/lsp_client.ts'

const require = createRequire(import.meta.url)
const FIXTURE = fileURLToPath(new URL('./fixtures/workspace', import.meta.url))
const VSCODE_DIR = fileURLToPath(new URL('../../vscode', import.meta.url))
const TSSERVER = path.join(path.dirname(require.resolve('typescript')), 'tsserver.js')

/** Minimal stdio JSON-Content-Length client for a real `tsserver` child process. */
function startTsServer(probeDir: string) {
  const proc = spawn(
    process.execPath,
    [TSSERVER, '--globalPlugins', 'edge-volar-ts-plugin', '--pluginProbeLocations', probeDir],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  )

  let seq = 0
  let buffer = Buffer.alloc(0)
  const pending = new Map<number, { resolve: (body: TsServerResult) => void; reject: (err: Error) => void }>()

  const drain = () => {
    while (true) {
      const headerEnd = buffer.indexOf('\r\n\r\n')

      if (headerEnd < 0) {
        return
      }

      const header = buffer.subarray(0, headerEnd).toString('utf8')
      const match = /Content-Length:\s*(\d+)/i.exec(header)

      if (!match) {
        return
      }

      const len = Number(match[1])
      const bodyStart = headerEnd + 4

      if (buffer.length < bodyStart + len) {
        return
      }

      const msg = JSON.parse(buffer.subarray(bodyStart, bodyStart + len).toString('utf8')) as {
        type: string
        request_seq?: number
        success?: boolean
        body?: unknown
        message?: string
      }

      buffer = buffer.subarray(bodyStart + len)

      if (msg.type === 'response' && msg.request_seq !== undefined) {
        const handler = pending.get(msg.request_seq)

        if (handler) {
          pending.delete(msg.request_seq)

          if (msg.success) {
            handler.resolve((msg.body as TsServerResult | undefined) ?? null)
          } else {
            handler.reject(new Error(msg.message ?? 'tsserver error'))
          }
        }
      }
    }
  }

  proc.stdout.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])
    drain()
  })

  const send = (command: string, args: unknown): Promise<TsServerResult> =>
    new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, { resolve, reject })
      proc.stdin.write(`${JSON.stringify({ seq: id, type: 'request', command, arguments: args })}\n`)
    })

  const booted = new Map<string, Promise<void>>()

  const ensureBooted = (root: string) => {
    let promise = booted.get(root)

    if (!promise) {
      promise = (async () => {
        const anchor = path.join(root, '__edge_boot__.ts').replaceAll('\\', '/')
        await send('updateOpen', {
          openFiles: [{ file: anchor, fileContent: 'export {}\n', scriptKindName: 'TS', projectRootPath: root }],
        })
        await send('updateOpen', { closedFiles: [anchor] })
      })()
      booted.set(root, promise)
    }

    return promise
  }

  const request = async (command: string, args: unknown): Promise<TsServerResult> => {
    const root = (args as { projectRoot?: string } | undefined)?.projectRoot

    try {
      return await send(command, args)
    } catch (error) {
      if (root && /unrecognized|unknown/i.test((error as Error).message)) {
        await ensureBooted(root)

        return await send(command, args)
      }

      throw error
    }
  }

  const stop = async () => {
    try {
      proc.stdin.write(`${JSON.stringify({ seq: ++seq, type: 'request', command: 'exit' })}\n`)
    } catch {
      // ignore closed pipe
    }

    const exited = new Promise((resolve) => proc.once('exit', resolve))
    const timer = setTimeout(() => proc.kill(), 2000)
    await exited
    clearTimeout(timer)
  }

  return { request, stop }
}

test.group('language server (Hybrid Mode via real tsserver)', (group) => {
  let root: string
  let tsServer: ReturnType<typeof startTsServer>
  let server: Server
  let uri: string
  let src: string

  group.setup(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-volar-hybrid-'))
    fs.cpSync(FIXTURE, root, { recursive: true })
    tsServer = startTsServer(VSCODE_DIR)
    server = await startServer(root, {
      hybridMode: true,
      onTsServerRequest: (cmd, args) => tsServer.request(cmd, args),
    })
    const file = path.join(root, 'resources/views/counter.edge')
    src = fs.readFileSync(file, 'utf8')
    uri = server.open(file)

    return async () => {
      await server.stop()
      await tsServer.stop()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('starts in Hybrid Mode and reports TS diagnostics, directive errors, and syntax errors', async ({ assert }) => {
    assert.isTrue(server.logs.some((l) => l.includes('Hybrid Mode')))

    const found = await server.diagnostics(uri)
    const starts = found.map((d) => at(d.range.start))
    assert.includeMembers(starts, [
      at(positionOf(src, "size: 'xl'")),
      at(positionOf(src, 'contt')),
      at(positionOf(src, 'wire:click="incremnt"', 12)),
      at(positionOf(src, 'wire:click="count"', 12)),
    ])
    assert.notInclude(starts, at(positionOf(src, '{{ count', 3)))
    assert.notInclude(starts, at(positionOf(src, 'wire:click="increment"', 12)))
  })

  test('hover works across TS state, Edge tags, componentDocs, and HTML directives', async ({ assert }) => {
    const rawTsHover = await server.hover(uri, positionOf(src, '{{ count', 5))
    assert.match(JSON.stringify(rawTsHover), /number/)

    const rawButtonHover = await server.hover(uri, positionOf(src, '@ui.button', 5))
    assert.include(JSON.stringify(rawButtonHover), 'Pill-shaped button')

    const rawWireHover = await server.hover(uri, positionOf(src, 'wire:click="increment"', 3))
    assert.include(JSON.stringify(rawWireHover), 'Call a method on click')
  })

  test('completions work for TS props, directive values/names, HTML tags, and @ tags', async ({ assert }) => {
    const values = await server.completions(uri, positionOf(src, "size: 'xl'", 7))
    assert.includeMembers(values, ['sm', 'md'])

    const methods = await server.completions(uri, positionOf(src, 'wire:click=""', 12))
    assert.includeMembers(methods, ['increment', '$refresh'])
    assert.notInclude(methods, 'count')
    assert.notInclude(methods, 'mount')

    const htmlTags = await server.completions(uri, positionOf(src, '<di', 3))
    assert.include(htmlTags, 'div')
  })

  test('go-to-definition opens the state class, follows // @source, and opens component templates', async ({
    assert,
  }) => {
    const toClass = await server.definitions(uri, positionOf(src, '{{ count', 5))
    assert.isTrue(toClass.some((d) => /app\/counter\.ts$/.test(targetOf(d))))

    const toSource = await server.definitions(uri, positionOf(src, '{{ total', 4))
    const d = toSource.find((x) => targetOf(x).endsWith('app/counter.ts'))
    assert.exists(d, JSON.stringify(toSource))
    assert.equal((d?.targetSelectionRange ?? d?.range)?.start.line, 1)

    const toComponent = await server.definitions(uri, positionOf(src, 'ui.button', 3))
    assert.isTrue(toComponent.some((d2) => targetOf(d2).endsWith('components/ui/button.edge')))
  })

  test('live edits update TS completions, directive completions, @ tags, and syntax diagnostics', async ({
    assert,
  }) => {
    // Open mustache property completion
    const openMustache = src.replace('{{ item.name }}', '{{ item.')
    server.change(uri, openMustache)
    const itemProps = await server.completions(uri, positionOf(openMustache, '{{ item.', 8))
    assert.includeMembers(itemProps, ['name', 'id'])

    // Directive names inside HTML tag
    const htmlDir = src.replace('<di', '<input wire:')
    server.change(uri, htmlDir)
    const dirNames = await server.completions(uri, positionOf(htmlDir, '<input wire:', 12))
    assert.includeMembers(dirNames, ['wire:click', 'wire:model', 'wire:key'])

    // Component-arg directive value completion
    const compDir = src.replace("size: 'xl'", "'wire:click': ''")
    server.change(uri, compDir)
    const compMethods = await server.completions(uri, positionOf(compDir, "'wire:click': ''", 15))
    assert.includeMembers(compMethods, ['increment', '$refresh'])
    assert.notInclude(compMethods, 'count')

    // @ and @! tag completions
    const atTags = '@eac\n@!ui.\n'
    server.change(uri, atTags)
    const builtIn = await server.completions(uri, positionOf(atTags, '@eac', 4))
    assert.include(builtIn, 'each')
    const uiTags = await server.completions(uri, positionOf(atTags, '@!ui.', 5))
    assert.include(uiTags, 'ui.button')

    // Unclosed block tag syntax error
    const unclosedSrc = '<div>\n  @ui.button({ tone: "primary" })\n    Label\n</div>\n'
    server.change(uri, unclosedSrc)
    const unclosedDiags = await server.diagnostics(uri)
    assert.isTrue(unclosedDiags.some((d) => /Unclosed tag "@ui\.button"/.test(d.message)))

    server.change(uri, src)
  })

  test('re-syncing watched plug-in files updates generated .d.ts inside tsserver', async ({ assert }) => {
    const manifest = path.join(root, 'fixture.json')
    const typings = path.join(root, 'node_modules/.edge-lsp/fixture.d.ts')
    fs.writeFileSync(manifest, JSON.stringify({ version: 2 }))
    await server.saved([manifest])

    for (let i = 0; i < 20 && !fs.readFileSync(typings, 'utf8').includes('manifest 2'); i++) {
      await new Promise((r) => setTimeout(r, 100))
    }

    assert.include(fs.readFileSync(typings, 'utf8'), '// manifest 2')

    // Querying diagnostics after dtsVersion bump must succeed without errors on valid expressions
    const found = await server.diagnostics(uri)
    const starts = found.map((d) => at(d.range.start))
    assert.notInclude(starts, at(positionOf(src, '{{ count', 3)))
    assert.include(starts, at(positionOf(src, 'contt')))
  })
})
