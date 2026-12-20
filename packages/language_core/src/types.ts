import type { LexerTagDefinitionContract } from 'edge-lexer/types'

/** A clickable documentation link shown in hover and completion cards. */
export interface DocReference {
  name: string
  url: string
}

/** Documentation for a component view (`components/ui/button`): shown on hover and completion for `@tag` and `<x-...>`. */
export interface ComponentDoc {
  title?: string
  description: string
  /** Optional library label shown next to the title, e.g. `@izzyjs/ui`. */
  source?: string
  /** Documented slots of the component (`main`, `actions`, ...). */
  slots?: { name: string; description: string }[]
  references?: DocReference[]
}

/** Custom HTML tags and global attributes (VS Code HTMLDataV1 subset) contributed to the HTML language service. */
export interface HtmlCustomData {
  tags?: {
    name: string
    description?: string
    attributes?: {
      name: string
      description?: string
      values?: { name: string; description?: string }[]
      references?: DocReference[]
    }[]
    references?: DocReference[]
    void?: boolean
  }[]
  globalAttributes?: {
    name: string
    description?: string
    values?: { name: string; description?: string }[]
    references?: DocReference[]
  }[]
}

/** An Edge tag a library registers with `edge.registerTag`. */
export interface TagDefinition extends LexerTagDefinitionContract {
  /**
   * A function the plug-in declares in what it emits, called with the tag's arguments instead of an untyped
   * `__tag(name, ...)`, so they are type-checked: `@livewire('counter', { count: 1 })` -> `__livewire('counter', ...)`.
   */
  call?: string
  /** Short documentation shown on hover and `@` completion. */
  description?: string
  /** Documentation links shown at the bottom of the hover card. */
  references?: DocReference[]
}

/** Extra Edge tags, keyed by tag name. */
export type TagDefinitions = Record<string, TagDefinition>

/**
 * HTML-like elements a library turns into Edge tags before edge.js reads a template, as @izzyjs/edge-tags does:
 * `<x-button :tone="variant" />` -> `@!component('button', { tone: variant })`.
 */
export interface ElementSyntax {
  /** Element prefix: `x-` for `<x-button>`, `livewire:` for `<livewire:counter>`. */
  prefix: string
  /** The Edge tag an element becomes: `component`, `livewire`... */
  tag: string
  /** `view`: the name is a component view (dots become folders, resolved like edge.js); `name`: passed as written. */
  name: 'view' | 'name'
  /** Accept disk-qualified elements too: `<x-ui::button>` and `<ui::button>`. */
  disks?: boolean
  /** Slot element: `x-slot` for `<x-slot:footer>` and `<x-slot name="footer">`. */
  slot?: string
  /** Attribute prefixes kept as written (`wire:`, `x-`, `@`...); other `a:b` attributes become `aB`. */
  verbatim?: string[]
}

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
  /** Documentation links shown on hover for this directive set's HTML attributes. */
  references?: DocReference[]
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
  /** HTML-like elements turned into Edge tags (api 3). */
  elements?: ElementSyntax[]
  /** Component documentation keyed by view name (`components/ui/button` or `ui/button`) or tag name. */
  componentDocs?: Record<string, ComponentDoc>
  /** Extra HTML tags and global attributes for hover and completion in the HTML view. */
  htmlData?: HtmlCustomData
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
  elements?: ElementSyntax[]
  /** Views that exist, as view.render() names them (resolves `<x-button>` to `components/button`). */
  viewNames?: ReadonlySet<string>
  /** The file is a component (under a components/ folder): `$props` is typed from its Props. */
  component?: boolean
  /** Component documentation merged from plug-ins. */
  componentDocs?: Record<string, ComponentDoc>
}

/** A syntax error edge-lexer reported on a template, mapped to offsets in the original source. */
export interface EdgeDiagnostic {
  code: string
  message: string
  start: number
  end: number
}
