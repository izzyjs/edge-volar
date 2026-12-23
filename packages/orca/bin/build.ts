// Bundles the Edge Volar language server and copies shared TextMate syntax assets from packages/vscode.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

export async function buildOrcaPlugin(): Promise<void> {
  const root = new URL('../', import.meta.url)
  const vscodeDir = new URL('../vscode/', root)

  fs.mkdirSync(new URL('syntaxes/', root), { recursive: true })

  fs.mkdirSync(new URL('dist/', root), { recursive: true })

  // Keep shared icon and language configuration synced from packages/vscode.
  // syntaxes/edge.tmLanguage.json is maintained directly in packages/orca so it is self-contained
  // (Orca's TextMate engine resolves external scopes like text.html.basic / source.ts to plain text).
  fs.copyFileSync(new URL('icon.png', vscodeDir), new URL('icon.png', root))

  // Orca's SyntaxContribution validator requires every `surroundingPairs` entry to be an `{ open, close }` object
  const rawLangConfig = JSON.parse(
    fs.readFileSync(new URL('language-configuration.json', vscodeDir), 'utf8'),
  ) as Record<string, unknown>

  if (Array.isArray(rawLangConfig.surroundingPairs)) {
    rawLangConfig.surroundingPairs = rawLangConfig.surroundingPairs.map((pair: unknown) =>
      Array.isArray(pair) && pair.length === 2 ? { open: pair[0], close: pair[1] } : pair,
    )
  }

  fs.writeFileSync(new URL('language-configuration.json', root), `${JSON.stringify(rawLangConfig, null, 2)}\n`)

  // Keep orca-plugin.json version in sync with package.json
  const pkg = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8')) as {
    version: string
  }

  const manifestPath = new URL('orca-plugin.json', root)
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>

  if (manifest.version !== pkg.version) {
    manifest.version = pkg.version
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  }

  await build({
    bundle: true,
    platform: 'node',
    format: 'cjs',
    logLevel: 'info',
    absWorkingDir: root.pathname,
    entryPoints: ['../language_server/bin/server.ts'],
    outfile: 'dist/server.cjs',
    conditions: ['source'],
    mainFields: ['module', 'main'],
    banner: { js: "const __importMetaUrl = require('url').pathToFileURL(__filename).href;" },
    define: { 'import.meta.url': '__importMetaUrl' },
  })

  // The bundled TypeScript looks for its default libraries (lib.es2022.d.ts, lib.dom.d.ts...) next to dist/server.cjs
  const tsLib = path.dirname(createRequire(import.meta.url).resolve('typescript'))

  for (const file of fs.readdirSync(tsLib)) {
    if (/^lib\..*\.d\.ts$/.test(file)) {
      fs.copyFileSync(path.join(tsLib, file), new URL(`dist/${file}`, root))
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildOrcaPlugin()
}
