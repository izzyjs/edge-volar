import type { LexerTagDefinitionContract } from 'edge-lexer/types'

/** Extra Edge tags a library registers with `edge.registerTag`, keyed by tag name. */
export type TagDefinitions = Record<string, LexerTagDefinitionContract>

/** The type of a template's state. `strict` makes a name outside it an error. */
export interface StateType {
  type: string
  strict: boolean
}

/** A file a plug-in writes under the server's output folder (or at an absolute path). */
export interface EmittedFile {
  path: string
  content: string
}

/** What a plug-in teaches the server about a project. Every field is optional. */
export interface PluginContribution {
  /** Extra lexer tags (`edge.registerTag`). */
  tags?: TagDefinitions
  /** Names declared ambiently by the plug-in's .d.ts. */
  globals?: string[]
  /** Type of the template state for a file, relative to the project root. */
  stateFor?: (relPath: string) => StateType | undefined
  /** .d.ts files written under `outDir`. */
  emit?: () => EmittedFile[]
  /** Project files whose change should re-run `emit`. */
  watch?: string[]
  /** Template folders, relative to the project root. */
  views?: string[]
  /** Where the views codegen writes views.d.ts (default `outDir`). */
  viewTypesDir?: string
}

export interface PluginContext {
  /** The project folder (the one with tsconfig.json). */
  root: string
  log: (message: string) => void
  /** Absolute folder of the generated .d.ts (node_modules/.edge-lsp), for relative imports in `emit`. */
  outDir: string
}

/** The default export of the module an `edgeLsp` package.json field points to. */
export interface EdgePlugin {
  name: string
  api: 2
  activate(context: PluginContext): PluginContribution | undefined | Promise<PluginContribution | undefined>
}

/** A plug-in once activated, as the server keeps it. */
export type LoadedPlugin = PluginContribution & { name: string }

/** Per-file context the compiler receives, merged from every plug-in. */
export interface CompileContext {
  tags?: TagDefinitions
  /** Component tags found on disk: tag name ('ui.button') -> view ('components/ui/button'). */
  componentTags?: Record<string, string>
  stateType?: string
  strictState?: boolean
  globals?: string[]
  /** The file is a component (under a components/ folder): `$props` is typed from its Props. */
  component?: boolean
}
