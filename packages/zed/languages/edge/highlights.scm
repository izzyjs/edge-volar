(comment) @comment

[
  "{{"
  "}}"
  "{{{"
  "}}}"
] @punctuation.special

; @if, @end, @each, @include ...
((tag_name) @keyword
  (#match? @keyword "^@!?[a-zA-Z_][a-zA-Z0-9_]*$"))

; component tags: @ui.button, @!layouts.app
((tag_name) @function
  (#match? @function "^@!?[a-zA-Z_][a-zA-Z0-9_]*(\\.[a-zA-Z_][a-zA-Z0-9_]*)+$"))

(tag
  [
    "("
    ")"
  ] @punctuation.bracket)
