# edge-volar-lsp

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
