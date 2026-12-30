# edge-volar-lsp

## 0.6.5

### Patch Changes

- Updated dependencies []:
  - edge-volar@0.6.5

## 0.6.4

### Patch Changes

- [#39](https://github.com/izzyjs/edge-volar/pull/39) [`26a9430`](https://github.com/izzyjs/edge-volar/commit/26a943099c20961bcc1b7912117191bda9c5af2a) Thanks [@lncitador](https://github.com/lncitador)! - Untrusted workspaces (`trusted: false`) no longer load the project's TypeScript nor write into the project; the runtime typings are served from memory.

- Updated dependencies []:
  - edge-volar@0.6.4

## 0.6.3

### Patch Changes

- [#35](https://github.com/izzyjs/edge-volar/pull/35) [`0b0271c`](https://github.com/izzyjs/edge-volar/commit/0b0271c234bc62c837f7b7f03f50c6907ba9f9a8) Thanks [@johnsoncodehk](https://github.com/johnsoncodehk)! - Keep Volar.js at 2.4, as 2.5 changes the API of language plugins.

- Updated dependencies [[`0b0271c`](https://github.com/izzyjs/edge-volar/commit/0b0271c234bc62c837f7b7f03f50c6907ba9f9a8)]:
  - edge-volar@0.6.3

## 0.6.0

### Patch Changes

- Updated dependencies [[`db10b32`](https://github.com/izzyjs/edge-volar/commit/db10b322d47cfa54dd8b57f7980d55903bc61736)]:
  - edge-volar@0.6.0

## 0.5.1

### Patch Changes

- Updated dependencies []:
  - edge-volar@0.5.1

## 0.5.0

### Minor Changes

- [#21](https://github.com/izzyjs/edge-volar/pull/21) [`e7ead37`](https://github.com/izzyjs/edge-volar/commit/e7ead374570dbaa151123c62ff834a97b7417ae7) Thanks [@lncitador](https://github.com/lncitador)! - Add rich hover documentation, HTML custom data providers, and performance optimizations:

  - Add optional `componentDocs`, `htmlData`, `TagDefinition.description`/`references`, and `DirectiveSet.references` fields to the plug-in contract (`edge-volar`)
  - Add hover documentation for built-in Edge tags, plug-in tags, component tags (`@ui.*`), component elements (`<x-ui.*>`), and HTML directives (`wire:*`) via `volar-service-html` custom data
  - Scope HTML custom data per project in multi-root workspaces, deduplicate HTML directive completions, and skip hover inside Edge comments and HTML attribute strings
  - Exclude unopened `.edge` templates from the TypeScript program and cache `extraDts`, `tagCache`, and HTML custom data lookups to speed up warm edits and startup

- [#23](https://github.com/izzyjs/edge-volar/pull/23) [`db94b38`](https://github.com/izzyjs/edge-volar/commit/db94b3825437c00c05bdee4a82df968d2a9bacd1) Thanks [@lncitador](https://github.com/lncitador)! - Add Hybrid Mode (delegating TypeScript queries to VS Code's built-in `tsserver`) and optimize AdonisJS page scanning:

  - Bundle `edge-volar-ts-plugin` as a TypeScript Server Plugin running an isolated Shadow `ts.LanguageService` per project with slim root files (`.d.ts`, `types/`, and ambient declarations only, pulling in component classes on demand) that shares `tsserver`'s `DocumentRegistry` and live unsaved `.ts` buffers with zero leakage of Edge globals or virtual files into real `.ts` files.
  - Delegate diagnostics (including `@deprecated` tags), rich hover, completions with `resolveCompletionItem`, go-to-definition, references, prepare/rename across live buffers, signature help, and document highlights via cancellable `tsserver/request` RPC calls, with automatic fallback to Standalone Mode when unavailable.
  - Boot `tsserver` cleanly when a `.edge` file opens before any `.ts` file using an empty untitled TypeScript document and verify the bridge via `_edge:ping`.
  - Switch `.vsix` packaging to pure-JS `yauzl`/`yazl` + `@vscode/vsce` `createVSIX` for cross-platform builds.
  - Pre-filter `pageScanner` root files in `edge-volar-adonis` to only controllers calling `view.render` (plus `.d.ts`/`types/`/`declare module`/`declare global`), cutting startup time and memory usage in large AdonisJS apps.

### Patch Changes

- Updated dependencies [[`e7ead37`](https://github.com/izzyjs/edge-volar/commit/e7ead374570dbaa151123c62ff834a97b7417ae7)]:
  - edge-volar@0.5.0

## 0.4.0

### Minor Changes

- [#19](https://github.com/izzyjs/edge-volar/pull/19) [`3608290`](https://github.com/izzyjs/edge-volar/commit/360829051c2a7073170e80c295c1546e49c7c351) Thanks [@lncitador](https://github.com/lncitador)! - Add Edge syntax diagnostics (unclosed block tags, parens, and mustaches), LSP completions for Edge tags, component tags, view paths, and custom elements, VS Code HTML auto-close/rename participants, structural `.edge` snippets, clickable template links in `.ts`/`.js` files, and expanded documentation.

### Patch Changes

- Updated dependencies [[`3608290`](https://github.com/izzyjs/edge-volar/commit/360829051c2a7073170e80c295c1546e49c7c351)]:
  - edge-volar@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [[`a2851f5`](https://github.com/izzyjs/edge-volar/commit/a2851f508cf2ece7baf6f90b39746fb97f3b9ce1)]:
  - edge-volar@0.3.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`e09cb80`](https://github.com/izzyjs/edge-volar/commit/e09cb801331c1600cbfd1c5474340d85fd9b7200)]:
  - edge-volar@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [[`7c5d2e6`](https://github.com/izzyjs/edge-volar/commit/7c5d2e6bc07b5e65610fec20aa72f3986eaa5a90)]:
  - edge-volar@0.2.0

## 0.1.5

### Patch Changes

- [#11](https://github.com/izzyjs/edge-volar/pull/11) [`ab6f8b8`](https://github.com/izzyjs/edge-volar/commit/ab6f8b83bcdaf1de8d5a6cbc54f0b073be67a821) Thanks [@lncitador](https://github.com/lncitador)! - Go-to-definition follows a `// @source <file>:<line>:<column>` comment that a plug-in writes right above a declaration it copied into its typings, so it lands on the code the type came from (Livewire's `render()` data) instead of on the generated `.d.ts`.

- Updated dependencies [[`ab6f8b8`](https://github.com/izzyjs/edge-volar/commit/ab6f8b83bcdaf1de8d5a6cbc54f0b073be67a821)]:
  - edge-volar@0.1.5

## 0.1.4

### Patch Changes

- [#9](https://github.com/izzyjs/edge-volar/pull/9) [`13d5865`](https://github.com/izzyjs/edge-volar/commit/13d586556196110fd0762f379f7f6a59ec9c5ef7) Thanks [@lncitador](https://github.com/lncitador)! - When a file a plug-in watches changes (Livewire's `.adonisjs/livewire/components.json`), the language server compiles the open templates again, so a template whose state type the new manifest defines is typed without reopening it or restarting the server.

- Updated dependencies [[`13d5865`](https://github.com/izzyjs/edge-volar/commit/13d586556196110fd0762f379f7f6a59ec9c5ef7)]:
  - edge-volar@0.1.4

## 0.1.3

### Patch Changes

- [#7](https://github.com/izzyjs/edge-volar/pull/7) [`45181b4`](https://github.com/izzyjs/edge-volar/commit/45181b4f2ab8335652ef3902fdaba32c8e543e83) Thanks [@lncitador](https://github.com/lncitador)! - The language server loads the plug-ins again when a project's `package.json` or a lockfile changes, so a library added or updated while the editor is open (`npm install`, `pnpm add`) types the templates without restarting the server. Open templates are compiled again, and the typings the server writes are reported to the TypeScript project, since editors do not report changes inside `node_modules`.

- Updated dependencies [[`45181b4`](https://github.com/izzyjs/edge-volar/commit/45181b4f2ab8335652ef3902fdaba32c8e543e83)]:
  - edge-volar@0.1.3

## 0.1.2

### Patch Changes

- Updated dependencies []:
  - edge-volar@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [[`ef388e4`](https://github.com/izzyjs/edge-volar/commit/ef388e4136f06c617335381dd3e48716f3b523b1)]:
  - edge-volar@0.1.1
