// Verifies that the VS Code extension packages edge-volar-ts-plugin cleanly into the .vsix archive with valid
// [Content_Types].xml declarations and a callable CommonJS plugin export.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { packageExtension } from '../bin/package.ts'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../', import.meta.url))

interface YauzlEntry {
  fileName: string
}

interface YauzlZip {
  readEntry(): void
  openReadStream(entry: YauzlEntry, cb: (err: Error | null, stream?: NodeJS.ReadableStream) => void): void
  on(event: 'entry', cb: (entry: YauzlEntry) => void): void
  on(event: 'end', cb: () => void): void
  on(event: 'error', cb: (err: Error) => void): void
}

const yauzl = require('yauzl') as {
  open(filePath: string, opts: { lazyEntries: boolean }, cb: (err: Error | null, zip?: YauzlZip) => void): void
}

function inspectZip(zipPath: string): Promise<{ names: string[]; contentTypes: string }> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) {
        reject(err ?? new Error('cannot open vsix'))

        return
      }

      const names: string[] = []
      let contentTypes = ''

      zip.on('entry', (entry) => {
        names.push(entry.fileName)

        if (entry.fileName === '[Content_Types].xml') {
          zip.openReadStream(entry, (sErr, stream) => {
            if (sErr || !stream) {
              reject(sErr ?? new Error('cannot read [Content_Types].xml'))

              return
            }

            const chunks: Buffer[] = []
            stream.on('data', (c: Buffer) => chunks.push(c))
            stream.on('end', () => {
              contentTypes = Buffer.concat(chunks).toString('utf8')
              zip.readEntry()
            })
            stream.on('error', reject)
          })

          return
        }

        zip.readEntry()
      })

      zip.on('end', () => resolve({ names, contentTypes }))
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}

test.group('vscode / VSIX packaging', () => {
  test('bundled TS plugin exports a CommonJS factory function and VSIX embeds it cleanly', async ({ assert }) => {
    const pluginPath = path.join(root, 'dist/ts-plugin/index.cjs')
    assert.isTrue(fs.existsSync(pluginPath), 'dist/ts-plugin/index.cjs must be built before testing')

    const factory = require(pluginPath)
    assert.isFunction(factory)

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-vsix-test-'))
    const vsixOut = path.join(tmpDir, 'test.vsix')

    try {
      await packageExtension(vsixOut)
      const { names, contentTypes } = await inspectZip(vsixOut)
      assert.include(names, 'extension/node_modules/edge-volar-ts-plugin/package.json')
      assert.include(names, 'extension/node_modules/edge-volar-ts-plugin/index.cjs')
      assert.include(names, 'extension/dist/extension.cjs')
      assert.include(names, 'extension/dist/server.cjs')
      assert.notInclude(names, 'extension/dist/ts-plugin/index.cjs')
      assert.lengthOf(contentTypes.match(/Extension="\.?cjs"/gi) ?? [], 1)
      assert.lengthOf(contentTypes.match(/Extension="\.?json"/gi) ?? [], 1)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  }).timeout(30_000)
})
