---
'edge-volar-adonis': minor
---

Pages are typed by their controllers: the locals of every `view.render('pages/x', { ... })` under `app/` become the page's state, read with the app's own TypeScript on every save. An unknown name is an error, Ctrl/Cmd+click on a name opens its key in the controller, and each render call is its own case of a union (literal values kept), so pages narrow on `screen: 'ok'`. Pages declare nothing; a page with its own `@ts` Props keeps them. `typescript` is an optional peer dependency.
