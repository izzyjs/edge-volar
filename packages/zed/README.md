# Edge (Volar) for Zed

Edge (`.edge`) templates in [Zed](https://zed.dev): syntax highlighting, and the
[Edge Volar](https://github.com/izzyjs/edge-volar) language server for TypeScript diagnostics, completion, hover and
go-to-definition, including what AdonisJS, Livewire and Izzy UI add to templates.

## Install

Open the extensions panel (`zed: extensions`), search for **Edge (Volar)** and install it. That is all: the extension
installs `edge-volar-lsp` from npm into its own folder and runs it with the Node.js that Zed ships.

## Language server

Resolved in this order:

1. The binary set in your Zed settings:

   ```json
   {
     "lsp": {
       "edge-volar": {
         "binary": { "path": "/path/to/edge-volar-lsp", "arguments": ["--stdio"] }
       }
     }
   }
   ```

2. An `edge-volar-lsp` found on your `PATH` (`npm i -g edge-volar-lsp`).
3. The copy the extension installs from npm.

## Colour of the Edge tags

The Edge tags (`@if`, `@end`, `@ui.button`...) are the `tag.edge` syntax name, which Zed colours like `tag` (the HTML
elements) unless your theme says otherwise. An extension cannot ship colours, so to give them a colour of their own, add
it to your settings:

```json
{
  "theme_overrides": {
    "One Dark": { "syntax": { "tag.edge": { "color": "#e5a45d" } } }
  }
}
```

Replace `One Dark` with the name of your theme.

## Grammar

Highlighting comes from [`packages/tree-sitter`](../tree-sitter): the grammar only knows the Edge constructs
(`{{ }}`, `{{{ }}}`, `{{-- --}}` and `@tags`), and Zed parses the rest as HTML and the expressions as TypeScript.
