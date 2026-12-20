// Packages the VS Code extension into a .vsix and embeds the bundled edge-volar-ts-plugin under
// extension/node_modules/edge-volar-ts-plugin using pure-JS zip libraries (cross-platform, no external `zip` binary).
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createVSIX } from '@vscode/vsce'

const require = createRequire(import.meta.url)

interface YauzlEntry {
  fileName: string
  externalFileAttributes: number
}

interface YauzlZipFile {
  readEntry(): void
  openReadStream(entry: YauzlEntry, cb: (err: Error | null, stream?: NodeJS.ReadableStream) => void): void
  on(event: 'entry', cb: (entry: YauzlEntry) => void): void
  on(event: 'end', cb: () => void): void
  on(event: 'error', cb: (err: Error) => void): void
}

const yauzl = require('yauzl') as {
  open(
    filePath: string,
    options: { lazyEntries: boolean },
    cb: (err: Error | null, zipFile?: YauzlZipFile) => void,
  ): void
}

const yazl = require('yazl') as {
  ZipFile: new () => {
    addBuffer(buffer: Buffer, metadataPath: string, options?: { mode?: number }): void
    outputStream: NodeJS.ReadableStream
    end(): void
  }
}

function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    stream.on('data', (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
    stream.on('end', () => resolve(Buffer.concat(chunks)))
    stream.on('error', reject)
  })
}

function ensureContentTypes(xml: string): string {
  let out = xml

  if (!/Extension="\.?cjs"/i.test(out)) {
    out = out.replace('</Types>', '<Default Extension=".cjs" ContentType="application/octet-stream"/></Types>')
  }

  if (!/Extension="\.?json"/i.test(out)) {
    out = out.replace('</Types>', '<Default Extension=".json" ContentType="application/json"/></Types>')
  }

  return out
}

function readZipEntries(zipPath: string): Promise<{ fileName: string; data: Buffer; mode?: number }[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openErr, zipFile) => {
      if (openErr || !zipFile) {
        reject(openErr ?? new Error('Failed to open VSIX archive'))

        return
      }

      const entries: { fileName: string; data: Buffer; mode?: number }[] = []

      zipFile.on('entry', (entry) => {
        if (entry.fileName.endsWith('/')) {
          zipFile.readEntry()

          return
        }

        zipFile.openReadStream(entry, (streamErr, stream) => {
          if (streamErr || !stream) {
            reject(streamErr ?? new Error(`Failed to read entry ${entry.fileName}`))

            return
          }

          void readStream(stream)
            .then((data) => {
              const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff
              entries.push({ fileName: entry.fileName, data, ...(unixMode && { mode: unixMode }) })
              zipFile.readEntry()
            })
            .catch(reject)
        })
      })

      zipFile.on('end', () => resolve(entries))
      zipFile.on('error', reject)
      zipFile.readEntry()
    })
  })
}

export async function packageExtension(outPath?: string): Promise<string> {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { name: string; version: string }
  const vsixPath = outPath ?? path.join(root, `${pkg.name}-${pkg.version}.vsix`)
  const pluginSrc = path.join(root, 'dist/ts-plugin')

  await createVSIX({ cwd: root, packagePath: vsixPath, dependencies: false })

  const entries = await readZipEntries(vsixPath)
  const outZip = new yazl.ZipFile()

  const injected = new Set([
    'extension/node_modules/edge-volar-ts-plugin/package.json',
    'extension/node_modules/edge-volar-ts-plugin/index.cjs',
  ])

  for (const entry of entries) {
    if (injected.has(entry.fileName) || entry.fileName.startsWith('extension/dist/ts-plugin/')) {
      continue
    }

    const buf =
      entry.fileName === '[Content_Types].xml'
        ? Buffer.from(ensureContentTypes(entry.data.toString('utf8')))
        : entry.data

    outZip.addBuffer(buf, entry.fileName, entry.mode ? { mode: entry.mode } : undefined)
  }

  outZip.addBuffer(
    fs.readFileSync(path.join(pluginSrc, 'package.json')),
    'extension/node_modules/edge-volar-ts-plugin/package.json',
  )
  outZip.addBuffer(
    fs.readFileSync(path.join(pluginSrc, 'index.cjs')),
    'extension/node_modules/edge-volar-ts-plugin/index.cjs',
  )

  const tmpPath = `${vsixPath}.tmp`

  await new Promise<void>((resolve, reject) => {
    const ws = fs.createWriteStream(tmpPath)
    outZip.outputStream.pipe(ws)
    ws.on('finish', resolve)
    ws.on('error', reject)
    outZip.end()
  })

  fs.renameSync(tmpPath, vsixPath)

  return vsixPath
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = await packageExtension()
  console.log(`Packaged ${out}`)
}
