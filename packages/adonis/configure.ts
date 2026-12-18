// `node ace add edge-volar-adonis`: registers the views codegen hook (lazy import, dev only) and applies the
// edge.js typing patch once, so `tsc` checks view.render() before the first `node ace serve`.
import { fileURLToPath } from 'node:url'
import { patchEdgeTypes } from './src/patch_edge_types.ts'
import type Configure from '@adonisjs/core/commands/configure'

export async function configure(command: Configure) {
  const codemods = await command.createCodemods()
  await codemods.updateRcFile((rcFile) => {
    rcFile.addAssemblerHook('init', 'edge-volar-adonis/index_views')
  })

  if (!patchEdgeTypes(fileURLToPath(command.app.appRoot))) {
    command.logger.warning('edge.js not found: view.render() stays untyped until it is installed')
  }
}
