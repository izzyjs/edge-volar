// `node ace add edge-volar-adonis --dev`: registers the views codegen hook (lazy import, dev only), moves the
// package to devDependencies if it was added without `--dev`, and applies the edge.js typing patch once so `tsc`
// checks view.render() before the first `node ace serve`.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { patchEdgeTypes } from './src/patch_edge_types.ts'
import type Configure from '@adonisjs/core/commands/configure'

export async function configure(command: Configure) {
  const appRoot = fileURLToPath(command.app.appRoot)
  const codemods = await command.createCodemods()

  const pkgPath = path.join(appRoot, 'package.json')

  if (fs.existsSync(pkgPath)) {
    const source = fs.readFileSync(pkgPath, 'utf8')

    const pkg = JSON.parse(source) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }

    const spec = pkg.dependencies?.['edge-volar-adonis']

    if (spec && pkg.dependencies) {
      // Move it in package.json first, keeping the version (or file:/link) the user chose: `add -D` alone does not
      // move a dependency with yarn 1, and npm replaces the range with the latest version. With the entry already
      // in devDependencies, `add -D name@spec` only brings the lockfile in line, with every package manager.
      delete pkg.dependencies['edge-volar-adonis']
      pkg.devDependencies = { ...pkg.devDependencies, 'edge-volar-adonis': spec }
      const indent = /^[ \t]+/m.exec(source)?.[0] ?? '  '
      fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, indent)}\n`)
      await codemods.installPackages([{ name: `edge-volar-adonis@${spec}`, isDevDependency: true }])
    }
  }

  await codemods.updateRcFile((rcFile) => {
    rcFile.addAssemblerHook('init', 'edge-volar-adonis/index_views')
  })

  if (!patchEdgeTypes(appRoot)) {
    command.logger.warning('edge.js not found: view.render() stays untyped until it is installed')
  }
}
