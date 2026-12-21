(comment) @comment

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
