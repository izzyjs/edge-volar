---
'edge-volar-lsp': minor
'edge-volar-adonis': minor
'vscode-edge-volar': minor
---

Add Hybrid Mode (delegating TypeScript queries to VS Code's built-in `tsserver`) and optimize AdonisJS page scanning:

- Bundle `edge-volar-ts-plugin` as a TypeScript Server Plugin running an isolated Shadow `ts.LanguageService` per project with slim root files (`.d.ts`, `types/`, and ambient declarations only, pulling in component classes on demand) that shares `tsserver`'s `DocumentRegistry` and live unsaved `.ts` buffers with zero leakage of Edge globals or virtual files into real `.ts` files.
- Delegate diagnostics (including `@deprecated` tags), rich hover, completions with `resolveCompletionItem`, go-to-definition, references, prepare/rename across live buffers, signature help, and document highlights via cancellable `tsserver/request` RPC calls, with automatic fallback to Standalone Mode when unavailable.
- Boot `tsserver` cleanly when a `.edge` file opens before any `.ts` file using an empty untitled TypeScript document and verify the bridge via `_edge:ping`.
- Switch `.vsix` packaging to pure-JS `yauzl`/`yazl` + `@vscode/vsce` `createVSIX` for cross-platform builds.
- Pre-filter `pageScanner` root files in `edge-volar-adonis` to only controllers calling `view.render` (plus `.d.ts`/`types/`/`declare module`/`declare global`), cutting startup time and memory usage in large AdonisJS apps.
