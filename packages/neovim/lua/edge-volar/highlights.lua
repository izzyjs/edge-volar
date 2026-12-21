-- A colour of its own for the Edge tags (`@if`, `@end`, `@ui.button`...), the `@tag.edge` capture.
--
-- A colour scheme only knows a fixed list of capture names, and `@tag.edge` falls back to `@tag`, which many schemes
-- paint like the HTML elements. So the colour is picked from the scheme itself: among the colours of the groups every
-- scheme defines, the one that is furthest from what the Edge tags must not look like. A scheme or a user that
-- defines `@tag.edge` itself wins: the colour is only set while the group is undefined or still has ours.
local M = {}

-- Tags, functions, keywords and strings of the template are what an Edge tag must be told apart from.
local AVOID = { '@tag', '@tag.builtin', '@tag.attribute', '@function', '@function.call', '@keyword', '@string', '@comment', 'Normal' }
local CANDIDATES = {
  'Special', 'Constant', 'Number', 'Type', 'PreProc', 'Identifier', 'Title', 'Label', 'Statement', 'Operator',
  '@constant', '@constant.builtin', '@type', '@type.builtin', '@attribute', '@variable.builtin', '@number', '@label',
  '@constructor', '@keyword.directive', '@punctuation.special', 'WarningMsg', 'Directory',
}

local function fg_of(name)
  local hl = vim.api.nvim_get_hl(0, { name = name, link = false })
  return hl.fg
end

-- "redmean" colour distance: close to what the eye sees, without leaving RGB.
local function distance(a, b)
  local ar, ag, ab = math.floor(a / 65536) % 256, math.floor(a / 256) % 256, a % 256
  local br, bg, bb = math.floor(b / 65536) % 256, math.floor(b / 256) % 256, b % 256
  local rmean = (ar + br) / 2
  local dr, dg, db = ar - br, ag - bg, ab - bb
  return math.sqrt((2 + rmean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rmean) / 256) * db * db)
end

--- The colour for `@tag.edge`, or nil when the scheme has no colours to choose from (`:colorscheme default` in a
--- 16-colour terminal, for instance).
---@return integer|nil
function M.pick()
  local avoid = {}
  for _, name in ipairs(AVOID) do
    local fg = fg_of(name)
    if fg then
      table.insert(avoid, fg)
    end
  end
  if #avoid == 0 then
    return nil
  end

  local best, best_score = nil, -1
  for _, name in ipairs(CANDIDATES) do
    local fg = fg_of(name)
    if fg then
      local score = math.huge
      for _, other in ipairs(avoid) do
        score = math.min(score, distance(fg, other))
      end
      if score > best_score then
        best, best_score = fg, score
      end
    end
  end

  return best
end

-- The colour this module set last. A `@tag.edge` with another colour was defined by the scheme or by the user.
local applied = nil

function M.apply()
  -- without `link = false`, an undefined group is empty; with it, Neovim would answer with the fallback (`@tag`)
  local current = vim.api.nvim_get_hl(0, { name = '@tag.edge' })
  local ours = applied ~= nil and current.link == nil and current.fg == applied
  if next(current) ~= nil and not ours then
    return
  end

  local fg = M.pick()
  if fg then
    vim.api.nvim_set_hl(0, '@tag.edge', { fg = fg })
    applied = fg
  end
end

--- Sets the colour now and again every time a colour scheme loads (which clears the highlight groups).
function M.setup()
  M.apply()
  vim.api.nvim_create_autocmd('ColorScheme', {
    group = vim.api.nvim_create_augroup('edge-volar-highlights', { clear = true }),
    callback = M.apply,
  })
end

--- Gives the colour back to the scheme: `@tag.edge` follows `@tag` again.
function M.disable()
  pcall(vim.api.nvim_del_augroup_by_name, 'edge-volar-highlights')
  applied = nil
  vim.api.nvim_set_hl(0, '@tag.edge', { link = '@tag' })
end

return M
