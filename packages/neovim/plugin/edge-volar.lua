-- Runs without calling setup(): the filetype, the parser and the language server config come from the plugin itself.
if vim.g.loaded_edge_volar then
  return
end
vim.g.loaded_edge_volar = true

require('edge-volar').register_parser()
require('edge-volar.highlights').setup()
