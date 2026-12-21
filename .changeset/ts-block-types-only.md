---
'edge-volar': minor
---

A `{{-- @ts --}}` block holds type definitions only: `import`, `interface`, `type`, `export type {}` and `declare` (so `declare const $props: Props` stays). A `const`, `let`, `var`, function, class, enum, namespace or expression in it is now an error on that statement, since the block is copied as is into the generated module of the view and is not code that runs.
