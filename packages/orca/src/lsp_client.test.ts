// End-to-end check: spawns the bundled dist/server.cjs over stdio against a real fixture workspace.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { findEdgeFiles, resolveNodePath, startEdgeLspSession } from './lsp_client.ts'

const FIXTURE = fileURLToPath(new URL('../../language_server/tests/fixtures/workspace', import.meta.url))

test('bundled Edge (Volar) LSP reports template diagnostics over stdio', async () => {
  if (!fs.existsSync(FIXTURE)) {
    return
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-edge-volar-'))
  fs.cpSync(FIXTURE, root, { recursive: true })

  const session = await startEdgeLspSession(root, { trusted: true })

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
    await assert.rejects(startEdgeLspSession(root, { trusted: true, serverPath }), /code=1, signal=null\): boom/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
