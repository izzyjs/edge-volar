# edge-volar

## 0.6.5

## 0.6.4

## 0.6.3

### Patch Changes

- [#35](https://github.com/izzyjs/edge-volar/pull/35) [`0b0271c`](https://github.com/izzyjs/edge-volar/commit/0b0271c234bc62c837f7b7f03f50c6907ba9f9a8) Thanks [@johnsoncodehk](https://github.com/johnsoncodehk)! - Keep Volar.js at 2.4, as 2.5 changes the API of language plugins.

## 0.6.0

### Minor Changes

- [#27](https://github.com/izzyjs/edge-volar/pull/27) [`db10b32`](https://github.com/izzyjs/edge-volar/commit/db10b322d47cfa54dd8b57f7980d55903bc61736) Thanks [@lncitador](https://github.com/lncitador)! - A `{{-- @ts --}}` block holds type definitions only: `import`, `interface`, `type`, `export type {}` and `declare` (so `declare const $props: Props` stays). A `const`, `let`, `var`, function, class, enum, namespace or expression in it is now an error on that statement, since the block is copied as is into the generated module of the view and is not code that runs.

## 0.5.1

## 0.5.0

### Minor Changes

- [#21](https://github.com/izzyjs/edge-volar/pull/21) [`e7ead37`](https://github.com/izzyjs/edge-volar/commit/e7ead374570dbaa151123c62ff834a97b7417ae7) Thanks [@lncitador](https://github.com/lncitador)! - Add rich hover documentation, HTML custom data providers, and performance optimizations:

  - Add optional `componentDocs`, `htmlData`, `TagDefinition.description`/`references`, and `DirectiveSet.references` fields to the plug-in contract (`edge-volar`)
  - Add hover documentation for built-in Edge tags, plug-in tags, component tags (`@ui.*`), component elements (`<x-ui.*>`), and HTML directives (`wire:*`) via `volar-service-html` custom data
  - Scope HTML custom data per project in multi-root workspaces, deduplicate HTML directive completions, and skip hover inside Edge comments and HTML attribute strings
  - Exclude unopened `.edge` templates from the TypeScript program and cache `extraDts`, `tagCache`, and HTML custom data lookups to speed up warm edits and startup

## 0.4.0

### Minor Changes

- [#19](https://github.com/izzyjs/edge-volar/pull/19) [`3608290`](https://github.com/izzyjs/edge-volar/commit/360829051c2a7073170e80c295c1546e49c7c351) Thanks [@lncitador](https://github.com/lncitador)! - Add Edge syntax diagnostics (unclosed block tags, parens, and mustaches), LSP completions for Edge tags, component tags, view paths, and custom elements, VS Code HTML auto-close/rename participants, structural `.edge` snippets, clickable template links in `.ts`/`.js` files, and expanded documentation.

## 0.3.0

### Minor Changes

- [#17](https://github.com/izzyjs/edge-volar/pull/17) [`a2851f5`](https://github.com/izzyjs/edge-volar/commit/a2851f508cf2ece7baf6f90b39746fb97f3b9ce1) Thanks [@lncitador](https://github.com/lncitador)! - A template typed by a plug-in (a Livewire component) is typed by that plug-in alone again: an `@ts` Props block there is ignored, as before 0.2.0. Locals passed to the view are inferred by the plug-in instead (adonisjs-livewire), so templates never repeat types. The single destructuring from 0.2.1 stays, so Props unions keep narrowing.

## 0.2.1

### Patch Changes

- [#15](https://github.com/izzyjs/edge-volar/pull/15) [`e09cb80`](https://github.com/izzyjs/edge-volar/commit/e09cb801331c1600cbfd1c5474340d85fd9b7200) Thanks [@lncitador](https://github.com/lncitador)! - Template names are destructured from the state together, so a Props union narrows on its discriminant: with `{ failed: true; rows: null } | { failed: false; rows: Row[] }`, `rows` is `Row[]` under `@if(!failed)`.

## 0.2.0

### Minor Changes

- [#13](https://github.com/izzyjs/edge-volar/pull/13) [`7c5d2e6`](https://github.com/izzyjs/edge-volar/commit/7c5d2e6bc07b5e65610fec20aa72f3986eaa5a90) Thanks [@lncitador](https://github.com/lncitador)! - A template typed by a plug-in (a Livewire component) can declare what `render()` passes with `{{-- @ts export interface Props {...} --}}`: it sees the plug-in state and its Props together. A Props key that repeats a state name is an error on `Props`, since that state is in the template already.

## 0.1.5

### Patch Changes

- [#11](https://github.com/izzyjs/edge-volar/pull/11) [`ab6f8b8`](https://github.com/izzyjs/edge-volar/commit/ab6f8b83bcdaf1de8d5a6cbc54f0b073be67a821) Thanks [@lncitador](https://github.com/lncitador)! - Go-to-definition follows a `// @source <file>:<line>:<column>` comment that a plug-in writes right above a declaration it copied into its typings, so it lands on the code the type came from (Livewire's `render()` data) instead of on the generated `.d.ts`.

## 0.1.4

### Patch Changes

- [#9](https://github.com/izzyjs/edge-volar/pull/9) [`13d5865`](https://github.com/izzyjs/edge-volar/commit/13d586556196110fd0762f379f7f6a59ec9c5ef7) Thanks [@lncitador](https://github.com/lncitador)! - When a file a plug-in watches changes (Livewire's `.adonisjs/livewire/components.json`), the language server compiles the open templates again, so a template whose state type the new manifest defines is typed without reopening it or restarting the server.

## 0.1.3

### Patch Changes

- [#7](https://github.com/izzyjs/edge-volar/pull/7) [`45181b4`](https://github.com/izzyjs/edge-volar/commit/45181b4f2ab8335652ef3902fdaba32c8e543e83) Thanks [@lncitador](https://github.com/lncitador)! - The language server loads the plug-ins again when a project's `package.json` or a lockfile changes, so a library added or updated while the editor is open (`npm install`, `pnpm add`) types the templates without restarting the server. Open templates are compiled again, and the typings the server writes are reported to the TypeScript project, since editors do not report changes inside `node_modules`.

## 0.1.2

## 0.1.1

### Patch Changes

- [`ef388e4`](https://github.com/izzyjs/edge-volar/commit/ef388e4136f06c617335381dd3e48716f3b523b1) Thanks [@lncitador](https://github.com/lncitador)! - - `edge-volar-adonis`: move the package to `devDependencies` during `configure` when installed without `--dev`, and update install docs.
  - `vscode-edge-volar`: add extension icon, Marketplace categories, keywords, gallery banner and updated README links.
