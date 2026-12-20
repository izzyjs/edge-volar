// Bundles the extension, the language server, and the TypeScript Server Plugin (Hybrid Mode).
// The server is bundled from edge-volar-lsp's sources (the `source` export condition).
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { build } from 'esbuild'

const root = new URL('../', import.meta.url)

const tsPluginDir = new URL('node_modules/edge-volar-ts-plugin/', root)

fs.mkdirSync(new URL('dist/', root), { recursive: true })

fs.mkdirSync(tsPluginDir, { recursive: true })

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  logLevel: 'info',
  absWorkingDir: root.pathname,
} as const

await build({ ...common, entryPoints: ['src/extension.ts'], outfile: 'dist/extension.cjs', external: ['vscode'] })

await build({
  ...common,
  entryPoints: ['src/ts_plugin_entry.ts'],
  outfile: 'node_modules/edge-volar-ts-plugin/index.cjs',
  conditions: ['source'],
  mainFields: ['module', 'main'],
  footer: { js: 'module.exports = module.exports.default;' },
})

fs.writeFileSync(
  new URL('package.json', tsPluginDir),
  JSON.stringify({ name: 'edge-volar-ts-plugin', version: '0.0.0', private: true, main: './index.cjs' }, null, 2) +
    '\n',
)

await build({
  ...common,
  entryPoints: ['../language_server/bin/server.ts'],
  outfile: 'dist/server.cjs',
  conditions: ['source'],
  mainFields: ['module', 'main'],
  banner: { js: "const __importMetaUrl = require('url').pathToFileURL(__filename).href;" },
  define: { 'import.meta.url': '__importMetaUrl' },
})

// The bundled TypeScript looks for its default libraries (lib.es2022.d.ts, lib.dom.d.ts...) next to the running
// file, which is now dist/server.cjs: ship them there.
const tsLib = path.dirname(createRequire(import.meta.url).resolve('typescript'))

for (const file of fs.readdirSync(tsLib)) {
  if (/^lib\..*\.d\.ts$/.test(file)) {
    fs.copyFileSync(path.join(tsLib, file), new URL(`dist/${file}`, root))
  }
}
