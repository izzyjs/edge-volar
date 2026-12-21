local M = {}

-- The commit of izzyjs/edge-volar that nvim-treesitter compiles the parser from.
M.parser_revision = '6c3f39c43861a7e25ae54d88d77150cfdfcb70c8'

M.defaults = {
  -- Register the `edge` parser with nvim-treesitter.
  treesitter = true,
  -- Give the Edge tags (`@if`, `@end`, `@ui.button`...) a colour of their own, picked from the colour scheme.
  -- Set to false to leave `@tag.edge` to the scheme, or define it yourself.
  highlights = true,
  -- Enable the language server. Set to false to configure it yourself.
  lsp = true,
  -- Overrides for the language server config (`vim.lsp.config('edge_volar', ...)`), for example `settings`.
  config = {},
  -- Full command of the language server. By default it is looked up, see `resolve_cmd`.
  cmd = nil,
}

M.options = vim.deepcopy(M.defaults)

--- The command that starts the language server, or nil if it is not installed.
--- Looks, in order, at the `cmd` option, the project's `node_modules/.bin`, the PATH and Mason.
---@param root_dir string|nil
---@return string[]|nil
function M.resolve_cmd(root_dir)
  if M.options.cmd then
    return M.options.cmd
  end

  local candidates = {}
  if root_dir then
    table.insert(candidates, vim.fs.joinpath(root_dir, 'node_modules', '.bin', 'edge-volar-lsp'))
  end
  table.insert(candidates, vim.fn.exepath('edge-volar-lsp'))
  table.insert(candidates, vim.fs.joinpath(vim.fn.stdpath('data'), 'mason', 'bin', 'edge-volar-lsp'))

  for _, path in ipairs(candidates) do
    if path ~= '' and vim.uv.fs_stat(path) then
      return { path, '--stdio' }
    end
  end

  return nil
end

--- Tells nvim-treesitter where the `edge` parser lives. Supports its `master` and `main` branches.
function M.register_parser()
  local install_info = {
    url = 'https://github.com/izzyjs/edge-volar',
    location = 'packages/tree-sitter',
    revision = M.parser_revision,
    files = { 'src/parser.c', 'src/scanner.c' },
  }

  vim.treesitter.language.register('edge', 'edge')

  local function add()
    local ok, parsers = pcall(require, 'nvim-treesitter.parsers')
    if not ok then
      return
    end

    if type(parsers.get_parser_configs) == 'function' then
      -- master branch
      parsers.get_parser_configs().edge = { install_info = install_info, filetype = 'edge' }
    else
      -- main branch
      parsers.edge = { install_info = install_info }
    end
  end

  add()
  -- the `main` branch of nvim-treesitter rebuilds its parser table on this event
  vim.api.nvim_create_autocmd('User', { pattern = 'TSUpdate', callback = add })
end

---@param opts? table
function M.setup(opts)
  M.options = vim.tbl_deep_extend('force', M.defaults, opts or {})

  if M.options.treesitter then
    M.register_parser()
  end

  if M.options.highlights then
    require('edge-volar.highlights').setup()
  else
    require('edge-volar.highlights').disable()
  end

  if M.options.lsp then
    if next(M.options.config) then
      vim.lsp.config('edge_volar', M.options.config)
    end
    vim.lsp.enable('edge_volar')
  end
end

return M
