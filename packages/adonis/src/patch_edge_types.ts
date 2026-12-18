// Preview of the edge.js PR, applied to the app's edge.js type declarations (idempotent, dev only).
// edge.js gains two augmentable interfaces and a typed render():
//   EdgeViews        view name -> state type, filled in by the views codegen (`declare module 'edge.js/types'`)
//   EdgeSharedState  state every view gets anyway (globals, view.share()), so render() does not ask for it
// Views not in EdgeViews keep the old signature (`state?: Record<string, any>`): nothing breaks.
// Files are replaced (unlink + write), never edited in place: pnpm hard-links node_modules to its global store,
// and an in-place write would change edge.js for every project on the machine.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const MARK = '// edge-views typing'

/** What render() expects for a view: its declared state minus the shared one, or anything for untyped views. */
const VIEW_STATE =
  'export type ViewState<View extends string> = View extends keyof EdgeViews ? ([keyof EdgeSharedState] extends [never] ? EdgeViews[View] : Omit<EdgeViews[View], keyof EdgeSharedState>) : Record<string, any>;'

// first preview: Omit<> even with nothing shared, so errors read `Omit<Props, never>` instead of `Props`
const OLD_VIEW_STATE =
  'export type ViewState<View extends string> = View extends keyof EdgeViews ? Omit<EdgeViews[View], keyof EdgeSharedState> : Record<string, any>;'

/** The edge.js the app resolves (a direct dependency, or the one @adonisjs/core brings with pnpm). */
function edgeDir(root: string) {
  for (const from of [root, path.join(root, 'node_modules/@adonisjs/core')]) {
    try {
      let dir = path.dirname(createRequire(path.join(from, 'package.json')).resolve('edge.js'))

      while (!fs.existsSync(path.join(dir, 'package.json'))) {
        dir = path.dirname(dir)
      }

      return dir
    } catch {
      // not resolvable from here: try the next location
    }
  }

  return undefined
}

/** Whether edge.js was found (patched now or before). */
export function patchEdgeTypes(root: string = process.cwd()): boolean {
  const dir = edgeDir(root)

  if (!dir) {
    return false
  }

  const src = path.join(dir, 'build/src')

  const edit = (file: string, fn: (source: string) => string) => {
    const f = path.join(src, file)

    if (!fs.existsSync(f)) {
      return
    }

    const s = fs.readFileSync(f, 'utf8')
    const next = s.includes(MARK) ? s.replace(OLD_VIEW_STATE, VIEW_STATE) : fn(s)

    if (next === s) {
      return
    }

    fs.unlinkSync(f)
    fs.writeFileSync(f, next)
  }

  edit(
    'types.d.ts',
    (s) => `${s}
${MARK}
/** Views with a typed state. Filled in by codegen: \`declare module 'edge.js/types' { interface EdgeViews { 'pages/home': {...} } }\` */
export interface EdgeViews {
}
/** State every view receives without passing it to render() (edge.global(), view.share()). */
export interface EdgeSharedState {
}
/** What render() expects for a view: its declared state minus the shared one, or anything for untyped views. */
${VIEW_STATE}
/** The state argument is optional when every key of the view's state is optional. */
export type ViewStateArgs<View extends string> = View extends keyof EdgeViews ? {} extends ViewState<View> ? [state?: ViewState<View>] : [state: ViewState<View>] : [state?: Record<string, any>];
`,
  )

  const typed = (s: string) => `import type { ViewStateArgs } from '../types.js'; ${MARK}
${s
  .replace(
    'render(templatePath: string, state?: Record<string, any>): Promise<string>;',
    'render<View extends string>(templatePath: View, ...state: ViewStateArgs<View>): Promise<string>;',
  )
  .replace(
    'renderSync(templatePath: string, state?: Record<string, any>): string;',
    'renderSync<View extends string>(templatePath: View, ...state: ViewStateArgs<View>): string;',
  )}`

  edit('edge/renderer.d.ts', typed)
  edit('edge/main.d.ts', typed)

  return true
}
