---
'orca-edge-volar': patch
---

**Default change:** `trustedWorkspaces` is now off. Workspace plug-ins and TypeScript only load after you turn on **Load workspace plug-ins**. The language server no longer starts in workspaces without `.edge` files, and an untrusted server ignores `NODE_OPTIONS`/`NODE_PATH` and runs outside the workspace.
