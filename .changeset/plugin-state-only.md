---
'edge-volar': minor
---

A template typed by a plug-in (a Livewire component) is typed by that plug-in alone again: an `@ts` Props block there is ignored, as before 0.2.0. Locals passed to the view are inferred by the plug-in instead (adonisjs-livewire), so templates never repeat types. The single destructuring from 0.2.1 stays, so Props unions keep narrowing.
