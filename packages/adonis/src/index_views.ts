// AdonisJS assembler hook (init): types view.render() from the props each .edge declares in an `@ts` comment.
// Registered lazily, `init: [() => import('edge-volar-adonis/index_views')]`, because adonisrc.ts is also loaded in
// production, where this devDependency is absent; hooks only run in dev (serve, build, test, codegen).
import fs from 'node:fs'
import path from 'node:path'
import { viewTypes } from 'edge-volar/views_codegen'
import { patchEdgeTypes } from './patch_edge_types.ts'
import type { IndexGeneratorSourceConfig } from '@adonisjs/assembler/types'

/** What the hook reads from the assembler process that runs it (dev server, test runner, bundler, codegen). */
interface HookParent {
  cwdPath?: string
}

/** The part of the assembler's IndexGenerator the hook uses. */
interface IndexSources {
  add(name: string, config: IndexGeneratorSourceConfig): void
}

type InitHook = (parent: HookParent | undefined, hooks: unknown, indexGenerator: IndexSources) => void

/** `init: [indexViews({ source, output })]` for a non-default layout (a static import: dev-only apps). */
export function indexViews(config: { source?: string; output?: string } = {}): { run: InitHook } {
  const source = config.source ?? 'resources/views'
  const output = config.output ?? '.adonisjs/server/views.d.ts'

  return {
    run(parent, _hooks, indexGenerator) {
      const cwd = parent?.cwdPath ?? process.cwd()
      patchEdgeTypes(cwd) // until edge.js ships EdgeViews and a typed render()
      indexGenerator.add('edgeViews', {
        source,
        glob: ['**/*.edge'],
        output,
        as(vfs, buffer) {
          const outDir = path.dirname(path.resolve(cwd, output))
          const views: Record<string, string> = {}

          for (const [key, file] of Object.entries(vfs.asList())) {
            views[key.replace(/\.edge$/, '')] = file
          }

          const { files, typings } = viewTypes(views)

          for (const f of files) {
            const target = path.join(outDir, f.path)
            fs.mkdirSync(path.dirname(target), { recursive: true })
            fs.writeFileSync(target, f.content)
          }

          for (const line of typings.trimEnd().split('\n')) {
            buffer.write(line)
          }
        },
      })
    },
  }
}

const hook: InitHook = (parent, hooks, indexGenerator) => indexViews().run(parent, hooks, indexGenerator)

export default hook
