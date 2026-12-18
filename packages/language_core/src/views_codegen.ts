// Edge views codegen, modelled on @adonisjs/inertia's indexPages(): a template declares its props in an
// `{{-- @ts ... export interface Props {...} --}}` comment, and the codegen turns every such template into
//   <outDir>/views/<view>.ts   the @ts block verbatim (its imports, its Props)
//   <outDir>/views.d.ts        `interface EdgeViews { '<view>': import('./views/<view>.js').Props }`
// so view.render('<view>', props) is type-checked by tsc, and `@component('<view>', props)` by the language server.
// tsc cannot read .edge files, hence the copy of the block (Inertia can point at the .tsx itself).
// Pure Node, no dependencies: the language server runs it, and so does the AdonisJS assembler hook.
import fs from 'node:fs'
import path from 'node:path'
import type { EmittedFile } from './types.ts'

const TS_BLOCK = /\{\{--\s*@ts\b([\s\S]*?)--\}\}/g
const EXPORTS_PROPS = /\bexport\s+(?:interface|type)\s+Props\b/

/** The @ts blocks of a template, when one of them exports `Props`. */
export function propsBlock(source: string): string | undefined {
  const blocks = [...source.matchAll(TS_BLOCK)].map((m) => m[1])

  return blocks.some((b) => EXPORTS_PROPS.test(b)) ? blocks.join('\n') : undefined
}

/**
 * @param views view name ('pages/posts/index') -> absolute .edge path
 * @returns per-view modules (relative to the folder of views.d.ts) and the body of views.d.ts
 */
export function viewTypes(views: Record<string, string>): { files: EmittedFile[]; typings: string } {
  const files: EmittedFile[] = []
  const entries: string[] = []

  for (const name of Object.keys(views).sort()) {
    const block = propsBlock(fs.readFileSync(views[name], 'utf8'))

    if (!block) {
      continue
    }

    const module = `views/${name}`
    files.push({
      path: `${module}.ts`,
      content: `// generated from the view ${name}.edge. Do not edit.\n${dedent(block)}\n`,
    })
    entries.push(`    '${name}': import('./${module}.js').Props`)
  }

  const typings = `import 'edge.js/types'
declare module 'edge.js/types' {
  interface EdgeViews {
${entries.join('\n')}
  }
}
`

  return { files, typings }
}

/** Every .edge under viewsDir, keyed like view.render() names them. */
export function listViews(viewsDir: string): Record<string, string> {
  if (!fs.existsSync(viewsDir)) {
    return {}
  }

  const out: Record<string, string> = {}

  for (const rel of fs.readdirSync(viewsDir, { recursive: true, encoding: 'utf8' })) {
    if (rel.endsWith('.edge')) {
      out[rel.slice(0, -5).split(path.sep).join('/')] = path.join(viewsDir, rel)
    }
  }

  return out
}

function dedent(text: string) {
  const lines = text.replace(/^\n+|\s+$/g, '').split('\n')
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length))

  return lines.map((l) => l.slice(indent)).join('\n')
}
