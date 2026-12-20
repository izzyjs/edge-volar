// TypeScript Server Plugin for Edge Volar Hybrid Mode.
// Runs inside VS Code's own tsserver and maintains a lightweight shadow ts.LanguageService per project that shares
// tsserver's DocumentRegistry (reusing all parsed .ts/.d.ts ASTs in memory) and live unsaved .ts buffers without
// ever mutating the user's ConfiguredProject. That guarantees zero leakage of Edge globals ($props, route, __e) or
// virtual template files into real .ts files, while still sharing tsserver's warm AST cache and live edits.
import fs from 'node:fs'
import path from 'node:path'
import { extractStateMembers, inspectStateSlot, type StateMember, type StateSlot } from './state_slot.ts'
import type ts from 'typescript'

type TS = typeof ts

export type EdgeTsStateMember = StateMember

export type EdgeTsStateSlot = StateSlot

export interface EdgeTsBaseArgs {
  /** Virtual TS file name for the template (`<edgePath>.__edge__.ts`). */
  file: string
  /** Monotonic template version; `text` may be omitted when unchanged since the last sync. */
  version: number
  /** Compiled virtual TypeScript for the template (sent on first sync, edits, or after `{ needText: true }`). */
  text?: string
  /** Project root folder (containing tsconfig.json). */
  projectRoot: string
  /** Generated `.d.ts` files in `node_modules/.edge-lsp`. */
  extraDts: string[]
  /** Monotonic version incremented whenever `extraDts` are rewritten. */
  dtsVersion: number
}

export interface EdgeTsPositionArgs extends EdgeTsBaseArgs {
  offset: number
}

export interface EdgeTsCompletionArgs extends EdgeTsPositionArgs {
  triggerCharacter?: string
  directivePrefixes?: string[]
}

export interface EdgeTsCompletionDetailsArgs extends EdgeTsPositionArgs {
  name: string
  source?: string
  data?: ts.CompletionEntryData
}

export interface EdgeTsStateMembersArgs extends EdgeTsBaseArgs {
  want: 'all' | 'methods' | 'properties'
  skipHoisted?: boolean
}

export interface EdgeTsRenameArgs extends EdgeTsPositionArgs {
  /** When true, only check whether rename is allowed and return the trigger span. */
  prepareOnly?: boolean
}

export interface EdgeTsCloseArgs {
  file: string
  projectRoot?: string
}

export interface EdgeTsNeedText {
  needText: true
}

export interface EdgeTsDiagnosticItem {
  start: number
  length: number
  code: number
  category: number
  message: string
  deprecated?: boolean
  unnecessary?: boolean
}

export interface EdgeTsHoverResult {
  start: number
  length: number
  displayParts: ts.SymbolDisplayPart[]
  documentation: ts.SymbolDisplayPart[]
  tags: ts.JSDocTagInfo[]
}

export interface EdgeTsCompletionEntry {
  name: string
  kind: string
  sortText: string
  insertText?: string
  isSnippet?: boolean
  hasAction?: boolean
  source?: string
  data?: ts.CompletionEntryData
  replacementSpan?: { start: number; length: number }
}

export interface EdgeTsCompletionResult {
  entries: EdgeTsCompletionEntry[]
  stateSlot?: EdgeTsStateSlot
  stateMembers?: EdgeTsStateMember[]
}

export interface EdgeTsCompletionDetailsResult {
  displayParts: ts.SymbolDisplayPart[]
  documentation: ts.SymbolDisplayPart[]
  tags: ts.JSDocTagInfo[]
}

export interface EdgeTsPosition {
  line: number
  character: number
}

export interface EdgeTsRange {
  start: EdgeTsPosition
  end: EdgeTsPosition
}

export interface EdgeTsDefinitionResult {
  textSpan: { start: number; length: number }
  definitions: {
    fileName: string
    start: number
    length: number
    range?: EdgeTsRange
    contextStart?: number
    contextLength?: number
    contextRange?: EdgeTsRange
  }[]
}

export interface EdgeTsReferenceLocation {
  fileName: string
  start: number
  length: number
  range?: EdgeTsRange
  isWriteAccess?: boolean
}

export interface EdgeTsRenameResult {
  canRename: boolean
  triggerSpan?: { start: number; length: number }
  displayName?: string
  localizedErrorMessage?: string
  locations?: EdgeTsReferenceLocation[]
}

export interface EdgeTsSignatureHelpResult {
  selectedItemIndex: number
  argumentIndex: number
  argumentCount: number
  items: {
    prefixDisplayParts: ts.SymbolDisplayPart[]
    suffixDisplayParts: ts.SymbolDisplayPart[]
    separatorDisplayParts: ts.SymbolDisplayPart[]
    documentation: ts.SymbolDisplayPart[]
    tags: ts.JSDocTagInfo[]
    parameters: {
      name: string
      displayParts: ts.SymbolDisplayPart[]
      documentation: ts.SymbolDisplayPart[]
      isOptional: boolean
    }[]
  }[]
}

export interface EdgeTsHighlightSpan {
  start: number
  length: number
  isWrite: boolean
}

interface VirtualFile {
  text: string
  version: number
  snapshot: ts.IScriptSnapshot
}

interface ParsedTsConfig {
  configPath: string
  mtimeMs: number
  fileNames: string[]
  options: ts.CompilerOptions
}

interface ShadowProject {
  root: string
  virtualFiles: Map<string, VirtualFile>
  extraDts: string[]
  dtsVersion: number
  dtsSnapshots: Map<string, { version: number; snapshot: ts.IScriptSnapshot }>
  parsedConfig?: ParsedTsConfig
  localVersion: number
  beginRequest: () => void
  ls: ts.LanguageService
}

const CAPABILITIES = [
  'diagnostics',
  'hover',
  'completions',
  'completionDetails',
  'definition',
  'references',
  'rename',
  'signatureHelp',
  'documentHighlight',
  'stateMembers',
] as const

const normalize = (p: string) => p.replaceAll('\\', '/')

function safeRealpath(p: string): string {
  try {
    return normalize(fs.realpathSync(p))
  } catch {
    return normalize(p)
  }
}

function safeMtimeMs(p: string): number {
  try {
    return fs.statSync(p).mtimeMs
  } catch {
    return 0
  }
}

function parseConfigFromDisk(ts: TS, configPath: string): ParsedTsConfig | undefined {
  if (!fs.existsSync(configPath)) {
    return undefined
  }

  const parsed = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} },
  )

  if (!parsed) {
    return undefined
  }

  // Solution-style tsconfig (`files: []` + `references`): follow the first referenced config with real root files
  if (!parsed.fileNames.length && parsed.projectReferences?.length) {
    const dir = path.dirname(configPath)

    for (const ref of parsed.projectReferences) {
      const refPath = path.resolve(dir, ref.path)

      const childConfig =
        fs.existsSync(refPath) && fs.statSync(refPath).isDirectory() ? path.join(refPath, 'tsconfig.json') : refPath

      const child = parseConfigFromDisk(ts, childConfig)

      if (child?.fileNames.length) {
        return child
      }
    }
  }

  return {
    configPath: normalize(configPath),
    mtimeMs: safeMtimeMs(configPath),
    fileNames: parsed.fileNames.map(normalize),
    options: parsed.options,
  }
}

function matchConfigured(
  projectService: ts.server.ProjectService,
  configPath: string,
): ts.server.ConfiguredProject | undefined {
  const norm = normalize(configPath)
  const lower = norm.toLowerCase()
  const realLower = safeRealpath(configPath).toLowerCase()

  for (const [key, proj] of projectService.configuredProjects) {
    const keyLower = normalize(key).toLowerCase()

    if (keyLower === lower || keyLower === realLower) {
      return proj
    }
  }

  return undefined
}

function findConfiguredProject(
  ts: TS,
  projectService: ts.server.ProjectService,
  root: string,
): ts.server.ConfiguredProject | undefined {
  const configPath = path.join(root, 'tsconfig.json')
  const direct = matchConfigured(projectService, configPath)

  if (!direct) {
    return undefined
  }

  // Solution-style tsconfig (`files: []` + `references`): prefer a referenced child project with actual source files
  if (!direct.getScriptFileNames().length) {
    const refs = direct.getLanguageService(false).getProgram()?.getResolvedProjectReferences() ?? []

    for (const ref of refs) {
      if (!ref) {
        continue
      }

      const child = matchConfigured(projectService, ref.sourceFile.fileName)

      if (child?.getScriptFileNames().length) {
        return child
      }
    }

    // Fallback to parsing references on disk if child projects are already loaded
    const parsed = ts.getParsedCommandLineOfConfigFile(
      configPath,
      {},
      { ...ts.sys, onUnRecoverableConfigFileDiagnostic() {} },
    )

    for (const ref of parsed?.projectReferences ?? []) {
      const refPath = path.resolve(root, ref.path)

      const childPath =
        fs.existsSync(refPath) && fs.statSync(refPath).isDirectory() ? path.join(refPath, 'tsconfig.json') : refPath

      const child = matchConfigured(projectService, childPath)

      if (child?.getScriptFileNames().length) {
        return child
      }
    }
  }

  return direct
}

const AMBIENT_RE = /\bdeclare\s+(?:module|global)\b|\/\/\/\s*<reference/

function filterSlimRoots(
  ts: TS,
  files: readonly string[],
  ambientCache: Map<string, { mtimeMs: number; isAmbient: boolean }>,
): string[] {
  const out: string[] = []

  for (const file of files) {
    const norm = normalize(file)

    if (norm.endsWith('.d.ts') || /(?:^|\/)types\//.test(norm)) {
      out.push(file)
      continue
    }

    const mtimeMs = safeMtimeMs(file)
    const cached = ambientCache.get(norm)

    if (cached && cached.mtimeMs === mtimeMs) {
      if (cached.isAmbient) {
        out.push(file)
      }

      continue
    }

    const content = ts.sys.readFile(file)
    const isAmbient = content !== undefined && AMBIENT_RE.test(content)
    ambientCache.set(norm, { mtimeMs, isAmbient })

    if (isAmbient) {
      out.push(file)
    }
  }

  return out
}

function createShadowProject(
  ts: TS,
  projectService: ts.server.ProjectService,
  serviceRegistry: ts.DocumentRegistry | undefined,
  root: string,
): ShadowProject {
  const state = {
    root,
    virtualFiles: new Map<string, VirtualFile>(),
    extraDts: [] as string[],
    dtsVersion: 0,
    dtsSnapshots: new Map<string, { version: number; snapshot: ts.IScriptSnapshot }>(),
    parsedConfig: undefined as ParsedTsConfig | undefined,
    localVersion: 1,
  }

  const ambientCache = new Map<string, { mtimeMs: number; isAmbient: boolean }>()
  const outDirPrefix = `${normalize(path.join(root, 'node_modules/.edge-lsp'))}/`

  // Cached per request so 2,000-file getScriptVersion loops don't repeat configuredProjects/realpathSync lookups (M3)
  let cachedConfigured: ts.server.ConfiguredProject | undefined
  let hasCachedConfigured = false

  const activeConfig = (): ts.server.ConfiguredProject | undefined => {
    if (!hasCachedConfigured) {
      cachedConfigured = findConfiguredProject(ts, projectService, root)
      hasCachedConfigured = true
    }

    return cachedConfigured
  }

  const beginRequest = () => {
    hasCachedConfigured = false
  }

  const diskConfig = (): ParsedTsConfig | undefined => {
    const configPath = path.join(root, 'tsconfig.json')
    const mtimeMs = safeMtimeMs(configPath)

    if (!state.parsedConfig || state.parsedConfig.mtimeMs !== mtimeMs) {
      state.parsedConfig = parseConfigFromDisk(ts, configPath)
      state.localVersion += 1
    }

    return state.parsedConfig
  }

  const registry = createShadowDocumentRegistry(
    ts,
    projectService,
    serviceRegistry,
    (normFile) => state.virtualFiles.has(normFile) || state.dtsSnapshots.has(normFile),
  )

  const host: ts.LanguageServiceHost = {
    getProjectVersion: () => {
      let openVersions = ''

      for (const openPath of projectService.openFiles.keys()) {
        const openInfo = projectService.getScriptInfoForPath(openPath)

        if (openInfo) {
          openVersions += `|${openPath}:${openInfo.getLatestVersion()}`
        }
      }

      const configured = activeConfig()

      if (configured) {
        return `${state.localVersion}:${configured.getProjectVersion()}${openVersions}`
      }

      const cfg = diskConfig()

      return `${state.localVersion}:disk:${cfg?.mtimeMs ?? 0}${openVersions}`
    },

    getCompilationSettings: () => {
      const configured = activeConfig()

      if (configured) {
        return configured.getCompilationSettings()
      }

      return (
        diskConfig()?.options ?? {
          target: ts.ScriptTarget.ESNext,
          module: ts.ModuleKind.ESNext,
          moduleResolution: ts.ModuleResolutionKind.Bundler,
          strict: true,
          skipLibCheck: true,
        }
      )
    },

    getScriptFileNames: () => {
      const configured = activeConfig()
      const rawBase = configured ? configured.getScriptFileNames() : (diskConfig()?.fileNames ?? [])
      // Only include .d.ts, types/, and ambient module/global augmentations as roots; component classes and models
      // are pulled in on demand via imports from extraDts and open .edge templates (cuts program size & latency ~3.6x).
      const base = filterSlimRoots(ts, rawBase, ambientCache)
      const seen = new Set(base.map(normalize))
      const out = [...base]

      for (const file of state.extraDts) {
        if (!seen.has(file) && state.dtsSnapshots.has(file)) {
          seen.add(file)
          out.push(file)
        }
      }

      for (const file of state.virtualFiles.keys()) {
        if (!seen.has(file)) {
          seen.add(file)
          out.push(file)
        }
      }

      return out
    },

    getScriptVersion: (fileName) => {
      const norm = normalize(fileName)
      const virtual = state.virtualFiles.get(norm)

      if (virtual) {
        return String(virtual.version)
      }

      const dts = state.dtsSnapshots.get(norm)

      if (dts) {
        return String(dts.version)
      }

      if (norm.startsWith(outDirPrefix)) {
        return `${state.dtsVersion}:${safeMtimeMs(fileName)}`
      }

      // Live version from tsserver (reflects unsaved edits in open .ts files immediately!)
      const scriptInfo = projectService.getScriptInfo(norm)

      if (scriptInfo) {
        return scriptInfo.getLatestVersion()
      }

      const configured = activeConfig()

      if (configured) {
        return configured.getScriptVersion(fileName)
      }

      return String(safeMtimeMs(fileName) || 1)
    },

    getScriptSnapshot: (fileName) => {
      const norm = normalize(fileName)
      const virtual = state.virtualFiles.get(norm)

      if (virtual) {
        return virtual.snapshot
      }

      const dts = state.dtsSnapshots.get(norm)

      if (dts) {
        return dts.snapshot
      }

      // Live snapshot from tsserver (reflects unsaved edits in open .ts files immediately!)
      const scriptInfo = projectService.getScriptInfo(norm)

      if (scriptInfo) {
        return scriptInfo.getSnapshot()
      }

      const configured = activeConfig()

      if (configured) {
        const snap = configured.getScriptSnapshot(fileName)

        if (snap) {
          return snap
        }
      }

      const content = ts.sys.readFile(fileName)

      return content !== undefined ? ts.ScriptSnapshot.fromString(content) : undefined
    },

    getCurrentDirectory: () => root,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: (fileName) => {
      const norm = normalize(fileName)

      return state.virtualFiles.has(norm) || state.dtsSnapshots.has(norm) || ts.sys.fileExists(fileName)
    },
    readFile: (fileName, encoding) => {
      const norm = normalize(fileName)
      const virtual = state.virtualFiles.get(norm)

      if (virtual) {
        return virtual.text
      }

      return ts.sys.readFile(fileName, encoding)
    },
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
    realpath: ts.sys.realpath,
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
  }

  return Object.assign(state, { beginRequest, ls: ts.createLanguageService(host, registry) })
}

function spanToRange(
  program: ts.Program | undefined,
  fileName: string,
  start: number,
  length: number,
): EdgeTsRange | undefined {
  const sf = program?.getSourceFile(fileName) ?? program?.getSourceFile(normalize(fileName))

  if (!sf) {
    return undefined
  }

  return {
    start: sf.getLineAndCharacterOfPosition(start),
    end: sf.getLineAndCharacterOfPosition(start + length),
  }
}

function syncExtraDts(ts: TS, shadow: ShadowProject, extraDts: string[], dtsVersion: number) {
  const normalized = extraDts.map(normalize)

  const listChanged =
    normalized.length !== shadow.extraDts.length || normalized.some((f, i) => f !== shadow.extraDts[i])

  if (!listChanged && dtsVersion === shadow.dtsVersion) {
    return
  }

  shadow.extraDts = normalized
  shadow.dtsVersion = dtsVersion
  shadow.localVersion += 1

  const nextSet = new Set(normalized)

  // Drop removed .d.ts files cleanly (fixes M8)
  for (const oldFile of shadow.dtsSnapshots.keys()) {
    if (!nextSet.has(oldFile)) {
      shadow.dtsSnapshots.delete(oldFile)
    }
  }

  for (const file of normalized) {
    const content = ts.sys.readFile(file)

    if (content === undefined) {
      shadow.dtsSnapshots.delete(file)
      continue
    }

    const prev = shadow.dtsSnapshots.get(file)
    const prevText = prev?.snapshot.getText(0, prev.snapshot.getLength())

    if (!prev || prevText !== content) {
      shadow.dtsSnapshots.set(file, {
        version: (prev?.version ?? 0) + 1,
        snapshot: ts.ScriptSnapshot.fromString(content),
      })
    }
  }
}

/**
 * Wraps `projectService.documentRegistry` so files already tracked by tsserver (every `.ts` and `node_modules/*.d.ts`
 * in the user's project) share tsserver's parsed SourceFile ASTs in memory, while virtual `.edge.__edge__.ts` files
 * and `extraDts` stay in an isolated local registry so tsserver's `_ProjectService.setDocument` assertion never fires.
 */
function createShadowDocumentRegistry(
  ts: TS,
  projectService: ts.server.ProjectService,
  sharedRegistry: ts.DocumentRegistry | undefined,
  isShadowOwned: (normFile: string) => boolean,
): ts.DocumentRegistry {
  const local = ts.createDocumentRegistry(ts.sys.useCaseSensitiveFileNames)

  if (!sharedRegistry) {
    return local
  }

  const ownedByShared = new Map<string, boolean>()
  const slotKey = (pathKey: ts.Path, key: ts.DocumentRegistryBucketKey) => `${pathKey}\0${key}`

  // Never route shadow-owned files (virtual __edge__.ts or extraDts) through sharedRegistry even if opened in editor
  const useShared = (fileName: string) => {
    const norm = normalize(fileName)

    return !isShadowOwned(norm) && Boolean(projectService.getScriptInfo(norm))
  }

  const toSettings = (settingsOrHost: ts.CompilerOptions | ts.MinimalResolutionCacheHost): ts.CompilerOptions =>
    typeof (settingsOrHost as ts.MinimalResolutionCacheHost).getCompilationSettings === 'function'
      ? (settingsOrHost as ts.MinimalResolutionCacheHost).getCompilationSettings()
      : (settingsOrHost as ts.CompilerOptions)

  const registry: ts.DocumentRegistry = {
    acquireDocument(...args) {
      const [fileName, settingsOrHost, snapshot, version, scriptKind, opts] = args
      const key = registry.getKeyForCompilationSettings(toSettings(settingsOrHost))

      return registry.acquireDocumentWithKey(
        fileName,
        fileName as ts.Path,
        settingsOrHost,
        key,
        snapshot,
        version,
        scriptKind,
        opts,
      )
    },
    acquireDocumentWithKey(...args) {
      const [fileName, pathKey, , key] = args
      const shared = useShared(fileName)
      ownedByShared.set(slotKey(pathKey, key), shared)
      const target = shared ? sharedRegistry : local

      return target.acquireDocumentWithKey(...args)
    },
    updateDocument(...args) {
      const [fileName, settingsOrHost, snapshot, version, scriptKind, opts] = args
      const key = registry.getKeyForCompilationSettings(toSettings(settingsOrHost))

      return registry.updateDocumentWithKey(
        fileName,
        fileName as ts.Path,
        settingsOrHost,
        key,
        snapshot,
        version,
        scriptKind,
        opts,
      )
    },
    updateDocumentWithKey(...args) {
      const [fileName, pathKey, , key, , , scriptKind] = args
      const sKey = slotKey(pathKey, key)
      const wasShared = ownedByShared.get(sKey) ?? false
      const shouldShare = useShared(fileName)

      if (shouldShare !== wasShared) {
        const oldTarget = wasShared ? sharedRegistry : local

        try {
          oldTarget.releaseDocumentWithKey(pathKey, key, scriptKind)
        } catch {
          // ignore if tsserver already released the ScriptInfo
        }

        ownedByShared.set(sKey, shouldShare)
        const newTarget = shouldShare ? sharedRegistry : local

        return newTarget.acquireDocumentWithKey(...args)
      }

      const target = shouldShare ? sharedRegistry : local

      return target.updateDocumentWithKey(...args)
    },
    getKeyForCompilationSettings(settings) {
      return sharedRegistry.getKeyForCompilationSettings(settings)
    },
    releaseDocument(
      fileName: string,
      compilationSettings: ts.CompilerOptions,
      scriptKind?: ts.ScriptKind,
      impliedNodeFormat?: ts.ResolutionMode,
    ) {
      const key = registry.getKeyForCompilationSettings(compilationSettings)

      if (impliedNodeFormat !== undefined && scriptKind !== undefined) {
        registry.releaseDocumentWithKey(fileName as ts.Path, key, scriptKind, impliedNodeFormat)
      } else {
        registry.releaseDocumentWithKey(fileName as ts.Path, key, scriptKind)
      }
    },
    releaseDocumentWithKey(
      pathKey: ts.Path,
      key: ts.DocumentRegistryBucketKey,
      scriptKind?: ts.ScriptKind,
      impliedNodeFormat?: ts.ResolutionMode,
    ) {
      const sKey = slotKey(pathKey, key)
      const wasShared = ownedByShared.get(sKey) ?? false
      ownedByShared.delete(sKey)
      const target = wasShared ? sharedRegistry : local

      try {
        if (impliedNodeFormat !== undefined && scriptKind !== undefined) {
          target.releaseDocumentWithKey(pathKey, key, scriptKind, impliedNodeFormat)
        } else {
          target.releaseDocumentWithKey(pathKey, key, scriptKind)
        }
      } catch {
        // ignore if tsserver already released the ScriptInfo
      }
    },
    reportStats() {
      return local.reportStats()
    },
  }

  return registry
}

const registeredSessions = new WeakSet<ts.server.Session>()

/** Creates the TypeScript Server Plugin module (`export = init`). */
export function createEdgeTsPlugin(modules: { typescript: TS }): ts.server.PluginModule {
  const ts = modules.typescript

  return {
    create(info) {
      const session = info.session
      const projectService = info.project.projectService

      if (session && typeof session.addProtocolHandler === 'function' && !registeredSessions.has(session)) {
        registeredSessions.add(session)

        // Share tsserver's own DocumentRegistry for tracked project files, keeping virtual files isolated
        const serviceRegistry = (projectService as { documentRegistry?: ts.DocumentRegistry }).documentRegistry
        const shadows = new Map<string, ShadowProject>()

        const getShadow = (projectRoot: string): ShadowProject => {
          const root = normalize(projectRoot)
          let shadow = shadows.get(root)

          if (!shadow) {
            shadow = createShadowProject(ts, projectService, serviceRegistry, root)
            shadows.set(root, shadow)
          }

          return shadow
        }

        const syncRequest = (args: EdgeTsBaseArgs): { file: string; shadow: ShadowProject } | EdgeTsNeedText => {
          const file = normalize(args.file)
          const shadow = getShadow(args.projectRoot)
          shadow.beginRequest()
          const existing = shadow.virtualFiles.get(file)

          if (args.text === undefined) {
            if (!existing || existing.version !== args.version) {
              return { needText: true }
            }
          } else if (!existing || existing.text !== args.text) {
            shadow.virtualFiles.set(file, {
              text: args.text,
              version: args.version,
              snapshot: ts.ScriptSnapshot.fromString(args.text),
            })
            shadow.localVersion += 1
          } else if (existing.version !== args.version) {
            existing.version = args.version
          }

          syncExtraDts(ts, shadow, args.extraDts, args.dtsVersion)

          return { file, shadow }
        }

        const reply = (response: unknown): ts.server.HandlerResponse => ({
          response: response as {},
          responseRequired: true,
        })

        session.addProtocolHandler('_edge:ping', () =>
          reply({ ok: true, tsVersion: ts.version, capabilities: CAPABILITIES }),
        )

        session.addProtocolHandler('_edge:diagnostics', (request) => {
          const synced = syncRequest(request.arguments as EdgeTsBaseArgs)

          if ('needText' in synced) {
            return reply(synced)
          }

          const raw = [
            ...synced.shadow.ls.getSyntacticDiagnostics(synced.file),
            ...synced.shadow.ls.getSemanticDiagnostics(synced.file),
            ...synced.shadow.ls.getSuggestionDiagnostics(synced.file),
          ]

          const items: EdgeTsDiagnosticItem[] = []

          for (const d of raw) {
            if (d.start === undefined || d.length === undefined) {
              continue
            }

            items.push({
              start: d.start,
              length: d.length,
              code: d.code,
              category: d.category,
              message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
              ...(d.reportsDeprecated && { deprecated: true }),
              ...(d.reportsUnnecessary && { unnecessary: true }),
            })
          }

          return reply({ items })
        })

        session.addProtocolHandler('_edge:hover', (request) => {
          const args = request.arguments as EdgeTsPositionArgs
          const synced = syncRequest(args)

          if ('needText' in synced) {
            return reply(synced)
          }

          const quick = synced.shadow.ls.getQuickInfoAtPosition(synced.file, args.offset)

          if (!quick) {
            return reply(null)
          }

          const result: EdgeTsHoverResult = {
            start: quick.textSpan.start,
            length: quick.textSpan.length,
            displayParts: quick.displayParts ?? [],
            documentation: quick.documentation ?? [],
            tags: quick.tags ?? [],
          }

          return reply(result)
        })

        session.addProtocolHandler('_edge:completions', (request) => {
          const args = request.arguments as EdgeTsCompletionArgs
          const synced = syncRequest(args)

          if ('needText' in synced) {
            return reply(synced)
          }

          const completions = synced.shadow.ls.getCompletionsAtPosition(synced.file, args.offset, {
            triggerCharacter: args.triggerCharacter as ts.CompletionsTriggerCharacter | undefined,
            includeCompletionsForModuleExports: false,
            includeCompletionsWithInsertText: true,
          })

          const entries: EdgeTsCompletionEntry[] = (completions?.entries ?? []).map((e) => ({
            name: e.name,
            kind: e.kind,
            sortText: e.sortText,
            ...(e.insertText !== undefined && { insertText: e.insertText }),
            ...(e.isSnippet && { isSnippet: true }),
            ...(e.hasAction && { hasAction: true }),
            ...(e.source && { source: e.source }),
            ...(e.data && { data: e.data }),
            ...(e.replacementSpan && { replacementSpan: e.replacementSpan }),
          }))

          const program = synced.shadow.ls.getProgram()
          const sf = program?.getSourceFile(synced.file)
          const stateSlot = sf ? inspectStateSlot(ts, sf, args.offset, args.directivePrefixes ?? []) : undefined
          const needsMembers = Boolean(stateSlot && !stateSlot.isDirectiveKey)

          const stateMembers =
            needsMembers && program && sf ? extractStateMembers(ts, program, sf, !stateSlot?.directiveKey) : undefined

          const result: EdgeTsCompletionResult = {
            entries,
            ...(stateSlot && { stateSlot }),
            ...(stateMembers && { stateMembers }),
          }

          return reply(result)
        })

        session.addProtocolHandler('_edge:completionDetails', (request) => {
          const args = request.arguments as EdgeTsCompletionDetailsArgs
          const synced = syncRequest(args)

          if ('needText' in synced) {
            return reply(synced)
          }

          const details = synced.shadow.ls.getCompletionEntryDetails(
            synced.file,
            args.offset,
            args.name,
            undefined,
            args.source,
            undefined,
            args.data,
          )

          if (!details) {
            return reply(null)
          }

          const result: EdgeTsCompletionDetailsResult = {
            displayParts: details.displayParts ?? [],
            documentation: details.documentation ?? [],
            tags: details.tags ?? [],
          }

          return reply(result)
        })

        session.addProtocolHandler('_edge:stateMembers', (request) => {
          const args = request.arguments as EdgeTsStateMembersArgs
          const synced = syncRequest(args)

          if ('needText' in synced) {
            return reply(synced)
          }

          const program = synced.shadow.ls.getProgram()
          const sf = program?.getSourceFile(synced.file)
          const members = program && sf ? extractStateMembers(ts, program, sf, !!args.skipHoisted) : []

          return reply({ members })
        })

        session.addProtocolHandler('_edge:definition', (request) => {
          const args = request.arguments as EdgeTsPositionArgs
          const synced = syncRequest(args)

          if ('needText' in synced) {
            return reply(synced)
          }

          const found = synced.shadow.ls.getDefinitionAndBoundSpan(synced.file, args.offset)

          if (!found?.definitions?.length) {
            return reply(null)
          }

          const program = synced.shadow.ls.getProgram()

          const result: EdgeTsDefinitionResult = {
            textSpan: found.textSpan,
            definitions: found.definitions.map((d) => {
              const range = spanToRange(program, d.fileName, d.textSpan.start, d.textSpan.length)

              const contextRange = d.contextSpan
                ? spanToRange(program, d.fileName, d.contextSpan.start, d.contextSpan.length)
                : undefined

              return {
                fileName: path.resolve(d.fileName),
                start: d.textSpan.start,
                length: d.textSpan.length,
                ...(range && { range }),
                ...(d.contextSpan && { contextStart: d.contextSpan.start, contextLength: d.contextSpan.length }),
                ...(contextRange && { contextRange }),
              }
            }),
          }

          return reply(result)
        })

        session.addProtocolHandler('_edge:references', (request) => {
          const args = request.arguments as EdgeTsPositionArgs
          const synced = syncRequest(args)

          if ('needText' in synced) {
            return reply(synced)
          }

          const refs = synced.shadow.ls.findReferences(synced.file, args.offset) ?? []
          const program = synced.shadow.ls.getProgram()
          const locations: EdgeTsReferenceLocation[] = []

          for (const group of refs) {
            for (const ref of group.references) {
              const normRef = normalize(ref.fileName)

              if (synced.shadow.dtsSnapshots.has(normRef)) {
                continue
              }

              const range = spanToRange(program, ref.fileName, ref.textSpan.start, ref.textSpan.length)

              locations.push({
                fileName: path.resolve(ref.fileName),
                start: ref.textSpan.start,
                length: ref.textSpan.length,
                ...(range && { range }),
                isWriteAccess: ref.isWriteAccess,
              })
            }
          }

          return reply({ locations })
        })

        session.addProtocolHandler('_edge:rename', (request) => {
          const args = request.arguments as EdgeTsRenameArgs
          const synced = syncRequest(args)

          if ('needText' in synced) {
            return reply(synced)
          }

          const renameInfo = synced.shadow.ls.getRenameInfo(synced.file, args.offset, {
            allowRenameOfImportPath: false,
          })

          if (!renameInfo.canRename) {
            const denied: EdgeTsRenameResult = {
              canRename: false,
              localizedErrorMessage: renameInfo.localizedErrorMessage,
            }

            return reply(denied)
          }

          if (args.prepareOnly) {
            const prepared: EdgeTsRenameResult = {
              canRename: true,
              triggerSpan: renameInfo.triggerSpan,
              displayName: renameInfo.displayName,
            }

            return reply(prepared)
          }

          const locs = synced.shadow.ls.findRenameLocations(synced.file, args.offset, false, false, {}) ?? []
          const program = synced.shadow.ls.getProgram()
          const locations: EdgeTsReferenceLocation[] = []

          for (const loc of locs) {
            const normLoc = normalize(loc.fileName)

            if (synced.shadow.dtsSnapshots.has(normLoc)) {
              continue
            }

            const range = spanToRange(program, loc.fileName, loc.textSpan.start, loc.textSpan.length)

            locations.push({
              fileName: path.resolve(loc.fileName),
              start: loc.textSpan.start,
              length: loc.textSpan.length,
              ...(range && { range }),
            })
          }

          const result: EdgeTsRenameResult = {
            canRename: true,
            triggerSpan: renameInfo.triggerSpan,
            displayName: renameInfo.displayName,
            locations,
          }

          return reply(result)
        })

        session.addProtocolHandler('_edge:signatureHelp', (request) => {
          const args = request.arguments as EdgeTsPositionArgs
          const synced = syncRequest(args)

          if ('needText' in synced) {
            return reply(synced)
          }

          const help = synced.shadow.ls.getSignatureHelpItems(synced.file, args.offset, {})

          if (!help) {
            return reply(null)
          }

          const result: EdgeTsSignatureHelpResult = {
            selectedItemIndex: help.selectedItemIndex,
            argumentIndex: help.argumentIndex,
            argumentCount: help.argumentCount,
            items: help.items.map((item) => ({
              prefixDisplayParts: item.prefixDisplayParts,
              suffixDisplayParts: item.suffixDisplayParts,
              separatorDisplayParts: item.separatorDisplayParts,
              documentation: item.documentation,
              tags: item.tags,
              parameters: item.parameters.map((p) => ({
                name: p.name,
                displayParts: p.displayParts,
                documentation: p.documentation,
                isOptional: p.isOptional,
              })),
            })),
          }

          return reply(result)
        })

        session.addProtocolHandler('_edge:documentHighlight', (request) => {
          const args = request.arguments as EdgeTsPositionArgs
          const synced = syncRequest(args)

          if ('needText' in synced) {
            return reply(synced)
          }

          const groups = synced.shadow.ls.getDocumentHighlights(synced.file, args.offset, [synced.file]) ?? []
          const spans: EdgeTsHighlightSpan[] = []

          for (const g of groups) {
            if (normalize(g.fileName) !== synced.file) {
              continue
            }

            for (const s of g.highlightSpans) {
              spans.push({
                start: s.textSpan.start,
                length: s.textSpan.length,
                isWrite: s.kind === ts.HighlightSpanKind.writtenReference,
              })
            }
          }

          return reply({ spans })
        })

        session.addProtocolHandler('_edge:close', (request) => {
          const args = request.arguments as EdgeTsCloseArgs
          const file = normalize(args.file)

          const disposeIfEmpty = (rootKey: string, shadow: ShadowProject) => {
            if (shadow.virtualFiles.delete(file)) {
              shadow.localVersion += 1
            }

            // Release Shadow LS & DocumentRegistry refcounts when the last template in a project closes (M2)
            if (shadow.virtualFiles.size === 0) {
              shadow.ls.dispose()
              shadows.delete(rootKey)
            }
          }

          if (args.projectRoot) {
            const rootKey = normalize(args.projectRoot)
            const shadow = shadows.get(rootKey)

            if (shadow) {
              disposeIfEmpty(rootKey, shadow)
            }
          } else {
            for (const [rootKey, shadow] of [...shadows.entries()]) {
              disposeIfEmpty(rootKey, shadow)
            }
          }

          return reply({ ok: true })
        })
      }

      // Return info.languageService untouched: zero mutation or pollution of the user's ConfiguredProject!
      return info.languageService
    },
  }
}
