(comment) @comment

; {{-- @ts ... --}}: the delimiters are comment, `@ts` is the marker, the code inside is TypeScript
(ts_comment_open) @comment

(ts_marker) @keyword

(ts_comment
  "--}}" @comment)

[
  "{{"
  "}}"
  "{{{"
  "}}}"
] @punctuation.special

; @if, @each, @include, @end ...
(tag_name) @keyword

; @ui.button, @!layouts.app ...
(component_name) @function

(tag
  [
    "("
    ")"
  ] @punctuation.bracket)
