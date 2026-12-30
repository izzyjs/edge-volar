import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { FileChangeType } from '@volar/language-server'
import {
  createConnection,
  createServer,
  createSimpleProject,
  createTypeScriptProject,
} from '@volar/language-server/node.js'
import {
  OUT_DIR,
  RUNTIME_DTS,
  configPlugin,
  contextFor,
  edgeLanguagePlugin,
  listComponentTags,
  listViews,
  loadPlugins,
  sync,
  viewsDirs,
  viewsPlugin,
  type CompileContext,
  type LoadedPlugin,
} from 'edge-volar'
import ownTs from 'typescript'
import { create as createHtmlService } from 'volar-service-html'
import { create as createTsServices } from 'volar-service-typescript'
import { URI } from 'vscode-uri'
import { edgeCompletionPlugin } from './completion.ts'
import { edgeDiagnosticsPlugin } from './diagnostics.ts'
import { edgeTagCompletionPlugin } from './edge_completions.ts'
import { edgeHoverPlugin } from './hover.ts'
import { createHtmlDataProviders } from './html_data.ts'
import { edgeHybridTsPlugin, virtualTsPath, type TsServerRequester } from './hybrid_ts.ts'
import { edgeNavigationPlugin } from './navigation.ts'
import type {
  CancellationToken,
  CompletionItem,
  DidChangeWatchedFilesParams,
  Language,
  Range,
} from '@volar/language-server'

/** One per project (a folder with tsconfig.json): its plug-ins, template folders and component tags. */
interface Project {
  root: string
  plugins: LoadedPlugin[]
  views: string[]
  tagCache: {
    at: number
    tags: Record<string, string>
    viewNames: ReadonlySet<string>
  }
}

const SKIP = new Set(['node_modules', '.git', 'dist', 'build'])

/**
 * Prefer the project's own TypeScript (same version as `tsc` and the user's tsserver); fall back to the bundled one.
 * Requiring it runs workspace code, so an untrusted workspace always gets the bundled one.
 */
function tsFor(dir: string, trusted: boolean): typeof ownTs {
  if (!trusted) {
    return ownTs
  }

  try {
    return createRequire(path.join(dir, 'package.json'))('typescript') as typeof ownTs
  } catch {
    return ownTs
  }
}

function findProjectRoots(dir: string, depth = 0, out: string[] = []) {
  if (fs.existsSync(path.join(dir, 'tsconfig.json'))) {
    out.push(dir)
  }

  if (depth >= 4) {
    return out
  }

  let entries: fs.Dirent[] = []

  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }

  for (const entry of entries) {
    if (entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith('.')) {
      findProjectRoots(path.join(dir, entry.name), depth + 1, out)
    }
  }

  return out
}

/** Not an auto-import suggestion, nor the generated glue. */
function isTemplateScope(item: CompletionItem) {
  const data = item.data as { original?: { data?: { originalItem?: { source?: string } } } } | undefined

  return !data?.original?.data?.originalItem?.source && !item.label.startsWith('__')
}

/** Deduplicate items emitted by both HTML customData and edgeCompletionPlugin (e.g. wire:*), keeping the richer entry. */
function dedupeCompletions(items: CompletionItem[]): CompletionItem[] {
  const byLabel = new Map<string, number>()
  const out: CompletionItem[] = []
  const score = (item: CompletionItem) => (item.command ? 4 : 0) + (item.detail ? 2 : 0) + (item.documentation ? 1 : 0)

  for (const item of items) {
    const existingIdx = byLabel.get(item.label)

    if (existingIdx === undefined) {
      byLabel.set(item.label, out.length)
      out.push(item)
    } else if (score(item) > score(out[existingIdx])) {
      out[existingIdx] = item
    }
  }

  return out
}

const LOCKFILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'])

/** A position written as `file:line:col` (1-based), relative to the file that holds the comment. */
const SOURCE_COMMENT = /^\s*\/\/\s*@source\s+(.+):(\d+):(\d+)\s*$/

/**
 * Typings a plug-in emits copy types from the user's code (Livewire's render() data). A `// @source file:line:col`
 * line right above a declaration says where it was written: go-to lands there instead of on the copy.
 */
function followSource<
  T extends {
    uri?: string
    range?: Range
    targetUri?: string
    targetRange?: Range
    targetSelectionRange?: Range
  },
>(location: T): T {
  const uri = location.targetUri ?? location.uri
  const range = location.targetSelectionRange ?? location.range

  if (!uri?.endsWith('.d.ts') || !range || range.start.line === 0) {
    return location
  }

  const file = URI.parse(uri).fsPath
  let lines: string[]

  try {
    lines = fs.readFileSync(file, 'utf8').split('\n')
  } catch {
    return location
  }

  const comment = SOURCE_COMMENT.exec(lines[range.start.line - 1] ?? '')

  if (!comment) {
    return location
  }

  const target = URI.file(path.resolve(path.dirname(file), comment[1])).toString()

  const at = {
    line: Number(comment[2]) - 1,
    character: Number(comment[3]) - 1,
  }

  const point = { start: at, end: at }

  return 'targetUri' in location
    ? {
        ...location,
        targetUri: target,
        targetRange: point,
        targetSelectionRange: point,
      }
    : { ...location, uri: target, range: point }
}

export function startServer() {
  const connection = createConnection()
  const server = createServer(connection)
  const log = (message: string) => connection.console.log(message)
  const projects = new Map<string, Project>()
  let workspaceRoot = process.cwd()
  let trusted = true
  /** one Volar language per TypeScript project, to recompile open templates when the plug-ins change */
  const languages = new Set<Language<URI>>()
  /** cached `.d.ts` files discovered in each project's `node_modules/.edge-lsp` (cleared on sync) */
  const extraDtsCache = new Map<string, string[]>()
  /** listeners registered by volar-service-html to refresh custom HTML data when plug-ins reload */
  const htmlDataListeners = new Set<() => void>()
  /** Hybrid Mode state: delegates TypeScript queries to the editor's tsserver via `tsserver/request`. */
  let hybridMode = false
  let dtsVersion = 1

  const notifyHtmlDataChanged = () => {
    for (const listener of htmlDataListeners) {
      listener()
    }
  }

  const extraDtsFor = (root: string): string[] => {
    const dir = path.join(root, OUT_DIR)
    let extra = extraDtsCache.get(dir)

    if (!extra) {
      extra = fs.existsSync(dir)
        ? fs
            .readdirSync(dir)
            .filter((f) => f.endsWith('.d.ts'))
            .map((f) => path.join(dir, f).replaceAll('\\', '/'))
        : []
      extraDtsCache.set(dir, extra)
    }

    return extra
  }

  const tsserverRequest: TsServerRequester = async <T = unknown>(
    command: string,
    args: unknown,
    token?: CancellationToken,
  ): Promise<T | null> => {
    if (token?.isCancellationRequested) {
      return null
    }

    try {
      const result = token
        ? await connection.sendRequest<T | null>('tsserver/request', { command, args }, token)
        : await connection.sendRequest<T | null>('tsserver/request', {
            command,
            args,
          })

      return result ?? null
    } catch {
      return null
    }
  }

  /** the deepest known project folder that contains the file (monorepos, nested apps) */
  const projectFor = (fileName: string) => {
    let best: Project | undefined

    for (const p of projects.values()) {
      const inside = (fileName + path.sep).startsWith(p.root + path.sep)

      if (inside && (!best || p.root.length > best.root.length)) {
        best = p
      }
    }

    return best
  }

  const ensureTagCache = (p: Project) => {
    // first folder wins on a clash, as in viewsDirs; invalidated immediately by the file watcher on .edge create/delete
    if (Date.now() - p.tagCache.at > 30_000) {
      p.tagCache = {
        at: Date.now(),
        tags: Object.assign({}, ...[...p.views].reverse().map(listComponentTags)),
        viewNames: new Set(p.views.flatMap((dir) => Object.keys(listViews(dir)))),
      }
    }
  }

  const getCtx = (fileName: string): CompileContext => {
    const p = projectFor(fileName)

    if (!p) {
      return {}
    }

    ensureTagCache(p)

    return contextFor(path.relative(p.root, fileName).split(path.sep).join('/'), p.plugins, {
      componentTags: p.tagCache.tags,
      viewNames: p.tagCache.viewNames,
    })
  }

  // Volar returns the hoisted binding (`const { count } = __state`, mapped back to the first use) next to the real
  // declaration, so Ctrl+click would open a peek that includes the cursor itself instead of jumping.
  // Drop results that point at the position that was asked about.
  const onDefinition = connection.onDefinition.bind(connection)
  connection.onDefinition = (handler) =>
    onDefinition(async (params, ...rest) => {
      const result = await handler(params, ...rest)

      if (!Array.isArray(result)) {
        return result
      }

      const { line, character } = params.position

      const covers = (uri: string, r: { start: typeof params.position; end: typeof params.position }) =>
        uri === params.textDocument.uri &&
        (r.start.line < line || (r.start.line === line && r.start.character <= character)) &&
        (r.end.line > line || (r.end.line === line && r.end.character >= character))

      const kept = result.filter((d) =>
        'targetUri' in d ? !covers(d.targetUri, d.targetSelectionRange) : !covers(d.uri, d.range),
      )

      return (kept.length ? kept : result).map(followSource) as typeof result
    })

  // A template cannot import anything: TypeScript's auto-import suggestions (`count` from node:console, ...) would
  // insert an `import` into the generated code, which maps to nothing in the .edge file. Drop them, and the
  // generated glue (`__e`, `__state`, `__render`, ...), which is not part of the template's scope.
  const onCompletion = connection.onCompletion.bind(connection)
  connection.onCompletion = (handler) =>
    onCompletion(async (params, ...rest) => {
      const result = await handler(params, ...rest)

      if (!result || !params.textDocument.uri.endsWith('.edge')) {
        return result
      }

      if (Array.isArray(result)) {
        return dedupeCompletions(result.filter(isTemplateScope))
      }

      if (result && 'items' in result) {
        return {
          ...result,
          items: dedupeCompletions(result.items.filter(isTemplateScope)),
        }
      }

      return result
    })

  /** sync() writes into the workspace: every call goes through here, so none happens without trust */
  const syncIfTrusted = (root: string, plugins: LoadedPlugin[]) => (trusted ? sync(root, plugins) : [])

  // views writes generated files into the project, so like the plug-ins it waits for a trusted workspace
  const projectPlugins = async (root: string) => {
    const plugins = [configPlugin(root), ...(await loadPlugins(root, { trusted, log }))].filter(
      (p): p is LoadedPlugin => !!p,
    )

    if (trusted) {
      plugins.push(viewsPlugin(root, plugins))
    }

    return plugins
  }

  // The generated .d.ts live in node_modules, whose changes editors do not report. After writing them the server
  // reports them itself, through the handlers Volar registered for the editor's notifications, so the TypeScript
  // project reads them again.
  const watchedFileHandlers: ((params: DidChangeWatchedFilesParams) => void)[] = []
  const onDidChangeWatchedFiles = connection.onDidChangeWatchedFiles.bind(connection)
  connection.onDidChangeWatchedFiles = (handler) => {
    watchedFileHandlers.push(handler)

    return onDidChangeWatchedFiles(handler)
  }

  const reportWritten = (files: string[]) => {
    if (!files.length) {
      return
    }

    extraDtsCache.clear()
    dtsVersion += 1

    const changes = files.map((file) => ({
      uri: URI.file(file).toString(),
      type: FileChangeType.Created as FileChangeType,
    }))

    for (const handler of watchedFileHandlers) {
      handler({ changes })
    }
  }

  connection.listen()

  connection.onInitialize(async (params) => {
    const folder = params.workspaceFolders?.[0]?.uri ?? params.rootUri

    if (folder) {
      workspaceRoot = URI.parse(folder).fsPath
    }

    const initOptions = params.initializationOptions as
      | { trusted?: boolean; hybridMode?: boolean; tsVersion?: string }
      | undefined

    trusted = initOptions?.trusted !== false
    // Hybrid Mode reads the runtime typings from disk, which an untrusted workspace never gets: use our own TypeScript
    hybridMode = trusted && initOptions?.hybridMode === true
    const ts = hybridMode ? ownTs : tsFor(workspaceRoot, trusted)

    if (hybridMode) {
      const ver = initOptions?.tsVersion ? ` ${initOptions.tsVersion}` : ''
      log(`[edge-lsp] Hybrid Mode (delegating TypeScript${ver} to editor tsserver)`)
    } else {
      log(`[edge-lsp] TypeScript ${ts.version}`)
    }

    const roots = findProjectRoots(workspaceRoot)

    if (!roots.length) {
      roots.push(workspaceRoot)
    }

    for (const root of roots) {
      const plugins = await projectPlugins(root)

      projects.set(root, {
        root,
        plugins,
        views: viewsDirs(root, plugins),
        tagCache: { at: 0, tags: {}, viewNames: new Set() },
      })
      const rel = path.relative(workspaceRoot, root) || '.'

      if (trusted) {
        const names = plugins.map((p) => p.name).join(', ') || 'no plug-ins'
        log(`[edge-lsp] project ${rel}: synced ${syncIfTrusted(root, plugins).length} files into ${OUT_DIR} (${names})`)
      } else {
        log(`[edge-lsp] project ${rel}: untrusted workspace, plug-ins disabled`)
      }
    }

    const project = hybridMode
      ? createSimpleProject([edgeLanguagePlugin(getCtx)])
      : createTypeScriptProject(ts, undefined, ({ projectHost, configFileName, sys }) => {
          // OUT_DIR is inside node_modules, which no tsconfig includes: the generated .d.ts (runtime, views, plug-ins)
          // become root files of the project, so the tsconfig needs no change.
          // Also exclude unopened .edge templates from the TypeScript program: templates never import each other via TS
          // (component Props already live in views.d.ts), so compiling 100+ closed templates only slows down startup and edits.
          const base = projectHost.getScriptFileNames.bind(projectHost)
          const projectDir = configFileName ? path.dirname(configFileName) : undefined

          // untrusted: nothing is written, and whatever sits in OUT_DIR is the workspace's: serve the runtime typings
          // from memory at the path sync() would have written them to
          const runtimeDts =
            !trusted && projectDir ? path.join(projectDir, OUT_DIR, 'runtime.d.ts').replaceAll('\\', '/') : undefined

          if (runtimeDts) {
            const { fileExists, readFile } = sys
            sys.fileExists = (file) => file === runtimeDts || fileExists(file)
            sys.readFile = (file, encoding) => (file === runtimeDts ? RUNTIME_DTS : readFile(file, encoding))
          }

          projectHost.getScriptFileNames = () => {
            const openEdges = new Set<string>()

            for (const doc of server.documents.all()) {
              const parsed = URI.parse(doc.uri)

              if (parsed.path.endsWith('.edge')) {
                openEdges.add(parsed.fsPath.replaceAll('\\', '/'))
              }
            }

            const names = base().filter((name) => !name.endsWith('.edge') || openEdges.has(name.replaceAll('\\', '/')))

            if (!projectDir) {
              return names
            }

            const seen = new Set(names)

            for (const file of runtimeDts ? [runtimeDts] : extraDtsFor(projectDir)) {
              if (!seen.has(file)) {
                names.push(file)
              }
            }

            return names
          }

          return {
            languagePlugins: [edgeLanguagePlugin(getCtx)],
            setup: ({ language }) => {
              // the server's projects are keyed by URI (createTypeScriptProject), whatever the context type says
              languages.add(language as Language<URI>)
            },
          }
        })

    const tsServices = hybridMode
      ? [
          edgeHybridTsPlugin(tsserverRequest, (f) => {
            const p = projectFor(f)

            if (!p) {
              return undefined
            }

            return {
              root: p.root,
              extraDts: extraDtsFor(p.root),
              dtsVersion,
              directives: getCtx(f).directives ?? [],
            }
          }),
        ]
      : createTsServices(ts)

    return server.initialize(params, project, [
      edgeTagCompletionPlugin((f) => {
        const p = projectFor(f)

        if (!p) {
          return undefined
        }

        const ctx = getCtx(f)

        return {
          tags: ctx.tags ?? {},
          componentTags: ctx.componentTags ?? {},
          componentDocs: ctx.componentDocs ?? {},
          viewNames: ctx.viewNames ?? new Set(),
          elements: ctx.elements ?? [],
        }
      }),
      ...tsServices,
      createHtmlService({
        getCustomData: (context) => {
          const configFile = context.project.typescript?.configFileName
          const matched = configFile ? projectFor(path.dirname(configFile)) : undefined
          const targetProjects = matched ? [matched] : [...projects.values()]

          return createHtmlDataProviders(() =>
            targetProjects.map((p) => {
              ensureTagCache(p)

              return {
                directives: p.plugins.flatMap((plugin) => plugin.directives ?? []),
                elements: p.plugins.flatMap((plugin) => plugin.elements ?? []),
                componentTags: p.tagCache.tags,
                componentDocs: Object.assign({}, ...p.plugins.map((plugin) => plugin.componentDocs ?? {})),
                htmlData: p.plugins.flatMap((plugin) => (plugin.htmlData ? [plugin.htmlData] : [])),
              }
            }),
          )
        },
        onDidChangeCustomData: (listener) => {
          htmlDataListeners.add(listener)

          return { dispose: () => htmlDataListeners.delete(listener) }
        },
      }),
      edgeHoverPlugin((f) => {
        const p = projectFor(f)

        if (!p) {
          return undefined
        }

        const ctx = getCtx(f)

        return {
          tags: ctx.tags ?? {},
          componentTags: ctx.componentTags ?? {},
          componentDocs: ctx.componentDocs ?? {},
        }
      }),
      edgeDiagnosticsPlugin(),
      ...(hybridMode ? [] : [edgeCompletionPlugin(ts, (f) => getCtx(f).directives ?? [])]),
      edgeNavigationPlugin((f) => {
        const p = projectFor(f)

        return (
          p && {
            views: p.views,
            componentTags: p.tagCache.tags,
            viewNames: p.tagCache.viewNames,
            elements: getCtx(f).elements ?? [],
          }
        )
      }),
    ])
  })

  connection.onInitialized(() => {
    server.initialized()

    if (hybridMode) {
      // Verify the tsserver/request bridge after initialized (vscode-languageclient registers request handlers only after initialize)
      void tsserverRequest<{ ok?: boolean; tsVersion?: string }>('_edge:ping', {}).then((ping) => {
        if (ping?.ok) {
          log(`[edge-lsp] Hybrid Mode bridge verified (tsserver ${ping.tsVersion ?? 'ready'})`)
        } else {
          log('[edge-lsp] Warning: Hybrid Mode tsserver/request bridge did not answer _edge:ping')
        }
      })

      server.documents.onDidClose(({ document }) => {
        const uri = URI.parse(document.uri)

        if (uri.path.endsWith('.edge')) {
          const p = projectFor(uri.fsPath)
          void tsserverRequest('_edge:close', {
            file: virtualTsPath(uri.fsPath),
            projectRoot: p?.root,
          })
        }
      })
    }

    // Volar caches every file it reads; without these watchers an edited (and saved) component class keeps its old
    // text in the server, so types and go-to positions in the templates go stale
    server.fileWatcher.watchFiles(['**/*.{ts,tsx,mts,cts,js,mjs,cjs,json,edge}', '**/{pnpm-lock.yaml,yarn.lock}'])
    // a saved .edge may change its @ts Props, a saved .ts or watched file what a plug-in emits: sync that project
    // again; a changed package.json or lockfile may add, remove or update a plug-in: load the plug-ins again
    const pending = new Map<string, { timer: NodeJS.Timeout; reload: boolean }>()

    const schedule = (p: Project, reload: boolean) => {
      const current = pending.get(p.root)

      if (current && (current.reload || !reload)) {
        return
      }

      if (current) {
        clearTimeout(current.timer)
      }

      const timer = setTimeout(() => {
        pending.delete(p.root)

        if (reload) {
          void reloadProject(p).catch((err) => log(`[edge-lsp] reload error: ${String(err)}`))
        } else {
          reportWritten(syncIfTrusted(p.root, p.plugins))
          // what a plug-in watches (Livewire's components.json) can change a template's state type: compile the open
          // templates again, or they keep the context they were compiled with
          void recompileOpen(p).catch((err) => log(`[edge-lsp] recompile error: ${String(err)}`))
        }
      }, 400)

      pending.set(p.root, { timer, reload })
    }

    server.fileWatcher.onDidChangeWatchedFiles(({ changes }) => {
      for (const change of changes) {
        const file = URI.parse(change.uri).fsPath

        // a lockfile may sit above the projects (monorepo root): every project under it
        if (LOCKFILES.has(path.basename(file))) {
          const dir = path.dirname(file) + path.sep

          for (const p of projects.values()) {
            if ((p.root + path.sep).startsWith(dir)) {
              schedule(p, true)
            }
          }

          continue
        }

        const p = projectFor(file)

        if (!p) {
          continue
        }

        const rel = path.relative(p.root, file).split(path.sep).join('/')

        if (rel === 'package.json' || /^edge-lsp\/[^/]+\/package\.json$/.test(rel)) {
          schedule(p, true)
          continue
        }

        if (file.endsWith('.edge') && change.type !== FileChangeType.Changed) {
          p.tagCache.at = 0
          notifyHtmlDataChanged()
        }

        // a project source, or a file a plug-in asked to watch (Livewire's components.json...)
        const isSource = /\.(ts|mts|cts|edge)$/.test(file) && !/[\\/](node_modules|\.adonisjs)[\\/]/.test(file)

        if (isSource || p.plugins.some((plugin) => plugin.watch?.includes(rel))) {
          schedule(p, false)
        }
      }
    })
  })

  /** A template's context comes from the plug-ins: compile the open ones again after they change. */
  const recompileOpen = async (p: Project) => {
    const allLanguages = new Set<Language<URI>>(languages)
    const services = await server.project.getExistingLanguageServices()

    for (const ls of services) {
      allLanguages.add(ls.context.language as Language<URI>)
    }

    for (const document of server.documents.all()) {
      const uri = URI.parse(document.uri)

      if (!uri.fsPath.endsWith('.edge') || !(uri.fsPath + path.sep).startsWith(p.root + path.sep)) {
        continue
      }

      for (const language of allLanguages) {
        language.scripts.set(uri, ownTs.ScriptSnapshot.fromString(document.getText()), 'edge')
      }
    }
  }

  /** A dependency was added, removed or updated: find the project's plug-ins again. */
  const reloadProject = async (p: Project) => {
    p.plugins = await projectPlugins(p.root)
    p.views = viewsDirs(p.root, p.plugins)
    p.tagCache.at = 0
    const written = syncIfTrusted(p.root, p.plugins)
    const names = p.plugins.map((plugin) => plugin.name).join(', ') || 'no plug-ins'
    log(`[edge-lsp] project ${path.relative(workspaceRoot, p.root) || '.'}: plug-ins reloaded (${names})`)
    reportWritten(written)
    notifyHtmlDataChanged()
    await recompileOpen(p)
  }

  connection.onShutdown(server.shutdown)
}
