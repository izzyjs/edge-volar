# edge-volar-adonis

## 0.4.0

### Patch Changes

- Updated dependencies [[`3608290`](https://github.com/izzyjs/edge-volar/commit/360829051c2a7073170e80c295c1546e49c7c351)]:
  - edge-volar@0.4.0

## 0.3.0

### Minor Changes

- [#17](https://github.com/izzyjs/edge-volar/pull/17) [`036e452`](https://github.com/izzyjs/edge-volar/commit/036e45267d0a07454ac5c04cd3964e8ac161f68d) Thanks [@lncitador](https://github.com/lncitador)! - Pages are typed by their controllers: the locals of every `view.render('pages/x', { ... })` under `app/` become the page's state, read with the app's own TypeScript on every save. An unknown name is an error, Ctrl/Cmd+click on a name opens its key in the controller, and each render call is its own case of a union (literal values kept), so pages narrow on `screen: 'ok'`. Pages declare nothing; a page with its own `@ts` Props keeps them. `typescript` is an optional peer dependency.

### Patch Changes

- Updated dependencies [[`a2851f5`](https://github.com/izzyjs/edge-volar/commit/a2851f508cf2ece7baf6f90b39746fb97f3b9ce1)]:
  - edge-volar@0.3.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`e09cb80`](https://github.com/izzyjs/edge-volar/commit/e09cb801331c1600cbfd1c5474340d85fd9b7200)]:
  - edge-volar@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [[`7c5d2e6`](https://github.com/izzyjs/edge-volar/commit/7c5d2e6bc07b5e65610fec20aa72f3986eaa5a90)]:
  - edge-volar@0.2.0

## 0.1.5

### Patch Changes

- Updated dependencies [[`ab6f8b8`](https://github.com/izzyjs/edge-volar/commit/ab6f8b83bcdaf1de8d5a6cbc54f0b073be67a821)]:
  - edge-volar@0.1.5

## 0.1.4

### Patch Changes

- Updated dependencies [[`13d5865`](https://github.com/izzyjs/edge-volar/commit/13d586556196110fd0762f379f7f6a59ec9c5ef7)]:
  - edge-volar@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies [[`45181b4`](https://github.com/izzyjs/edge-volar/commit/45181b4f2ab8335652ef3902fdaba32c8e543e83)]:
  - edge-volar@0.1.3

## 0.1.2

### Patch Changes

- [#3](https://github.com/izzyjs/edge-volar/pull/3) [`e41ad69`](https://github.com/izzyjs/edge-volar/commit/e41ad69b03cb83aae5210e99f4095f579afe8578) Thanks [@lncitador](https://github.com/lncitador)! - `configure` moves `edge-volar-adonis` from `dependencies` to `devDependencies` in package.json itself, keeping the version (or `file:` link) the user chose, then syncs the lockfile with `add -D edge-volar-adonis@<version>`. Before, `add -D` alone left it in `dependencies` with yarn 1 and replaced the range with the latest version with npm.

- Updated dependencies []:
  - edge-volar@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [[`ef388e4`](https://github.com/izzyjs/edge-volar/commit/ef388e4136f06c617335381dd3e48716f3b523b1)]:
  - edge-volar@0.1.1
