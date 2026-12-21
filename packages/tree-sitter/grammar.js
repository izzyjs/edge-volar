/**
 * Tree-sitter grammar for Edge templates (https://edgejs.dev).
 *
 * Like tree-sitter-embedded-template (ERB/EJS), the grammar only knows the Edge constructs. Everything else is
 * `content`, which queries/injections.scm hands to the HTML parser, and the JavaScript inside `{{ }}` and
 * `@tag( )` is handed to the TypeScript parser.
 */
module.exports = grammar({
  name: 'edge',

  // Whitespace is significant: it belongs to `content` and to the expressions.
  extras: () => [],

  externals: ($) => [$.expression, $.raw_expression, $.tag_arguments],

  rules: {
    template: ($) => repeat($._node),

    _node: ($) => choice($.comment, $.raw_output, $.output, $.tag, $.content, alias($._lone_brace, $.content)),

    // {{-- ... --}}
    comment: () => token(seq('{{--', /([^-]|-[^-]|--[^}])*/, '--}}')),

    // {{{ raw }}}
    raw_output: ($) => seq('{{{', optional($.raw_expression), '}}}'),

    // {{ expression }}
    output: ($) => seq('{{', optional($.expression), '}}'),

    // @if(cond), @end, @!ui.button({ ... }), @ui.dropdown.item(...)
    tag: ($) =>
      seq(choice($.tag_name, $.component_name), optional(seq(token.immediate('('), optional($.tag_arguments), ')'))),

    // @if, @each, @include, @end, @!svg
    tag_name: () => token(seq('@', optional('!'), /[a-zA-Z_][a-zA-Z0-9_]*/)),

    // @ui.button, @!layouts.app: a component, so the name has a dot
    component_name: () =>
      token(seq('@', optional('!'), /[a-zA-Z_][a-zA-Z0-9_]*/, repeat1(seq('.', /[a-zA-Z_][a-zA-Z0-9_]*/)))),

    // A `{` that does not open `{{`, e.g. in `{@if` or at the very end.
    _lone_brace: () => token(prec(-2, '{')),

    // Anything else. `@@tag`, `\{{ x }}` and `name@host` are text, not Edge.
    content: () =>
      token(
        prec(
          -1,
          repeat1(
            choice(
              /[^{@\\]/,
              /\{[^{@\\]/,
              /\{@@/,
              /\{@[^a-zA-Z_!@]/,
              /\{\\[^{]/,
              '@@',
              /@[^a-zA-Z_!@]/,
              /\\\{\{/,
              /\\[^{]/,
              '\\',
              /[a-zA-Z0-9_.+-]@/,
            ),
          ),
        ),
      ),
  },
})
