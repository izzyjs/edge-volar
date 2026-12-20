// End-to-end Hybrid Mode tests: spawns a real tsserver with our bundled edge-volar-ts-plugin and enforces the exact
// VS Code `typescript.tsserverRequest` command allowlist so regressions like blocked `updateOpen` cannot slip through.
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

// Exact command allowlist enforced by VS Code's `typescript.tsserverRequest` (typescript-language-features).
const VSCODE_ALLOWLIST = new Set([
  'emit-output',
  'semanticDiagnosticsSync',
  'syntacticDiagnosticsSync',
  'suggestionDiagnosticsSync',
  'quickinfo',
  'quickinfo-full',
  'completionInfo',
])

/** Real `tsserver` child process harness simulating VS Code's BufferSyncSupport + `typescript.tsserverRequest`. */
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

  /** Low-level editor-internal BufferSyncSupport call (not exposed via `typescript.tsserverRequest`). */
  const rawSend = (command: string, args: unknown): Promise<TsServerResult> =>
    new Promise((resolve, reject) => {
      const id = ++seq
      pending.set(id, { resolve, reject })
      proc.stdin.write(`${JSON.stringify({ seq: id, type: 'request', command, arguments: args })}\n`)
    })

  /** Simulates VS Code's `typescript.tsserverRequest` WITH its real command allowlist. */
  const tsserverRequest = async (command: string, args: unknown): Promise<TsServerResult> => {
    if (!VSCODE_ALLOWLIST.has(command) && !command.startsWith('_')) {
      return null
    }

    return await rawSend(command, args)
  }

  /** Simulates `vscode.workspace.openTextDocument({ language: 'typescript', content: 'export {}\n' })` boot. */
  const bootViaUntitledDocument = async () => {
    const untitled = '^/untitled/ts-nul-authority/Untitled-1'
    await rawSend('updateOpen', {
      openFiles: [{ file: untitled, fileContent: 'export {}\n', scriptKindName: 'TS' }],
    })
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

  return { rawSend, tsserverRequest, bootViaUntitledDocument, stop }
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
    // Boot tsserver via untitled TS document (zero workspace .ts files opened!) just like extension.ts does in VS Code
    await tsServer.bootViaUntitledDocument()
    server = await startServer(root, {
      hybridMode: true,
      onTsServerRequest: (cmd, args) => tsServer.tsserverRequest(cmd, args),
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

  test('starts in Hybrid Mode after untitled-doc boot (no .ts opened) and reports all diagnostics', async ({
    assert,
  }) => {
    assert.isTrue(server.logs.some((l) => l.includes('Hybrid Mode (delegating TypeScript')))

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

  test('never leaks virtual __edge__.ts files or Edge globals into real .ts files', async ({ assert }) => {
    const counterTs = path.join(root, 'app/counter.ts')
    const original = fs.readFileSync(counterTs, 'utf8')

    // Open real .ts file in the SAME tsserver
    await tsServer.rawSend('updateOpen', {
      openFiles: [{ file: counterTs, fileContent: original, scriptKindName: 'TS', projectRootPath: root }],
    })

    // References & rename on `count` in app/counter.ts must NOT mention .__edge__.ts
    const refs = await tsServer.rawSend('references', { file: counterTs, line: 2, offset: 4 })
    assert.notInclude(JSON.stringify(refs), '__edge__.ts')

    const ren = await tsServer.rawSend('rename', { file: counterTs, line: 2, offset: 4 })
    assert.notInclude(JSON.stringify(ren), '__edge__.ts')

    // Workspace symbols (navto) must NOT list __render from .__edge__.ts
    const nav = await tsServer.rawSend('navto', { searchValue: '__render', file: counterTs })
    assert.notInclude(JSON.stringify(nav), '__edge__.ts')

    // Edge globals ($props, __e) must NOT become valid globals inside real .ts files
    const leakedTest = `${original}\nexport const leak = $props;\n`
    await tsServer.rawSend('updateOpen', {
      changedFiles: [
        {
          fileName: counterTs,
          textChanges: [{ start: { line: 1, offset: 1 }, end: { line: 99, offset: 1 }, newText: leakedTest }],
        },
      ],
    })
    const tsDiags = await tsServer.tsserverRequest('semanticDiagnosticsSync', { file: counterTs })
    assert.include(JSON.stringify(tsDiags), "Cannot find name '$props'")

    // Restore and close app/counter.ts — Hybrid Mode must continue working seamlessly afterwards (A3)
    await tsServer.rawSend('updateOpen', { closedFiles: [counterTs] })
    const afterClose = await server.diagnostics(uri)
    const starts = afterClose.map((d) => at(d.range.start))
    assert.include(starts, at(positionOf(src, 'contt')))
    assert.notInclude(starts, at(positionOf(src, '{{ count', 3)))
  })

  test('rename and definition use live unsaved .ts buffer line/col instead of disk offsets (A1)', async ({
    assert,
  }) => {
    const counterTs = path.join(root, 'app/counter.ts')
    const diskText = fs.readFileSync(counterTs, 'utf8')
    const baseLine = diskText.split('\n').findIndex((l) => l.includes('count = 0'))

    // Open app/counter.ts with 4 unsaved blank lines added above `count = 0` (disk file stays untouched!)
    const unsavedText = `\n\n\n\n${diskText}`
    await tsServer.rawSend('updateOpen', {
      openFiles: [{ file: counterTs, fileContent: unsavedText, scriptKindName: 'TS', projectRootPath: root }],
    })

    try {
      const defs = await server.definitions(uri, positionOf(src, '{{ count', 5))
      const defInCounter = defs.find((d) => /app\/counter\.ts$/.test(targetOf(d)))
      assert.exists(defInCounter)
      assert.equal((defInCounter?.targetSelectionRange ?? defInCounter?.range)?.start.line, baseLine + 4)

      const ren = await server.rename(uri, positionOf(src, '{{ count', 5), 'clicks')
      const tsKey = Object.keys(ren?.changes ?? {}).find((u) => u.endsWith('app/counter.ts'))
      assert.exists(tsKey)
      const edits = ren?.changes?.[tsKey ?? ''] ?? []
      assert.isTrue(
        edits.some((e) => e.range.start.line === baseLine + 4),
        `expected edit on shifted line ${baseLine + 4}, got ${JSON.stringify(edits)}`,
      )
    } finally {
      await tsServer.rawSend('updateOpen', { closedFiles: [counterTs] })
    }
  })

  test('hover, completion resolve, references, rename, highlight, and signatureHelp work in Hybrid Mode', async ({
    assert,
  }) => {
    // Hover across TS, componentDocs, and HTML directives
    const rawTsHover = await server.hover(uri, positionOf(src, '{{ count', 5))
    assert.match(JSON.stringify(rawTsHover), /number/)

    const rawButtonHover = await server.hover(uri, positionOf(src, '@ui.button', 5))
    assert.include(JSON.stringify(rawButtonHover), 'Pill-shaped button')

    const rawWireHover = await server.hover(uri, positionOf(src, 'wire:click="increment"', 3))
    assert.include(JSON.stringify(rawWireHover), 'Call a method on click')

    // Completion + resolveCompletionItem
    const openMustache = src.replace('{{ item.name }}', '{{ item.')
    server.change(uri, openMustache)
    const items = await server.completionItems(uri, positionOf(openMustache, '{{ item.', 8))
    const nameItem = items.find((i) => i.label === 'name')
    assert.exists(nameItem)
    const resolved = await server.resolveCompletion(nameItem as Record<string, unknown>)
    assert.include(JSON.stringify(resolved), 'string')

    // Component argument with ordinary key still gets non-hoisted state members (M1)
    const compArg = src.replace("size: 'xl'", 'tone: inc')
    server.change(uri, compArg)
    const argMembers = await server.completions(uri, positionOf(compArg, 'tone: inc', 9))
    assert.includeMembers(argMembers, ['increment', 'count'])
    server.change(uri, src)

    // Go-to-definition (state class, // @source, component template)
    const toClass = await server.definitions(uri, positionOf(src, '{{ count', 5))
    assert.isTrue(toClass.some((d) => /app\/counter\.ts$/.test(targetOf(d))))

    const toSource = await server.definitions(uri, positionOf(src, '{{ total', 4))
    const d = toSource.find((x) => targetOf(x).endsWith('app/counter.ts'))
    assert.exists(d)
    assert.equal((d?.targetSelectionRange ?? d?.range)?.start.line, 1)

    const toComponent = await server.definitions(uri, positionOf(src, 'ui.button', 3))
    assert.isTrue(toComponent.some((d2) => targetOf(d2).endsWith('components/ui/button.edge')))

    // References, prepareRename, rename, documentHighlight
    const refs = await server.references(uri, positionOf(src, '{{ count', 5))
    assert.isTrue(refs.some((r) => /app\/counter\.ts$/.test(targetOf(r))))

    const prep = await server.prepareRename(uri, positionOf(src, '{{ count', 5))
    assert.exists(prep)

    const ren = await server.rename(uri, positionOf(src, '{{ count', 5), 'clicks')
    assert.isTrue(Object.keys(ren?.changes ?? {}).some((u) => u.endsWith('app/counter.ts')))

    const highlights = await server.documentHighlight(uri, positionOf(src, '{{ count', 5))
    assert.isAbove(highlights.length, 0)
  })

  test('live edits, directive completions, @ tags, and syntax errors update immediately', async ({ assert }) => {
    const htmlDir = src.replace('<di', '<input wire:')
    server.change(uri, htmlDir)
    const dirNames = await server.completions(uri, positionOf(htmlDir, '<input wire:', 12))
    assert.includeMembers(dirNames, ['wire:click', 'wire:model', 'wire:key'])
    assert.equal(dirNames.filter((l) => l === 'wire:click').length, 1)

    const compDir = src.replace("size: 'xl'", "'wire:click': ''")
    server.change(uri, compDir)
    const compMethods = await server.completions(uri, positionOf(compDir, "'wire:click': ''", 15))
    assert.includeMembers(compMethods, ['increment', '$refresh'])
    assert.notInclude(compMethods, 'count')

    const atTags = '@eac\n@!ui.\n'
    server.change(uri, atTags)
    const builtIn = await server.completions(uri, positionOf(atTags, '@eac', 4))
    assert.include(builtIn, 'each')
    const uiTags = await server.completions(uri, positionOf(atTags, '@!ui.', 5))
    assert.include(uiTags, 'ui.button')

    const unclosedSrc = '<div>\n  @ui.button({ tone: "primary" })\n    Label\n</div>\n'
    server.change(uri, unclosedSrc)
    const unclosedDiags = await server.diagnostics(uri)
    assert.isTrue(unclosedDiags.some((d) => /Unclosed tag "@ui\.button"/.test(d.message)))

    server.change(uri, src)
  })

  test('survives tsconfig reload / new .ts files (A1) and picks up real .d.ts type changes', async ({ assert }) => {
    // Creating a new .ts file in app/ + touching tsconfig.json must NOT drop extraDts
    fs.writeFileSync(path.join(root, 'app/extra.ts'), 'export const extra = 1\n')
    const tsconfigPath = path.join(root, 'tsconfig.json')
    fs.writeFileSync(tsconfigPath, fs.readFileSync(tsconfigPath, 'utf8'))

    const afterNewTs = await server.diagnostics(uri)
    const starts = afterNewTs.map((d) => at(d.range.start))
    assert.notInclude(starts, at(positionOf(src, '{{ count', 3)))
    assert.include(starts, at(positionOf(src, 'contt')))

    // Update fixture.json -> plugin rewrites fixture.d.ts; verify real new type propagates to tsserver
    const counterTs = path.join(root, 'app/counter.ts')
    const origCounter = fs.readFileSync(counterTs, 'utf8')
    fs.writeFileSync(counterTs, origCounter.replace('count = 0', 'count = 0\n  bonus = 42'))
    await server.saved([counterTs])

    const withBonus = src.replace('{{ contt }}', '{{ bonus }}')
    server.change(uri, withBonus)

    let hasBonusError = true

    for (let i = 0; i < 20 && hasBonusError; i++) {
      await new Promise((r) => setTimeout(r, 150))
      const diags = await server.diagnostics(uri)
      hasBonusError = diags.some((d) => d.message.includes('bonus'))
    }

    assert.isFalse(hasBonusError)

    // Restore original counter.ts and template
    fs.writeFileSync(counterTs, origCounter)
    server.change(uri, src)
  })

  test('closes virtual template cleanly and reopens without errors', async ({ assert }) => {
    server.close(uri)
    await new Promise((r) => setTimeout(r, 100))
    const file = path.join(root, 'resources/views/counter.edge')
    uri = server.open(file, src)
    const diags = await server.diagnostics(uri)
    assert.include(
      diags.map((d) => at(d.range.start)),
      at(positionOf(src, 'contt')),
    )
  })
})

test.group('language server (Hybrid Mode edge cases)', () => {
  test('logs bridge warning cleanly without hanging when a client enables hybridMode without tsserver/request', async ({
    assert,
  }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-volar-fallback-'))
    fs.cpSync(FIXTURE, root, { recursive: true })
    const server = await startServer(root, { hybridMode: true })

    try {
      for (let i = 0; i < 20 && !server.logs.some((l) => l.includes('did not answer _edge:ping')); i++) {
        await new Promise((r) => setTimeout(r, 50))
      }

      assert.isTrue(server.logs.some((l) => l.includes('did not answer _edge:ping')))
      const file = path.join(root, 'resources/views/counter.edge')
      const uri = server.open(file)
      // Must return cleanly (not hang) even when tsserver/request is unhandled
      const diags = await server.diagnostics(uri)
      assert.isArray(diags)
    } finally {
      await server.stop()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('resolves solution-style tsconfig.json with files: [] and references (M2)', async ({ assert }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-volar-solution-'))
    fs.cpSync(FIXTURE, root, { recursive: true })

    // Move real tsconfig to tsconfig.app.json and make tsconfig.json a solution-style root
    const appConfig = fs.readFileSync(path.join(root, 'tsconfig.json'), 'utf8')
    fs.writeFileSync(path.join(root, 'tsconfig.app.json'), appConfig)
    fs.writeFileSync(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ files: [], references: [{ path: './tsconfig.app.json' }] }, null, 2),
    )

    const tsServer = startTsServer(VSCODE_DIR)
    await tsServer.bootViaUntitledDocument()

    const server = await startServer(root, {
      hybridMode: true,
      onTsServerRequest: (cmd, args) => tsServer.tsserverRequest(cmd, args),
    })

    try {
      const file = path.join(root, 'resources/views/counter.edge')
      const src = fs.readFileSync(file, 'utf8')
      const uri = server.open(file)
      const diags = await server.diagnostics(uri)
      const starts = diags.map((d) => at(d.range.start))
      assert.include(starts, at(positionOf(src, 'contt')))
      assert.notInclude(starts, at(positionOf(src, '{{ count', 3)))
    } finally {
      await server.stop()
      await tsServer.stop()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
