# Writing a plug-in for Edge Volar

The language server only knows Edge: the template syntax, HTML, edge.js globals, `@ts` Props and `@component`.
Everything a framework or library adds to templates (globals, per-template state, component props) comes from
plug-ins. A plug-in teaches the server about **types**; editor features (completion, hover, go-to, errors) then
come from TypeScript.

## How the server finds a plug-in

When it opens a project (a folder with `tsconfig.json`), the server reads its `package.json` and looks at every
dependency and devDependency. A dependency whose own `package.json` has an `edgeLsp` field is a plug-in:

```json
{
  "name": "adonisjs-livewire",
  "edgeLsp": "./build/edge_lsp.js"
}
```

The field points to an ES module whose default export is the plug-in. Type it with the contract from
`edge-volar/types`:

````ts
import type { EdgePlugin } from 'edge-volar/types'

const plugin: EdgePlugin = {
  name: 'my-library',
  api: 3,
  activate({ root }) {
    return { globals: ['myHelper'], emit: () => [{ path: 'my_library.d.ts', content: 'declare const myHelper: () => string' }] }
  },
}

export default plugin
``` Nothing is configured in the editor and
nothing is installed globally: adding the library to the project is enough.

For a plug-in that is not published yet, a project can keep it in `edge-lsp/<name>/` (a folder with a
`package.json` that has the `edgeLsp` field). The server loads those too, without a dependency entry.

## The contract (api 3)

```js
export default {
  name: 'livewire',
  api: 3,
  activate({ root, log, outDir }) {
    // return undefined when the project does not use the library
    return {
      globals: ['auth'],                       // names your emitted .d.ts declares
      emit: () => [{ path: 'livewire.d.ts', content: 'declare const auth: ...' }],
      stateFor: (relPath) => ({ type: 'LivewireState["counter"]', strict: true }),
      tags: { livewire: { block: false, seekable: true } },
      watch: ['.adonisjs/livewire/components.json'],
      views: ['resources/views'],
      viewTypesDir: '.adonisjs/server',
    }
  },
}
````

| Field                             | What it does                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activate({ root, log, outDir })` | Called once per project. `root` is the project folder, `outDir` the absolute folder the server writes `.d.ts` into (`node_modules/.edge-lsp`), for relative imports in what you emit. |
| `globals`                         | Names declared by your `.d.ts`, so the template compiler treats them as globals rather than state.                                                                                    |
| `emit()`                          | Files written into `outDir`. Every `.d.ts` there joins the project's TypeScript program, so the user's `tsconfig.json` needs no change.                                               |
| `stateFor(relPath)`               | The type of a template's state (`relPath` is relative to `root`). `strict: true` makes an unknown name an error.                                                                      |
| `tags`                            | Extra Edge tags your library registers with `edge.registerTag`, so the lexer parses them.                                                                                             |
| `watch`                           | Project files whose change re-runs `emit`.                                                                                                                                            |
| `views`                           | Template folders, relative to `root`. Without any, the server uses `views` from `edge-lsp.json`, else the first of `views/`, `resources/views/`.                                      |
| `viewTypesDir`                    | Where the views codegen writes `views.d.ts` (default `outDir`). The AdonisJS plug-in puts it next to AdonisJS's own codegen, so `tsc` reads the same file.                            |
| `directives` (api 3)              | Attributes whose value names a member of the template state, like Livewire's `wire:click`. See below.                                                                                 |
| `elements` (api 3)                | HTML-like elements your library turns into Edge tags (`<x-button />`). See below.                                                                                                     |
| `componentDocs`                   | Component documentation (`title`, `description`, `slots`, `references`) keyed by view path, shown on hover and completion for `@tag` and `<x-...>`.                                   |
| `htmlData`                        | Extra HTML tags and global attributes (VS Code `HTMLDataV1` subset) contributed to the HTML hover/completion service.                                                                 |

`api` is `3`, or `2` for a plug-in without `directives`, `elements` or `tags[].call`; a plug-in with another version is skipped with a log line. A plug-in that throws is skipped too,
the server keeps running.

### Directives

A library whose attributes name state members declares them once, and the server checks and completes them in
HTML attributes (`<button wire:click="save">`) and in component arguments (`'wire:click': 'save'`):

```ts
directives: [
  {
    prefix: 'wire:',
    label: 'Livewire',
    directives: [
      ['wire:click', 'Call a component method on click'],
      ['wire:model', 'Two-way binding to a property'],
    ],
    // what the value names, from the directive without its prefix; undefined when it is not a member
    target: (directive) => (directive.startsWith('model') ? 'properties' : 'methods'),
    extraMethods: [['$refresh', 'Re-render the component']],
    isHiddenMethod: (name) => name === 'mount',
  },
],
```

When the template's state is strict (`stateFor` returned `strict: true`), a name that is not on the state is an
error on the name itself, and a directive that calls a method only accepts methods. Completion lists the
directive names after the prefix, and the matching members (plus `extraMethods`) inside the value.

### Elements

A library that rewrites HTML-like elements into Edge tags before edge.js reads a template (like
`@izzyjs/edge-tags`) declares that syntax, and the server applies the same transform while keeping every
attribute mapped to the template: a wrong prop is reported on its attribute, `:tone="variant"` gets hover and
completion, and go-to on the element opens the component.

```ts
elements: [
  {
    prefix: 'x-', // <x-button>, <x-menu.item>
    tag: 'component', // becomes @component(...) / @!component(...)
    name: 'view', // the name is a component view: dots become folders, resolved like edge.js
    disks: true, // <x-ui::button> and <ui::button>
    slot: 'x-slot', // <x-slot:footer> and <x-slot name="footer">
    verbatim: ['wire:', 'x-', '@', 'v-', 'data-'], // kept as written; other `a:b` attributes become `aB`
  },
],
```

`:prop="expr"` passes `expr` as an expression, `prop="text {{ value }}"` becomes a template literal, a bare
attribute is `true`.

### Typed tags

An Edge tag your library registers can name a function the plug-in declares in what it emits, so the tag's
arguments are type-checked instead of passed to an untyped stub:

```ts
tags: { livewire: { block: true, seekable: true, call: '__livewire' } },
emit: () => [{ path: 'livewire.d.ts', content: 'declare function __livewire<K extends keyof LivewireState>(name: K, props?: Partial<LivewireState[K]>): void' }],
```

When a type has to be copied rather than pointed at (data a method builds, like Livewire's `render()` data), put a
`// @source <file>:<line>:<column>` comment (1-based, the file relative to the emitted one) on the line right above
the declaration: go-to-definition then lands there instead of on the copy.

```ts
interface LivewireState {
  'transactions.index': {
    // @source ../../app/livewire/transactions/index.ts:31:7
    transactions: { id: number; company: string }[]
  }
}
```

Prefer emitting types that point at the user's own code (`InstanceType<typeof import('../../app/livewire/counter.js').default>`)
over copying type information: go-to-definition then lands in the real file.

## Trust

A plug-in is code from `node_modules`, so it only runs in a trusted workspace. In VS Code's Restricted Mode no
plug-in is loaded and the server writes nothing to disk; syntax, HTML and the template's own TypeScript still work.

`edge-lsp.json` at the project root is data, not code, and applies in Restricted Mode as well:

```json
{
  "views": ["src/views"],
  "globals": ["route"],
  "stateTypes": [{ "match": "pages/home.edge", "type": "HomeState", "strict": true }]
}
```

## Examples

- [`packages/adonis/src/edge_lsp.ts`](../packages/adonis/src/edge_lsp.ts): AdonisJS globals, `resources/views`,
  codegen next to `.adonisjs/server`.
- [`packages/language_server/tests/fixtures/workspace/edge-lsp/fixture-plugin`](../packages/language_server/tests/fixtures/workspace/edge-lsp/fixture-plugin):
  a project-local plug-in that types a template's state from a class.
