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
  api: 2,
  activate({ root }) {
    return { globals: ['myHelper'], emit: () => [{ path: 'my_library.d.ts', content: 'declare const myHelper: () => string' }] }
  },
}

export default plugin
``` Nothing is configured in the editor and
nothing is installed globally: adding the library to the project is enough.

For a plug-in that is not published yet, a project can keep it in `edge-lsp/<name>/` (a folder with a
`package.json` that has the `edgeLsp` field). The server loads those too, without a dependency entry.

## The contract (api 2)

```js
export default {
  name: 'livewire',
  api: 2,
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

`api` must be `2`; a plug-in with another version is skipped with a log line. A plug-in that throws is skipped too,
the server keeps running.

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
