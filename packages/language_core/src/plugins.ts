import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { SUPPORTED_APIS } from './define_plugin.ts'
import { RUNTIME_DTS, EDGE_GLOBALS } from './runtime_dts.ts'
import { viewTypes, listViews } from './views_codegen.ts'
import type { CompileContext, ComponentDoc, DirectiveSet, EdgePlugin, ElementSyntax, LoadedPlugin } from './types.ts'

/** Where the server writes its .d.ts: inside node_modules, so no project needs a .gitignore entry for it. */
export const OUT_DIR = 'node_modules/.edge-lsp'

interface PackageJson {
  name?: string
  edgeLsp?: unknown
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as PackageJson

/** The package.json of a dependency, found the way Node finds packages (so hoisted workspaces and pnpm work too). */
function dependencyManifest(root: string, name: string) {
  for (let dir = root; ; dir = path.dirname(dir)) {
    const file = path.join(dir, 'node_modules', name, 'package.json')

    if (fs.existsSync(file)) {
      return file
    }

    if (path.dirname(dir) === dir) {
      return undefined
    }
  }
}

/** Plug-ins come only from the project's own dependencies whose package.json has an `edgeLsp` field. */
export function discoverPluginEntries(root: string): { pkg: string; entry: string }[] {
  const manifestPath = path.join(root, 'package.json')

  if (!fs.existsSync(manifestPath)) {
    return []
  }

  const manifest = readJson(manifestPath)
  const found: { pkg: string; entry: string }[] = []

  for (const name of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).sort()) {
    const pkgJson = dependencyManifest(root, name)
    const field = pkgJson && readJson(pkgJson).edgeLsp

    if (pkgJson && typeof field === 'string') {
      found.push({ pkg: name, entry: path.resolve(path.dirname(pkgJson), field) })
    }
  }

  // the project's own plug-ins: <root>/edge-lsp/<folder>/package.json with an `edgeLsp` field.
  // They do not depend on a package manager (npm and pnpm copy or link `file:` dependencies differently).
  const localDir = path.join(root, 'edge-lsp')

  if (fs.existsSync(localDir)) {
    for (const folder of fs.readdirSync(localDir).sort()) {
      const pkgJson = path.join(localDir, folder, 'package.json')

      if (!fs.existsSync(pkgJson)) {
        continue
      }

      const local = readJson(pkgJson)

      if (typeof local.edgeLsp !== 'string') {
        continue
      }

      const name = local.name ?? folder

      if (!found.some((f) => f.pkg === name)) {
        found.push({ pkg: name, entry: path.resolve(localDir, folder, local.edgeLsp) })
      }
    }
  }

  return found
}

/** trusted=false (VS Code Restricted Mode): no plug-in code runs; the core still works. */
export async function loadPlugins(
  root: string,
  { trusted = true, log = () => {} }: { trusted?: boolean; log?: (message: string) => void } = {},
): Promise<LoadedPlugin[]> {
  if (!trusted) {
    log('[edge-lsp] untrusted workspace: plug-ins disabled')

    return []
  }

  const loaded: LoadedPlugin[] = []

  for (const { pkg, entry } of discoverPluginEntries(root)) {
    try {
      // the real path (pnpm puts each version in its own folder) and the file's mtime: a plug-in updated while the
      // server runs is imported again rather than served from Node's module cache
      const real = fs.realpathSync(entry)
      const url = `${pathToFileURL(real).href}?v=${fs.statSync(real).mtimeMs}`
      const plugin = ((await import(url)) as { default?: EdgePlugin }).default

      if (!plugin || !SUPPORTED_APIS.includes(plugin.api)) {
        log(`[edge-lsp] ${pkg}: api ${plugin?.api} is not supported (expected ${SUPPORTED_APIS.join(' or ')})`)
        continue
      }

      const contribution = await plugin.activate({ root, log, outDir: path.join(root, OUT_DIR) })

      if (contribution) {
        loaded.push({ ...contribution, name: plugin.name })
      }
    } catch (error) {
      // one broken plug-in never takes the server down
      log(`[edge-lsp] ${pkg}: failed to load: ${(error as Error).message}`)
    }
  }

  return loaded
}

/** Writes runtime.d.ts and whatever the plug-ins emit. Same job the assembler hook does in an AdonisJS app. */
export function sync(root: string, plugins: LoadedPlugin[]): string[] {
  const written: string[] = []

  const write = (rel: string, content: string) => {
    const file = path.resolve(root, OUT_DIR, rel) // an absolute path (views codegen of a plug-in) is kept as is
    fs.mkdirSync(path.dirname(file), { recursive: true })

    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) {
      fs.writeFileSync(file, content)
    }

    written.push(file)
  }

  write('runtime.d.ts', RUNTIME_DTS)

  for (const plugin of plugins) {
    for (const file of plugin.emit?.() ?? []) {
      write(file.path, file.content)
    }
  }

  return written
}

/** Merge what plug-ins contribute into the per-file context the compiler uses. */
export function contextFor(
  relPath: string,
  plugins: LoadedPlugin[],
  project: { componentTags: Record<string, string>; viewNames?: ReadonlySet<string> },
): CompileContext {
  const { componentTags, viewNames = new Set<string>() } = project

  const ctx: CompileContext & {
    globals: string[]
    tags: NonNullable<CompileContext['tags']>
    directives: DirectiveSet[]
    elements: ElementSyntax[]
    componentDocs: Record<string, ComponentDoc>
  } = {
    componentTags,
    globals: [...EDGE_GLOBALS],
    tags: {},
    directives: [],
    elements: [],
    componentDocs: {},
    viewNames,
    component: /(^|\/)components\//.test(relPath),
  }

  for (const plugin of plugins) {
    Object.assign(ctx.tags, plugin.tags ?? {})
    Object.assign(ctx.componentDocs, plugin.componentDocs ?? {})
    ctx.globals.push(...(plugin.globals ?? []))
    ctx.directives.push(...(plugin.directives ?? []))
    ctx.elements.push(...(plugin.elements ?? []))
    const state = plugin.stateFor?.(relPath)

    if (state && !ctx.stateType) {
      ctx.stateType = state.type
      ctx.strictState = !!state.strict
    }
  }

  return ctx
}

interface ProjectConfig {
  views?: string[]
  globals?: string[]
  stateTypes?: { match: string; type: string; strict?: boolean }[]
}

/** Project-level `edge-lsp.json` (data, not code, so it also applies in Restricted Mode):
 *  { "views": ["src/views"], "stateTypes": [{ "match": "pages/home.edge", "type": "HomeState", "strict": true }], "globals": ["route"] } */
export function configPlugin(root: string): LoadedPlugin | undefined {
  const file = path.join(root, 'edge-lsp.json')

  if (!fs.existsSync(file)) {
    return undefined
  }

  const config = readJson(file) as ProjectConfig

  return {
    name: 'config',
    globals: config.globals ?? [],
    views: config.views,
    stateFor: (rel) => {
      const state = (config.stateTypes ?? []).find((s) => rel.endsWith(s.match))

      return state && { type: state.type, strict: !!state.strict }
    },
  }
}

/** Template folders (absolute), first one wins on a name clash: what the plug-ins say (AdonisJS: resources/views),
 *  else `views` in edge-lsp.json, else the first of `views/`, `resources/views/` that exists. */
export function viewsDirs(root: string, plugins: LoadedPlugin[]): string[] {
  const declared = plugins.flatMap((p) => p.views ?? [])

  const dirs = declared.length
    ? declared
    : ['views', 'resources/views'].filter((d) => fs.existsSync(path.join(root, d))).slice(0, 1)

  return [...new Set(dirs)].map((d) => path.resolve(root, d))
}

/** The views codegen (the same code as the AdonisJS hook), so @component checks follow an edited @ts block
 *  without any build running. Writes into OUT_DIR, or where a plug-in asks (`viewTypesDir`: AdonisJS puts it next
 *  to its own codegen, .adonisjs/server, so tsc sees the same file). */
export function viewsPlugin(root: string, plugins: LoadedPlugin[]): LoadedPlugin {
  const outDir = path.resolve(root, plugins.find((p) => p.viewTypesDir)?.viewTypesDir ?? OUT_DIR)
  const typings = path.join(outDir, 'views.d.ts')

  return {
    name: 'views',
    emit() {
      const views = Object.assign({}, ...viewsDirs(root, plugins).reverse().map(listViews)) as Record<string, string>
      const { files, typings: content } = viewTypes(views)

      if (!files.length && !fs.existsSync(typings)) {
        return []
      }

      return [
        ...files.map((f) => ({ path: path.join(outDir, f.path), content: f.content })),
        { path: typings, content },
      ]
    },
  }
}
