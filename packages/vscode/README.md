# Edge (Volar)

Language support for [Edge](https://edgejs.dev) templates, built on [Volar](https://volarjs.dev). Every template
becomes TypeScript behind the scenes, so the editor knows the types of what you write between `{{ }}` and in tag
arguments.

- Diagnostics for unknown names, wrong props and type errors, on the exact column.
- Completion and hover for template state, component props and edge.js globals.
- Go-to-definition from a component tag or `@include('...')` to the template, and from a name to its declaration.
- HTML completion and hover outside Edge constructs.
- Templates declare their own props in an `{{-- @ts --}}` comment.

Frameworks and libraries add their own knowledge through plug-ins found in the project's dependencies (the
`edgeLsp` field of their `package.json`):

- **AdonisJS**: install [`edge-volar-adonis`](https://www.npmjs.com/package/edge-volar-adonis) with `node ace add edge-volar-adonis --dev`.
- **Livewire & Izzy UI**: `adonisjs-livewire` (2.4+), `@izzyjs/edge-tags` (1.1+) and `@izzyjs/ui` (0.5+) ship their plug-ins out of the box.

In Restricted Mode no plug-in runs; syntax, HTML and the template's own TypeScript still work.

Logs: Output panel, "Edge LSP". Restart: "Edge: Restart language server".
