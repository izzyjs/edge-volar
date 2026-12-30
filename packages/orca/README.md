# Edge (Volar) for Orca

Orca plugin for [Edge](https://edgejs.dev) templates powered by [Edge Volar](https://github.com/izzyjs/edge-volar).

## Features

- **Syntax highlighting & language configuration**: TextMate grammar for `.edge` files with embedded HTML and TypeScript (`{{ }}`, `{{{ }}}`, `{{-- @ts --}}`, `@if`/`@end`, `:prop="..."`), auto-closing pairs, brackets, and block comments.
- **New `.edge` template action**: create a `.edge` file directly from Orca's `+` tab menu or command palette.
- **Live Edge (Volar) diagnostics**: runs the bundled `edge-volar-lsp` against the active workspace and reports Edge syntax errors and TypeScript type errors in:
  - The **Edge (Volar)** sidebar panel (with search, severity filter, and click-to-open file).
  - The **Status Bar** indicator (`Edge: OK`, `Edge: N errors`, etc.).
- **Automatic check on save**: re-checks `.edge` files when saved (`editor.save.before`), keeps types fresh when `.ts`/`.js` files are saved, and optionally blocks saving when errors exist (`blockSaveOnError` in Settings → Plugins).
- **Commands**: `Edge: Check Workspace Templates` and `Edge: Restart Language Server`.

## Workspace trust

`trustedWorkspaces` is **off by default**. Turn it on in Settings → Plugins → Edge (Volar) → **Load workspace plug-ins**, only for code you trust: the setting applies to every workspace you open.

With it off:

- No `edgeLsp` plug-ins (such as `edge-volar-adonis`) are loaded from the workspace dependencies.
- The workspace TypeScript is not used; the version bundled with the plugin is.
- Nothing is written to `node_modules/.edge-lsp`. Files left there by an earlier trusted run are not updated.
- Diagnostics know less about your framework: globals, view props and other generated types may be missing, so expect unknown-name errors or weaker type checking.
- The server process starts outside the workspace, without `NODE_OPTIONS` and `NODE_PATH`.

If you never changed this option, earlier versions loaded the plug-ins for you; you now lose them until you turn it on.

In a workspace with no `.edge` file the language server is not started, whatever the setting.

## Development

```sh
# Build the bundled language server and sync syntax assets from packages/vscode
npm run build -w orca-edge-volar

# Type-check, test, check panel scenarios, and validate manifest
npx tsc -p packages/orca/tsconfig.json
orca plugin test packages/orca --json
orca plugin check packages/orca --json
orca plugin validate packages/orca --json

# Load in Orca with live reload
orca plugin dev watch packages/orca --check --shot packages/orca/.orca/shots
```

## Publishing

Orca installs plugins directly from GitHub repositories (with `orca-plugin.json` at the repo root and prebuilt files committed in the `v<version>` tag).

### Automated (GitHub Actions)

1. Create a public repository (for example `izzyjs/orca-edge-volar`).
2. Add the `ORCA_PLUGIN_TOKEN` secret (a fine-grained PAT with **Contents: Read and write** on the plugin repo) to this monorepo — and optionally set `vars.ORCA_PLUGIN_REPO` if the repo name differs from `izzyjs/orca-edge-volar`.
3. Every Changesets release in `.github/workflows/release.yml` automatically builds, packages, commits, tags `v<version>`, and sets the `orca-plugin` topic. You can also run **Publish Orca Plugin** manually via `workflow_dispatch`.

### Manual (from your machine)

```sh
# 1. Produce the self-contained plugin folder (includes dist/server.cjs, excludes tests/node_modules/.orca)
npm run package -w orca-edge-volar

# 2. Validate the packaged directory offline
orca plugin validate packages/orca/release --json

# 3. Push packages/orca/release to your plugin repo and tag v<version>
cd packages/orca/release
git init -b main
git remote add origin https://github.com/<owner>/orca-edge-volar.git
git add -A && git commit -m "chore: release v0.5.1"
git tag -a v0.5.1 -m v0.5.1
git push -u origin main --tags
gh repo edit <owner>/orca-edge-volar --add-topic orca-plugin
```

## Provenance

`dist/` and this package are built from [izzyjs/edge-volar](https://github.com/izzyjs/edge-volar) at commit `EDGE_VOLAR_COMMIT`. To reproduce them (`/tmp/orca-edge-volar` must be new or empty, since it is wiped):

```sh
git clone https://github.com/izzyjs/edge-volar.git
cd edge-volar
git checkout EDGE_VOLAR_COMMIT
npm ci
npm run build
npm run package -w orca-edge-volar -- --out /tmp/orca-edge-volar
```

> **Note:** Orca's current plugin API (Host API 1.10) does not yet expose an inline LSP provider for the native Source editor, so completions, hover, and inline squiggles are not available inside Orca's editor tab; diagnostics are surfaced via the sidebar panel, status bar, and save hook instead.
