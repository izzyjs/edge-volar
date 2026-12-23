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

> **Note:** Orca's current plugin API (Host API 1.10) does not yet expose an inline LSP provider for the native Source editor, so completions, hover, and inline squiggles are not available inside Orca's editor tab; diagnostics are surfaced via the sidebar panel, status bar, and save hook instead.
