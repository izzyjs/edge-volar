// TypeScript Server Plugin for Edge Volar Hybrid Mode.
// Runs inside VS Code's own tsserver so .edge templates share the editor's already-warm ts.Program instead of
// spawning a second TypeScript instance. Communicates with edge-volar-lsp through custom `_edge:*` protocol commands.
import fs from 'node:fs'
import path from 'node:path'
import type ts from 'typescript'

type TS = typeof ts

export interface EdgeTsBaseArgs {
  /** Virtual TS file name for the template (`<edgePath>.__edge__.ts`). */
  file: string
  /** Compiled virtual TypeScript for the template. */
  text: string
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
}

export interface EdgeTsStateMembersArgs extends EdgeTsBaseArgs {
  want: 'all' | 'methods' | 'properties'
  skipHoisted?: boolean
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

export interface EdgeTsStateMember {
  name: string
  isMethod: boolean
  detail: string
}

export interface EdgeTsCompletionResult {
  entries: {
    name: string
    kind: string
    sortText: string
    insertText?: string
    isSnippet?: boolean
    hasAction?: boolean
    source?: string
    replacementSpan?: { start: number; length: number }
  }[]
  /** State members when cursor is in a template expression or component-arg directive value. */
  stateSlot?: {
    want: 'all' | 'methods' | 'properties'
    directivePrefix?: string
    directiveKey?: string
    quoted?: string
    editSpan?: { start: number; length: number }
    isDirectiveKey?: boolean
    keySpan?: { start: number; length: number }
    keyText?: string
  }
  stateMembers?: EdgeTsStateMember[]
}

export interface EdgeTsDefinitionResult {
  textSpan: { start: number; length: number }
  definitions: {
    fileName: string
    start: number
    length: number
    contextStart?: number
    contextLength?: number
  }[]
}

export interface EdgeTsCloseArgs {
  file: string
}

interface ProjectExtraState {
  extraDts: string[]
  dtsVersion: number
}

const normalize = (p: string) => p.replaceAll('\\', '/')

const shortType = (t: string) => t.replace(/import\("[^"]*"(?:, \{[^)]*\})?\)\./g, '')

function nodeAt(ts: TS, sf: ts.SourceFile, pos: number) {
  let found: ts.Node = sf

  const visit = (n: ts.Node) => {
    if (n.getFullStart() <= pos && pos <= n.end) {
      found = n
      ts.forEachChild(n, visit)
    }
  }

  ts.forEachChild(sf, visit)

  return found
}

function renderFunction(ts: TS, sf: ts.SourceFile) {
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name?.text === '__render') {
      return s
    }
  }

  return undefined
}

function hoistedNames(ts: TS, fn: ts.FunctionDeclaration) {
  const names = new Set<string>()

  for (const s of fn.body?.statements ?? []) {
    if (!ts.isVariableStatement(s)) {
      continue
    }

    for (const d of s.declarationList.declarations) {
      if (ts.isObjectBindingPattern(d.name)) {
        for (const e of d.name.elements) {
          if (ts.isIdentifier(e.name)) {
            names.add(e.name.text)
          }
        }
      }
    }
  }

  return names
}

/** Extracts visible template state members from `__render(__state)` using the warm TypeScript checker. */
export function extractStateMembers(
  ts: TS,
  program: ts.Program,
  sf: ts.SourceFile,
  skipHoisted: boolean,
): EdgeTsStateMember[] {
  const fn = renderFunction(ts, sf)
  const param = fn?.parameters[0]

  if (!fn?.body || !param) {
    return []
  }

  const checker = program.getTypeChecker()
  const state = checker.getTypeAtLocation(param)
  const skip = skipHoisted ? hoistedNames(ts, fn) : new Set<string>()
  const out: EdgeTsStateMember[] = []

  for (const sym of checker.getPropertiesOfType(state)) {
    const name = sym.getName()
    const decl = sym.valueDeclaration ?? sym.declarations?.[0]

    const isPrivateName = name.startsWith('_') || name.startsWith('#')

    if (!decl || skip.has(name) || isPrivateName) {
      continue
    }

    const flags = ts.getCombinedModifierFlags(decl)

    if (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) {
      continue
    }

    if (decl.getSourceFile().fileName.includes('/node_modules/')) {
      continue
    }

    const type = checker.getTypeOfSymbolAtLocation(sym, param)

    const isMethod =
      ts.isMethodDeclaration(decl) ||
      ts.isMethodSignature(decl) ||
      (type.getCallSignatures().length > 0 && !ts.isPropertyDeclaration(decl))

    out.push({ name, isMethod, detail: shortType(checker.typeToString(type, param)) })
  }

  return out
}

function inspectCompletionSlot(ts: TS, sf: ts.SourceFile, offset: number): EdgeTsCompletionResult['stateSlot'] {
  const fn = renderFunction(ts, sf)

  if (!fn?.body || offset < fn.body.getStart(sf) || offset > fn.body.end) {
    return undefined
  }

  let node = nodeAt(ts, sf, offset)

  // `'wire:model': |}`: missing value is zero-width before spaces, cursor lands on the object
  if (ts.isObjectLiteralExpression(node)) {
    const empty = node.properties.find((p) => {
      const valueMissing = ts.isPropertyAssignment(p) && p.initializer.getFullWidth() === 0

      return valueMissing && p.end <= offset && !sf.text.slice(p.end, offset).trim()
    })

    if (empty && ts.isPropertyAssignment(empty)) {
      node = empty.initializer
    }
  }

  // `'wire:|'` as a component argument object key
  const isKey = ts.isPropertyAssignment(node.parent) && node.parent.name === node

  if (ts.isStringLiteral(node) && isKey) {
    return {
      want: 'all',
      isDirectiveKey: true,
      keySpan: { start: node.getStart(sf) + 1, length: offset - (node.getStart(sf) + 1) },
      keyText: node.text,
    }
  }

  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const p = node.parent

    if (!p || !ts.isPropertyAssignment(p) || p.initializer !== node) {
      return undefined
    }

    const key = ts.isStringLiteral(p.name) || ts.isIdentifier(p.name) ? p.name.text : ''

    return key ? { want: 'all', directiveKey: key } : undefined
  }

  if (ts.isIdentifier(node)) {
    const p = node.parent

    if (ts.isPropertyAssignment(p) && p.initializer === node) {
      const key = ts.isStringLiteral(p.name) || ts.isIdentifier(p.name) ? p.name.text : ''

      if (key) {
        const start = node.text ? node.getStart(sf) : offset

        return {
          want: 'all',
          directiveKey: key,
          quoted: p.name.getText(sf)[0],
          editSpan: { start, length: offset - start },
        }
      }
    }

    if (ts.isPropertyAccessExpression(p) && p.name === node) {
      return undefined
    }

    const isName =
      (ts.isPropertyAssignment(p) || ts.isBindingElement(p) || ts.isVariableDeclaration(p) || ts.isParameter(p)) &&
      p.name === node

    if (isName || ts.isArrayBindingPattern(p) || ts.isObjectBindingPattern(p)) {
      return undefined
    }

    return { want: 'all' }
  }

  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === '__e') {
    return { want: 'all' }
  }

  return undefined
}

const projectStates = new WeakMap<ts.server.Project, ProjectExtraState>()
const registeredSessions = new WeakSet<ts.server.Session>()

function syncExtraDts(
  ts: TS,
  projectService: ts.server.ProjectService,
  project: ts.server.Project,
  { extraDts, dtsVersion }: Pick<EdgeTsBaseArgs, 'extraDts' | 'dtsVersion'>,
) {
  let state = projectStates.get(project)

  if (!state) {
    state = { extraDts: [], dtsVersion: 0 }
    projectStates.set(project, state)
  }

  const normalized = extraDts.map(normalize)
  const listChanged = normalized.length !== state.extraDts.length || normalized.some((f, i) => f !== state.extraDts[i])

  if (!listChanged && dtsVersion === state.dtsVersion) {
    return
  }

  state.extraDts = normalized
  state.dtsVersion = dtsVersion

  for (const file of normalized) {
    if (!fs.existsSync(file)) {
      continue
    }

    const normPath = ts.server.toNormalizedPath(file)
    const info = projectService.getOrCreateScriptInfoForNormalizedPath(normPath, false)

    if (!info) {
      continue
    }

    info.reloadFromFile()

    if (!project.isRoot(info)) {
      project.addRoot(info)
    }
  }

  project.updateGraph()
}

function findConfiguredProject(ts: TS, projectService: ts.server.ProjectService, root: string) {
  const normConfig = ts.server.toNormalizedPath(normalize(path.join(root, 'tsconfig.json')))
  const exact = projectService.configuredProjects.get(normConfig)

  if (exact) {
    return exact
  }

  // Case-insensitive match on macOS/Windows or nested project root
  const lowerConfig = normConfig.toLowerCase()

  for (const [key, proj] of projectService.configuredProjects) {
    if (key.toLowerCase() === lowerConfig) {
      return proj
    }
  }

  return undefined
}

function syncVirtualFile(ts: TS, projectService: ts.server.ProjectService, args: EdgeTsBaseArgs) {
  const file = normalize(args.file)
  const root = normalize(args.projectRoot)
  const normFile = ts.server.toNormalizedPath(file)

  let project: ts.server.Project | undefined = findConfiguredProject(ts, projectService, root)

  // If no .ts file in this project has been opened yet, open a tiny external/configured project via any existing
  // root file or openClientFile so tsserver creates the ConfiguredProject for tsconfig.json.
  if (!project) {
    projectService.openClientFile(file, args.text, ts.ScriptKind.TS, root)
    project = findConfiguredProject(ts, projectService, root) ?? projectService.getDefaultProjectForFile(normFile, true)
  }

  if (!project) {
    return undefined
  }

  let info = projectService.getScriptInfo(file)

  if (!info || !info.isScriptOpen()) {
    info = projectService.getOrCreateScriptInfoForNormalizedPath(normFile, true, args.text, ts.ScriptKind.TS)
  } else {
    const snap = info.getSnapshot()
    const current = snap.getText(0, snap.getLength())

    if (current !== args.text) {
      info.editContent(0, snap.getLength(), args.text)
    }
  }

  if (!info) {
    return undefined
  }

  if (!project.isRoot(info)) {
    project.addRoot(info)
  }

  syncExtraDts(ts, projectService, project, args)
  project.updateGraph()

  return { file, project, ls: project.getLanguageService() }
}

/** Creates the TypeScript Server Plugin module (`export = init`). */
export function createEdgeTsPlugin(modules: { typescript: TS }): ts.server.PluginModule {
  const ts = modules.typescript

  return {
    create(info) {
      const session = info.session
      const projectService = info.project.projectService

      if (session && typeof session.addProtocolHandler === 'function' && !registeredSessions.has(session)) {
        registeredSessions.add(session)

        const reply = (response: unknown): ts.server.HandlerResponse => ({
          response: response as {},
          responseRequired: true,
        })

        session.addProtocolHandler('_edge:ping', () => reply({ ok: true, tsVersion: ts.version }))

        session.addProtocolHandler('_edge:diagnostics', (request) => {
          const args = request.arguments as EdgeTsBaseArgs
          const synced = syncVirtualFile(ts, projectService, args)

          if (!synced) {
            return reply({ items: [] })
          }

          const raw = [
            ...synced.ls.getSyntacticDiagnostics(synced.file),
            ...synced.ls.getSemanticDiagnostics(synced.file),
            ...synced.ls.getSuggestionDiagnostics(synced.file),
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
          const synced = syncVirtualFile(ts, projectService, args)

          if (!synced) {
            return reply(null)
          }

          const quick = synced.ls.getQuickInfoAtPosition(synced.file, args.offset)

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
          const synced = syncVirtualFile(ts, projectService, args)

          if (!synced) {
            return reply({ entries: [] })
          }

          const completions = synced.ls.getCompletionsAtPosition(synced.file, args.offset, {
            triggerCharacter: args.triggerCharacter as ts.CompletionsTriggerCharacter | undefined,
            includeCompletionsForModuleExports: false,
            includeCompletionsWithInsertText: true,
          })

          const entries = (completions?.entries ?? []).map((e) => ({
            name: e.name,
            kind: e.kind,
            sortText: e.sortText,
            ...(e.insertText !== undefined && { insertText: e.insertText }),
            ...(e.isSnippet && { isSnippet: true }),
            ...(e.hasAction && { hasAction: true }),
            ...(e.source && { source: e.source }),
            ...(e.replacementSpan && { replacementSpan: e.replacementSpan }),
          }))

          const program = synced.ls.getProgram()
          const sf = program?.getSourceFile(synced.file)
          const stateSlot = sf ? inspectCompletionSlot(ts, sf, args.offset) : undefined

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

        session.addProtocolHandler('_edge:stateMembers', (request) => {
          const args = request.arguments as EdgeTsStateMembersArgs
          const synced = syncVirtualFile(ts, projectService, args)

          if (!synced) {
            return reply({ members: [] })
          }

          const program = synced.ls.getProgram()
          const sf = program?.getSourceFile(synced.file)
          const members = program && sf ? extractStateMembers(ts, program, sf, !!args.skipHoisted) : []

          return reply({ members })
        })

        session.addProtocolHandler('_edge:definition', (request) => {
          const args = request.arguments as EdgeTsPositionArgs
          const synced = syncVirtualFile(ts, projectService, args)

          if (!synced) {
            return reply(null)
          }

          const found = synced.ls.getDefinitionAndBoundSpan(synced.file, args.offset)

          if (!found?.definitions?.length) {
            return reply(null)
          }

          const result: EdgeTsDefinitionResult = {
            textSpan: found.textSpan,
            definitions: found.definitions.map((d) => ({
              fileName: path.resolve(d.fileName),
              start: d.textSpan.start,
              length: d.textSpan.length,
              ...(d.contextSpan && { contextStart: d.contextSpan.start, contextLength: d.contextSpan.length }),
            })),
          }

          return reply(result)
        })

        session.addProtocolHandler('_edge:close', (request) => {
          const args = request.arguments as EdgeTsCloseArgs
          const file = normalize(args.file)
          const info = projectService.getScriptInfo(file)

          if (info) {
            for (const project of projectService.configuredProjects.values()) {
              if (project.isRoot(info)) {
                project.removeFile(info, false, true)
              }
            }

            if (info.isScriptOpen()) {
              projectService.closeClientFile(file)
            }
          }

          return reply({ ok: true })
        })
      }

      return info.languageService
    },
  }
}
