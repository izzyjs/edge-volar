---
'edge-volar': patch
'edge-volar-lsp': patch
'vscode-edge-volar': patch
---

Go-to-definition follows a `// @source <file>:<line>:<column>` comment that a plug-in writes right above a declaration it copied into its typings, so it lands on the code the type came from (Livewire's `render()` data) instead of on the generated `.d.ts`.
