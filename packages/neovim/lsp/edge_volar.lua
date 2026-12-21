---@brief
--- Edge Volar: the language server for Edge templates (https://github.com/izzyjs/edge-volar).
---
--- Install it in the project (`npm i -D edge-volar-lsp`), globally (`npm i -g edge-volar-lsp`) or with Mason.
--- Neovim 0.11+ loads this file by itself: `vim.lsp.enable('edge_volar')`.
return {
  cmd = function(dispatchers, config)
    local cmd = require('edge-volar').resolve_cmd(config.root_dir)

    if not cmd then
      error('edge-volar-lsp was not found: run `npm i -D edge-volar-lsp` in the project or `npm i -g edge-volar-lsp`')
    end

    return vim.lsp.rpc.start(cmd, dispatchers, { cwd = config.root_dir })
  end,
  filetypes = { 'edge' },
  -- the server reads the project's tsconfig.json and package.json (that is where the plug-ins are found)
  root_markers = { 'tsconfig.json', 'package.json', '.git' },
}
