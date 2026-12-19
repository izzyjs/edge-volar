# Edge Volar

<br />

[![GitHub Actions][gh-workflow-image]][gh-workflow-url] [![VS Code Marketplace][vscode-image]][vscode-url] [![npm][npm-image]][npm-url] ![TypeScript][typescript-image] [![License][license-image]](LICENSE.md)

## Introduction

A language server for [Edge](https://edgejs.dev) templates, built on [Volar](https://volarjs.dev). Every `.edge`
file becomes TypeScript and HTML behind the scenes, so the editor type-checks what you write between `{{ }}` and in
tag arguments: diagnostics on the exact column, completions, hover, and go-to-definition, plus full HTML and Edge
editing ergonomics around it.

The core only knows Edge: template syntax, `edge.js` globals, `@component`, and props declared in the template itself.
Frameworks and libraries teach it the rest through plug-ins discovered in the project's dependencies, and AdonisJS is
one of them.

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

## Features

- **TypeScript diagnostics & IntelliSense** inside `{{ }}`, tag arguments, component props, and plug-in directives (`wire:*`).
- **Edge syntax diagnostics**: detects unclosed block tags (missing `@end` or `@!`), unclosed parentheses, and unclosed mustaches with recovery so completions keep working while you edit.
- **Edge completions**: `@` and `@!` built-in tags, plug-in tags, component tags (`@ui.button`), view paths inside `@include` / `@component`, and HTML-like component elements (`<x-...>`).
- **Navigation**: go-to-definition from component tags, `@include`, `<x-...>`, and template variables to their sources, plus clickable `view.render` / `edge.render` / `router.livewire` links in `.ts` and `.js` files (VS Code).
- **VS Code editing support**: TextMate grammar with embedded TypeScript, HTML auto-closing and auto-renaming tags, code folding for Edge blocks, and structural `.edge` snippets.

## Install

- **VS Code**: install [Edge (Volar)](https://marketplace.visualstudio.com/items?itemName=izzyjs.vscode-edge-volar) from the Visual Studio Marketplace.
- **AdonisJS**: run `node ace add edge-volar-adonis --dev` to add AdonisJS globals and typed `view.render()`.
- **Other editors (Neovim, Zed, Sublime...)**: install `edge-volar-lsp` and point your LSP client at `edge-volar-lsp --stdio`.

## Packages

| Package                                      | Path                       | What it is                                                                      |
| -------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------- |
| [`edge-volar`](packages/language_core)       | `packages/language_core`   | Edge to TypeScript virtual code, the Volar language plug-in and the plug-in API |
| [`edge-volar-lsp`](packages/language_server) | `packages/language_server` | The language server, `edge-volar-lsp --stdio` for any LSP client                |
| [`edge-volar-adonis`](packages/adonis)       | `packages/adonis`          | AdonisJS globals, `resources/views` and typed `view.render()`                   |
| [`vscode-edge-volar`](packages/vscode)       | `packages/vscode`          | The VS Code extension                                                           |

## Examples

| Example                                                    | What it shows                                                                                                                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`examples/plain_edge`](examples/plain_edge)               | edge.js without a framework: `@ts` Props, `@component` checks, typed edge.js globals                                                                                                 |
| [`examples/adonis_hypermedia`](examples/adonis_hypermedia) | The AdonisJS Hypermedia starter kit with `edge-volar-adonis`                                                                                                                         |
| [`examples/adonis_livewire`](examples/adonis_livewire)     | AdonisJS with `adonisjs-livewire`, `@izzyjs/edge-tags` and `@izzyjs/ui`: `wire:*`, `<livewire:...>`, `<x-...>` and UI component props checked by the plug-ins those packages publish |

## Plug-ins

A dependency whose `package.json` has an `edgeLsp` field is a plug-in. It can declare globals, the type of a
template's state, extra tags, directives, HTML-like elements, and template folders. See [docs/plugins.md](docs/plugins.md).

## Development

Requires Node.js 24.

```sh
npm install
npm run setup:examples   # builds the packages, runs the AdonisJS codegen in the examples
npm test
```

| Script                            | What it does                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------- |
| `npm run build`                   | Builds every package (core first)                                               |
| `npm test`                        | Japa suites: `language_core`, `language_server`, `examples`, `adonis`, `vscode` |
| `npm run typecheck`               | `tsc` over every package, from the sources                                      |
| `npm run lint` / `npm run format` | oxlint and oxfmt                                                                |
| `npm run changeset`               | Adds a changeset entry for the next release                                     |

To try the extension, open this folder in VS Code, run `npm run build -w vscode-edge-volar` and press F5: the
launch configurations open each example in an Extension Development Host.

Packages are tested from their TypeScript sources through the `source` export condition, so no build is needed
between a change and `npm test`.

## License

Edge Volar is available under the [MIT license](LICENSE.md).

[gh-workflow-image]: https://img.shields.io/github/actions/workflow/status/izzyjs/edge-volar/checks.yml?branch=main&style=for-the-badge
[gh-workflow-url]: https://github.com/izzyjs/edge-volar/actions/workflows/checks.yml
[vscode-image]: https://img.shields.io/visual-studio-marketplace/v/izzyjs.vscode-edge-volar?label=VS%20Code&style=for-the-badge
[vscode-url]: https://marketplace.visualstudio.com/items?itemName=izzyjs.vscode-edge-volar
[npm-image]: https://img.shields.io/npm/v/edge-volar?style=for-the-badge
[npm-url]: https://www.npmjs.com/package/edge-volar
[typescript-image]: https://img.shields.io/badge/TypeScript-294E80.svg?style=for-the-badge&logo=typescript
[license-image]: https://img.shields.io/github/license/izzyjs/edge-volar?style=for-the-badge
