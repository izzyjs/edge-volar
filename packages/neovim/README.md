# edge-volar.nvim

Edge (`.edge`) templates in Neovim: filetype, syntax highlighting with Tree-sitter, and the
[Edge Volar](https://github.com/izzyjs/edge-volar) language server for TypeScript diagnostics, completion, hover and
go-to-definition, including what AdonisJS, Livewire and Izzy UI add to templates.

Requires Neovim 0.11 or newer.

## Install

With [lazy.nvim](https://github.com/folke/lazy.nvim):

```lua
{
  'izzyjs/edge-volar',
  dependencies = { 'nvim-treesitter/nvim-treesitter' },
  -- the plugin lives in a folder of the monorepo, so put that folder on the runtimepath
  init = function(plugin)
    vim.opt.rtp:append(plugin.dir .. '/packages/neovim')
  end,
  config = function()
    require('edge-volar').setup()
  end,
}
```

Then install the parser, and the HTML and TypeScript parsers that the templates are injected with:

```vim
:TSInstall edge html typescript
```

And the language server, in the project or globally:

```sh
npm i -D edge-volar-lsp
# or
npm i -g edge-volar-lsp
```

## Setup

`setup()` is optional. Everything is on by default:

```lua
require('edge-volar').setup({
  treesitter = true, -- register the `edge` parser with nvim-treesitter
  lsp = true, -- vim.lsp.enable('edge_volar')
  config = {}, -- passed to vim.lsp.config('edge_volar', ...)
  cmd = nil, -- full command of the server, for example { 'edge-volar-lsp', '--stdio' }
})
```

Without `setup()`, the filetype, the parser and the `edge_volar` server config still come with the plugin; turn the
server on yourself with `vim.lsp.enable('edge_volar')`.

### Where the server is looked up

1. The `cmd` option.
2. `node_modules/.bin/edge-volar-lsp` of the project (the folder with `tsconfig.json`).
3. `edge-volar-lsp` on your `PATH`.
4. Mason's `bin` folder.

## What you get

| Feature                               | From                                              |
| ------------------------------------- | ------------------------------------------------- |
| `.edge` filetype                      | `ftdetect/edge.lua`                               |
| Edge syntax: `{{ }}`, `@tags`         | the `edge` parser, `queries/edge`                 |
| HTML around it, TypeScript inside     | injections to the `html` and `typescript` parsers |
| Diagnostics, completion, hover, go-to | `edge-volar-lsp`                                  |

The grammar is in [`packages/tree-sitter`](../tree-sitter).
