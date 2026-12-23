// End-to-end check: spawns the bundled dist/server.cjs over stdio against a real fixture workspace.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { findEdgeFiles, startEdgeLspSession } from './lsp_client.ts'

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
