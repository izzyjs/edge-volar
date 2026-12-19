---
'edge-volar': patch
---

Template names are destructured from the state together, so a Props union narrows on its discriminant: with `{ failed: true; rows: null } | { failed: false; rows: Row[] }`, `rows` is `Row[]` under `@if(!failed)`.
