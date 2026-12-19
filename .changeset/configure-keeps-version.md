---
'edge-volar-adonis': patch
---

`configure` moves `edge-volar-adonis` from `dependencies` to `devDependencies` in package.json itself, keeping the version (or `file:` link) the user chose, then syncs the lockfile with `add -D edge-volar-adonis@<version>`. Before, `add -D` alone left it in `dependencies` with yarn 1 and replaced the range with the latest version with npm.
