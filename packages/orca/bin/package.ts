// Packages a clean, self-contained Orca plugin directory ready to commit and tag in a dedicated
// plugin repository (orca-plugin.json at root, bundled dist/server.cjs included, no node_modules).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function parseOutArg(argv: string[]): string | undefined {
  const index = argv.indexOf('--out')

  if (index !== -1 && argv[index + 1]) {
    return path.resolve(argv[index + 1])
  }

  return undefined
}

function copyFilteredSrc(srcDir: string, destDir: string): void {
  fs.mkdirSync(destDir, { recursive: true })

  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const from = path.join(srcDir, entry.name)
    const to = path.join(destDir, entry.name)

    if (entry.isDirectory()) {
      copyFilteredSrc(from, to)
      continue
    }

    // Omit unit tests and check scenarios from the published plugin artifact
    if (/\.(test|check|fake)\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      continue
    }

    fs.copyFileSync(from, to)
  }
}

function sourceCommit(repo: string): string {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()

  return `${git('rev-parse', 'HEAD')}${git('status', '--porcelain') ? '-dirty' : ''}`
}

function measureDir(dir: string): { files: number; bytes: number } {
  let files = 0
  let bytes = 0

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)

    if (entry.isDirectory()) {
      const sub = measureDir(full)
      files += sub.files
      bytes += sub.bytes
    } else if (entry.isFile()) {
      files += 1
      bytes += fs.statSync(full).size
    }
  }

  return { files, bytes }
}

export async function packageOrcaPlugin(outDir?: string): Promise<{
  dir: string
  version: string
  files: number
  bytes: number
}> {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const monorepoRoot = path.resolve(root, '../..')
  const targetDir = outDir ?? path.join(root, 'release')

  const serverBundle = path.join(root, 'dist/server.cjs')

  if (!fs.existsSync(serverBundle)) {
    throw new Error('Missing dist/server.cjs — run `npm run build -w orca-edge-volar` first.')
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    version: string
  }

  // Read before writing the output, which could itself dirty the tree
  const commit = sourceCommit(monorepoRoot)

  fs.rmSync(targetDir, { recursive: true, force: true })
  fs.mkdirSync(targetDir, { recursive: true })

  // Keep orca-plugin.json version aligned with package.json
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'orca-plugin.json'), 'utf8')) as Record<string, unknown>
  manifest.version = pkg.version
  fs.writeFileSync(path.join(targetDir, 'orca-plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`)

  for (const file of ['README.md', 'icon.png', 'language-configuration.json', '.gitattributes']) {
    const src = path.join(root, file)

    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(targetDir, file))
    }
  }

  const readmePath = path.join(targetDir, 'README.md')
  fs.writeFileSync(readmePath, fs.readFileSync(readmePath, 'utf8').replaceAll('EDGE_VOLAR_COMMIT', commit))

  const licensePath = path.join(monorepoRoot, 'LICENSE.md')

  if (fs.existsSync(licensePath)) {
    fs.copyFileSync(licensePath, path.join(targetDir, 'LICENSE.md'))
  }

  fs.cpSync(path.join(root, 'syntaxes'), path.join(targetDir, 'syntaxes'), { recursive: true })
  fs.cpSync(path.join(root, 'templates'), path.join(targetDir, 'templates'), { recursive: true })
  fs.cpSync(path.join(root, 'dist'), path.join(targetDir, 'dist'), { recursive: true })
  copyFilteredSrc(path.join(root, 'src'), path.join(targetDir, 'src'))

  // Published repo must track dist/ (Orca never runs npm build on install), only ignoring .orca/
  fs.writeFileSync(path.join(targetDir, '.gitignore'), '.orca/\nnode_modules/\n')

  const stats = measureDir(targetDir)

  return { dir: targetDir, version: pkg.version, files: stats.files, bytes: stats.bytes }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await packageOrcaPlugin(parseOutArg(process.argv.slice(2)))
  const mb = (result.bytes / (1024 * 1024)).toFixed(2)
  console.log(`Packaged Orca plugin v${result.version} -> ${result.dir} (${result.files} files, ${mb} MiB)`)
}
