---
'edge-volar-lsp': patch
---

Untrusted workspaces (`trusted: false`) no longer load the project's TypeScript nor write into the project; the runtime typings are served from memory.
