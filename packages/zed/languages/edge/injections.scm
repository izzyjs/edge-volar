; Everything that is not Edge is HTML. One combined tree, so a tag opened in one piece of content can close in
; another one after an @if/@each.
((content) @injection.content
  (#set! injection.language "html")
  (#set! injection.combined))

; The JavaScript inside {{ }}, {{{ }}} and @tag( ).
((expression) @injection.content
  (#set! injection.language "typescript"))

((raw_expression) @injection.content
  (#set! injection.language "typescript"))

((tag_arguments) @injection.content
  (#set! injection.language "typescript"))

; The TypeScript of a `{{-- @ts ... --}}` block.
((ts_code) @injection.content
  (#set! injection.language "typescript"))
