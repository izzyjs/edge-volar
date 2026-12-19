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
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { dependencies?: Record<string, string> }

    if (pkg.dependencies?.['edge-volar-adonis']) {
      await codemods.installPackages([{ name: 'edge-volar-adonis', isDevDependency: true }])
    }
  }

  await codemods.updateRcFile((rcFile) => {
    rcFile.addAssemblerHook('init', 'edge-volar-adonis/index_views')
  })

  if (!patchEdgeTypes(appRoot)) {
    command.logger.warning('edge.js not found: view.render() stays untyped until it is installed')
  }
}
