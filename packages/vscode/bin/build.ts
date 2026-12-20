// Bundles the extension, the language server, and the TypeScript Server Plugin (Hybrid Mode).
// The server is bundled from edge-volar-lsp's sources (the `source` export condition).
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { build } from 'esbuild'

const root = new URL('../', import.meta.url)
const distPluginDir = new URL('dist/ts-plugin/', root)
const localPluginDir = new URL('node_modules/edge-volar-ts-plugin/', root)

fs.mkdirSync(distPluginDir, { recursive: true })

fs.mkdirSync(localPluginDir, { recursive: true })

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
  outfile: 'dist/ts-plugin/index.cjs',
  conditions: ['source'],
  mainFields: ['module', 'main'],
  footer: { js: 'module.exports = module.exports.default;' },
})

const pluginManifest =
  JSON.stringify({ name: 'edge-volar-ts-plugin', version: '0.0.0', private: true, main: './index.cjs' }, null, 2) + '\n'

fs.writeFileSync(new URL('package.json', distPluginDir), pluginManifest)

// Mirror into local node_modules/edge-volar-ts-plugin so Extension Host (F5) and tsserver probe tests find it
fs.copyFileSync(new URL('index.cjs', distPluginDir), new URL('index.cjs', localPluginDir))

fs.writeFileSync(new URL('package.json', localPluginDir), pluginManifest)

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
