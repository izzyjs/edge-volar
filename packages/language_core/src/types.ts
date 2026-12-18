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

/** What the value of a directive names on the template state. */
export type DirectiveTarget = 'methods' | 'properties'

/**
 * Attributes a library adds whose value names a member of the template state, like Livewire's
 * `wire:click="increment"`, as HTML attributes and as component-argument keys (`'wire:click': 'increment'`).
 * When the state is strict, the server checks the name (a method where the directive calls one) and completes it.
 */
export interface DirectiveSet {
  /** Attribute prefix, e.g. `wire:`. */
  prefix: string
  /** Completion detail of the items below, e.g. `Livewire`. */
  label: string
  /** Directive names with the prefix, and what each does: the completion list. */
  directives: [name: string, doc: string][]
  /** What the value of `<prefix><directive>` names (directive without the prefix), or undefined if not a member. */
  target(directive: string): DirectiveTarget | undefined
  /** Values accepted wherever a method is named, besides the state's own methods (`$refresh`...). */
  extraMethods?: [name: string, doc: string][]
  /** State methods a directive never calls (lifecycle hooks): left out of method completion. */
  isHiddenMethod?(name: string): boolean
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
  /** Attribute directives whose value names a state member (api 3). */
  directives?: DirectiveSet[]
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
  /** Contract version: 2, or 3 for `directives`. */
  api: 2 | 3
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
  directives?: DirectiveSet[]
  /** The file is a component (under a components/ folder): `$props` is typed from its Props. */
  component?: boolean
}
