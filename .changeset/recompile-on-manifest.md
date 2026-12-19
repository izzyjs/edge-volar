---
'edge-volar': patch
'edge-volar-lsp': patch
'vscode-edge-volar': patch
---

When a file a plug-in watches changes (Livewire's `.adonisjs/livewire/components.json`), the language server compiles the open templates again, so a template whose state type the new manifest defines is typed without reopening it or restarting the server.
