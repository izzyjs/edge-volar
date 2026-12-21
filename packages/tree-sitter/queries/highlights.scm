(comment) @comment

; {{-- @ts ... --}}: the delimiters are comment, `@ts` is the marker, the code inside is TypeScript
(ts_comment_open) @comment

(ts_marker) @tag

(ts_comment
  "--}}" @comment)

[
  "{{"
  "}}"
  "{{{"
  "}}}"
] @punctuation.special

; Edge tags, all of them with the same colour: @if, @each, @end, @include ... and the components
; @ui.button, @!layouts.app ... They are tags, not keywords nor functions.
[
  (tag_name)
  (component_name)
] @tag

(tag
  [
    "("
    ")"
  ] @punctuation.bracket)
