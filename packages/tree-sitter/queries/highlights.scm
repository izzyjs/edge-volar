(comment) @comment

; {{-- @ts ... --}}: the delimiters are comment, `@ts` is the marker, the code inside is TypeScript
(ts_comment_open) @comment

(ts_marker) @tag.edge

(ts_comment
  "--}}" @comment)

[
  "{{"
  "}}"
  "{{{"
  "}}}"
] @punctuation.special

; Edge tags, all of them with the same colour: @if, @each, @end, @include ... and the components
; @ui.button, @!layouts.app ... They are tags, not keywords nor functions. `@tag.edge` falls back to `@tag`,
; and the Neovim plugin gives it a colour of its own.
[
  (tag_name)
  (component_name)
] @tag.edge

(tag
  [
    "("
    ")"
  ] @punctuation.bracket)
