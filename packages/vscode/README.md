# Edge (Volar)

[![VS Code Marketplace][vscode-image]][vscode-url] [![GitHub Actions][gh-workflow-image]][gh-workflow-url] [![npm][npm-image]][npm-url] [![License][license-image]](LICENSE.md)

Full language support for [Edge.js](https://edgejs.dev) templates in VS Code, powered by [Volar](https://volarjs.dev) and TypeScript.

Every `.edge` template is compiled to virtual TypeScript and HTML behind the scenes, combining real type-checking with native HTML editing and Edge-aware completions, navigation, folding, and diagnostics.

## Features

- **TypeScript type-checking inside `.edge`** on the exact column: catch typos, unknown variables, wrong component props, and narrowed types inside `@if` / `@each` / `@let`.
- **Edge syntax diagnostics**: flags unclosed block tags (`@ui.heading` missing `@end` or `@!`), unclosed parentheses, and unclosed mustaches without breaking completions while you type.
- **Smart completions**:
  - Built-in Edge tags (`@if`, `@each`, `@slot`, `@include`, `@pushTo`, ...) and plug-in tags on `@` / `@!`.
  - Component tags (`@ui.button`, `@!ui.input`, ...) discovered automatically from your `components/` folders, with block or self-closing inserts.
  - Template and partial paths inside `@include('...')`, `@includeIf(...)`, `@component('...')`, and `@!component('...')`.
  - HTML-like component elements (`<x-...>`) declared by plug-ins.
  - Template state, component props, `edge.js` globals (`html.*`, `js.stringify`, `truncate`, ...), and HTML tags/attributes.
- **Go-to-definition and clickable links**:
  - Jump from `@ui.button`, `@include('...')`, `@component('...')`, or `<x-button>` directly to the `.edge` file.
  - Jump from template variables and props straight to their declaration in your controller, Livewire component, or `{{-- @ts --}}` block.
  - `Ctrl+Click` / `Cmd+Click` on `view.render('...')`, `edge.render('...')`, and `router.livewire('/path', 'component')` inside `.ts` and `.js` files to open the template.
- **HTML editing ergonomics**: hover docs with MDN / Baseline info, HTML completions, auto-closing and auto-renaming tags, bracket matching, and code folding for Edge blocks.
- **Inline template typing**: declare component or template props right inside `{{-- @ts ... --}}`.
- **Extensible plug-in system**: frameworks and UI libraries ship their own types, tags, and directives through the `edgeLsp` field in `package.json`.

```edge
{{-- @ts
  import type { Post } from '#models/post'
  export interface Props {
    post: Post
    compact?: boolean
  }
--}}
<h2>{{ post.title }}</h2>
{{ post.titel }}   {{-- Property 'titel' does not exist on type 'Post' --}}
```

> **Note on formatting:** This extension does not format `.edge` files. Formatting mixed HTML + Edge template syntax reliably requires a dedicated formatter.

## Getting Started

### Plain Edge.js

Install the extension and start writing `.edge` templates. Declare props with `{{-- @ts ... --}}` to get strict type-checking and completions in any component or view.

### AdonisJS

Install [`edge-volar-adonis`](https://www.npmjs.com/package/edge-volar-adonis) as a dev dependency to enable AdonisJS globals (`auth`, `route`, `urlFor`, `csrfField`, ...), automatic `resources/views` discovery, and typed `view.render()`:

```sh
node ace add edge-volar-adonis --dev
```

### Livewire, Edge Tags & Izzy UI

These packages ship `edgeLsp` plug-ins out of the box (no extra configuration needed once installed):

- `adonisjs-livewire` (`2.4+`): component state and `@computed()` types, `wire:*` directive checking and completions, `<livewire:...>` elements.
- `@izzyjs/edge-tags` (`1.1+`): `<x-...>` component syntax with prop checking and completions.
- `@izzyjs/ui` (`0.5+`): typed props, variants, and component discovery for all Izzy UI components.

## Configuration

### Extension settings

| Setting                | Default | Description                                                    |
| ---------------------- | ------- | -------------------------------------------------------------- |
| `edgeLsp.enable`       | `true`  | Enables or disables the Edge language server.                  |
| `edgeLsp.trace.server` | `"off"` | Traces LSP communication (`"off"`, `"messages"`, `"verbose"`). |

### Emmet support

To use Emmet abbreviations inside `.edge` files, add this to your VS Code `settings.json`:

```json
{
  "emmet.includeLanguages": {
    "edge": "html"
  }
}
```

### Custom view directories (`edge-lsp.config.json`)

For projects without a framework plug-in (or with extra view folders), create an `edge-lsp.config.json` at the project root:

```json
{
  "views": ["resources/views", "views"]
}
```

### Workspace Trust (Restricted Mode)

Plug-ins run code from your project's dependencies, so they only load in trusted workspaces. In Restricted Mode, syntax highlighting, HTML support, Edge tag completions, syntax diagnostics, and `{{-- @ts --}}` checking still work.

## Snippets

Typing `@` or `@!` triggers live LSP completions for all Edge tags, plug-in tags, and project components. Inside `{{ }}`, TypeScript provides live completions for all template variables and globals.

For quick structural expansions without typing `@`, the extension also includes these `.edge` snippets:

| Trigger            | Output                                         |
| ------------------ | ---------------------------------------------- |
| `if`               | `@if($1) ... @end`                             |
| `if-else`          | `@if($1) ... @else ... @end`                   |
| `unless`           | `@unless($1) ... @end`                         |
| `each`             | `@each(item in collection) ... @end`           |
| `each-index`       | `@each((item, index) in collection) ... @end`  |
| `component`        | `@component('components/', { ... }) ... @end`  |
| `component-inline` | `@!component('components/', { ... })`          |
| `slot`             | `@slot('name') ... @end`                       |
| `include`          | `@include('partials/')`                        |
| `include-if`       | `@includeIf(condition, 'partials/')`           |
| `pushTo`           | `@pushTo('stack') ... @end`                    |
| `pushOnceTo`       | `@pushOnceTo('stack') ... @end`                |
| `ts`, `props`      | `{{-- @ts export interface Props { ... } --}}` |
| `comment`          | `{{-- ... --}}`                                |

## Commands & Troubleshooting

- **Restart server**: Open the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`) and run **`Edge: Restart language server`**.
- **View logs**: Open the **Output** panel and select **`Edge LSP`** to see detected project roots, TypeScript version, and loaded plug-ins.

## Source & Other Editors

- Repository and plug-in authoring guide: [izzyjs/edge-volar](https://github.com/izzyjs/edge-volar)
- Using Neovim, Zed, or another LSP client? Install [`edge-volar-lsp`](https://www.npmjs.com/package/edge-volar-lsp) and run `edge-volar-lsp --stdio`.

[vscode-image]: https://img.shields.io/visual-studio-marketplace/v/izzyjs.vscode-edge-volar?label=VS%20Code&style=for-the-badge
[vscode-url]: https://marketplace.visualstudio.com/items?itemName=izzyjs.vscode-edge-volar
[gh-workflow-image]: https://img.shields.io/github/actions/workflow/status/izzyjs/edge-volar/checks.yml?branch=main&style=for-the-badge
[gh-workflow-url]: https://github.com/izzyjs/edge-volar/actions/workflows/checks.yml
[npm-image]: https://img.shields.io/npm/v/edge-volar?style=for-the-badge
[npm-url]: https://www.npmjs.com/package/edge-volar
[license-image]: https://img.shields.io/badge/license-MIT-blue?style=for-the-badge
