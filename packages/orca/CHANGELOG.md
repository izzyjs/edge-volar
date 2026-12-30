# orca-edge-volar

## 0.6.5

### Patch Changes

- [#41](https://github.com/izzyjs/edge-volar/pull/41) [`c52ba3a`](https://github.com/izzyjs/edge-volar/commit/c52ba3a55f387d854a8514bedd62dd6b5be2ab3a) Thanks [@lncitador](https://github.com/lncitador)! - The published README records the source commit without a `-dirty` suffix.

## 0.6.4

### Patch Changes

- [#39](https://github.com/izzyjs/edge-volar/pull/39) [`26a9430`](https://github.com/izzyjs/edge-volar/commit/26a943099c20961bcc1b7912117191bda9c5af2a) Thanks [@lncitador](https://github.com/lncitador)! - **Default change:** `trustedWorkspaces` is now off. Workspace plug-ins and TypeScript only load after you turn on **Load workspace plug-ins**. The language server no longer starts in workspaces without `.edge` files, and an untrusted server ignores `NODE_OPTIONS`/`NODE_PATH` and runs outside the workspace.

## 0.6.3

### Patch Changes

- [#36](https://github.com/izzyjs/edge-volar/pull/36) [`e94cef9`](https://github.com/izzyjs/edge-volar/commit/e94cef98d1a52a012a1b705174aecb96dfa02eb3) Thanks [@lncitador](https://github.com/lncitador)! - Start the language server with Node when Orca hosts plugins in its Bun runtime, and show the server's stderr when it exits unexpectedly.
