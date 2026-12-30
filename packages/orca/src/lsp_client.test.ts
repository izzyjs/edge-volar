// End-to-end check: spawns the bundled dist/server.cjs over stdio against a real fixture workspace.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { findEdgeFiles, resolveNodePath, startEdgeLspSession } from './lsp_client.ts'
import { fakeServer, waitDead } from './server.fake.ts'

const FIXTURE = fileURLToPath(new URL('../../language_server/tests/fixtures/workspace', import.meta.url))

const { signal } = new AbortController()

test('bundled Edge (Volar) LSP reports template diagnostics over stdio', async () => {
  if (!fs.existsSync(FIXTURE)) {
    return
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-edge-volar-'))
  fs.cpSync(FIXTURE, root, { recursive: true })

  const session = await startEdgeLspSession(root, { trusted: true, signal })

  try {
    const files = findEdgeFiles(root)
    assert.ok(files.length >= 1)

    const result = await session.checkWorkspace()
    assert.equal(result.filesChecked, files.length)

    const counterErrors = result.diagnostics.filter(
      (item) => item.file === 'resources/views/counter.edge' && item.severity === 'error',
    )

    assert.ok(
      counterErrors.some((item) => item.message.includes('contt') || item.message.includes('xl')),
      `Expected Edge/TS diagnostics on counter.edge, got: ${JSON.stringify(counterErrors)}`,
    )
  } finally {
    await session.stop()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('resolveNodePath never returns the Orca plugin runtime', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-edge-volar-'))

  try {
    const contents = path.join(root, 'Orca.app/Contents')
    const runtime = path.join(contents, 'Resources/runtime/bun-aot/orca-runtime')
    const electron = path.join(contents, 'MacOS/Orca')

    assert.equal(resolveNodePath('/usr/local/bin/node'), '/usr/local/bin/node')
    assert.equal(resolveNodePath(runtime), 'node')

    fs.mkdirSync(path.dirname(electron), { recursive: true })
    fs.writeFileSync(electron, '')
    assert.equal(resolveNodePath(runtime), electron)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a server that dies on start reports its stderr', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-edge-volar-'))
  const serverPath = path.join(root, 'server.cjs')
  fs.writeFileSync(serverPath, "console.error('boom'); process.exitCode = 1")

  try {
    await assert.rejects(
      startEdgeLspSession(root, { trusted: true, serverPath, signal }),
      /code=1, signal=null\): boom/,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('an untrusted server does not run workspace code through NODE_OPTIONS or the environment', async () => {
  const temp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'orca-edge-volar-')))
  const root = temp()
  const serverDir = temp()
  const serverPath = path.join(serverDir, 'server.cjs')
  const report = path.join(serverDir, 'report.json')
  const marker = path.join(root, 'marker')

  fs.writeFileSync(path.join(root, 'x.js'), "require('node:fs').writeFileSync('marker', '')")
  fs.writeFileSync(
    serverPath,
    `const { NODE_OPTIONS, NODE_PATH } = process.env
    require('node:fs').writeFileSync(${JSON.stringify(report)},
      JSON.stringify({ cwd: process.cwd(), NODE_OPTIONS, NODE_PATH }))`,
  )

  const saved = { ...process.env }
  Object.assign(process.env, { NODE_OPTIONS: '--require ./x.js', NODE_PATH: 'node_modules' })

  const run = async (trusted: boolean) => {
    await assert.rejects(startEdgeLspSession(root, { trusted, serverPath, signal }), /code=0/)

    return JSON.parse(fs.readFileSync(report, 'utf8'))
  }

  try {
    const untrusted = await run(false)
    assert.deepEqual(untrusted, { cwd: serverDir })
    assert.equal(fs.existsSync(marker), false)

    const trusted = await run(true)
    assert.deepEqual(trusted, { cwd: root, NODE_OPTIONS: '--require ./x.js', NODE_PATH: 'node_modules' })
    assert.equal(fs.existsSync(marker), true)

    // A `node` planted in the workspace is never picked without trust
    fs.writeFileSync(path.join(root, 'node'), '#!/bin/sh\n', { mode: 0o755 })
    process.env.EDGE_VOLAR_NODE = path.join(root, 'node')
    await assert.rejects(startEdgeLspSession(root, { trusted: false, serverPath, signal }), /outside the untrusted/)

    process.env.EDGE_VOLAR_NODE = 'node'
    process.env.PATH = [path.relative(process.cwd(), root), root, path.dirname(process.execPath)].join(path.delimiter)
    const fromPath = await run(false)
    assert.deepEqual(fromPath, { cwd: serverDir })
  } finally {
    for (const key of ['NODE_OPTIONS', 'NODE_PATH', 'EDGE_VOLAR_NODE', 'PATH']) {
      if (saved[key] === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = saved[key]
      }
    }
  }
})

test('a failed initialize does not leave the server running', async () => {
  const server = fakeServer('error')

  try {
    const start = startEdgeLspSession(server.root, { trusted: true, serverPath: server.serverPath, signal })
    await assert.rejects(start, /nope/)
    assert.equal(server.pids().length, 1)
    await waitDead(server.pids())
  } finally {
    server.cleanup()
  }
})

test('aborting during initialize kills the server and its children', async () => {
  const server = fakeServer('child')
  const controller = new AbortController()

  try {
    const options = { trusted: true, serverPath: server.serverPath, signal: controller.signal }
    const rejected = assert.rejects(startEdgeLspSession(server.root, options), /was stopped/)
    const pids = await server.started(2)

    controller.abort()
    // shortcut: Windows kills only the server, so its children are not checked there
    await waitDead(process.platform === 'win32' ? pids.slice(0, 1) : pids)
    await rejected
  } finally {
    server.cleanup()
  }
})
