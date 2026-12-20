// Packages the VS Code extension into a .vsix and includes the bundled edge-volar-ts-plugin under
// extension/node_modules/edge-volar-ts-plugin (which `vsce --no-dependencies` omits by default).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { name: string; version: string }
const vsixPath = path.join(root, `${pkg.name}-${pkg.version}.vsix`)
const pluginSrc = path.join(root, 'node_modules/edge-volar-ts-plugin')

execFileSync('npx', ['--no-install', 'vsce', 'package', '--no-dependencies', '-o', vsixPath], {
  cwd: root,
  stdio: 'inherit',
})

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-vsix-plugin-'))

try {
  const dest = path.join(stage, 'extension/node_modules/edge-volar-ts-plugin')
  fs.mkdirSync(dest, { recursive: true })
  fs.copyFileSync(path.join(pluginSrc, 'package.json'), path.join(dest, 'package.json'))
  fs.copyFileSync(path.join(pluginSrc, 'index.cjs'), path.join(dest, 'index.cjs'))
  execFileSync('zip', ['-rq', vsixPath, 'extension/node_modules/edge-volar-ts-plugin'], { cwd: stage })
} finally {
  fs.rmSync(stage, { recursive: true, force: true })
}
