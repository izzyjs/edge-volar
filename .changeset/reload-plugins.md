---
'edge-volar': patch
'edge-volar-lsp': patch
'vscode-edge-volar': patch
---

The language server loads the plug-ins again when a project's `package.json` or a lockfile changes, so a library added or updated while the editor is open (`npm install`, `pnpm add`) types the templates without restarting the server. Open templates are compiled again, and the typings the server writes are reported to the TypeScript project, since editors do not report changes inside `node_modules`.
