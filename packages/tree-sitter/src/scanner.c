#include "tree_sitter/parser.h"

#include <stdbool.h>
#include <stdint.h>

/*
 * External scanner for Edge: the JavaScript between `{{ }}`, `{{{ }}}` and `@tag( )`. It reads up to the closing
 * delimiter, skipping over strings, template literals, comments and nested brackets, so that `}}` or `)` inside
 * them do not end the token.
 */

enum TokenType {
  EXPRESSION,
  RAW_EXPRESSION,
  TAG_ARGUMENTS,
  TS_COMMENT_OPEN,
  TS_CODE,
};

void *tree_sitter_edge_external_scanner_create(void) { return NULL; }
void tree_sitter_edge_external_scanner_destroy(void *payload) { (void)payload; }
unsigned tree_sitter_edge_external_scanner_serialize(void *payload, char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}
void tree_sitter_edge_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  (void)payload;
  (void)buffer;
  (void)length;
}

static void advance(TSLexer *lexer) { lexer->advance(lexer, false); }

static void skip_quoted(TSLexer *lexer, int32_t quote) {
  advance(lexer);
  while (!lexer->eof(lexer)) {
    if (lexer->lookahead == '\\') {
      advance(lexer);
      if (!lexer->eof(lexer)) advance(lexer);
      continue;
    }
    if (lexer->lookahead == quote) {
      advance(lexer);
      return;
    }
    if (lexer->lookahead == '\n' && quote != '`') return;
    advance(lexer);
  }
}

static void skip_template(TSLexer *lexer);

/* Consumes a `${ ... }` placeholder of a template literal; the lexer is on `$`. */
static void skip_placeholder(TSLexer *lexer) {
  advance(lexer);
  advance(lexer);
  int depth = 1;
  while (!lexer->eof(lexer) && depth > 0) {
    int32_t c = lexer->lookahead;
    if (c == '\'' || c == '"') {
      skip_quoted(lexer, c);
    } else if (c == '`') {
      skip_template(lexer);
    } else {
      if (c == '{') depth++;
      if (c == '}') depth--;
      advance(lexer);
    }
  }
}

static void skip_template(TSLexer *lexer) {
  advance(lexer);
  while (!lexer->eof(lexer)) {
    int32_t c = lexer->lookahead;
    if (c == '\\') {
      advance(lexer);
      if (!lexer->eof(lexer)) advance(lexer);
    } else if (c == '`') {
      advance(lexer);
      return;
    } else if (c == '$') {
      advance(lexer);
      if (lexer->lookahead == '{') {
        /* already past `$`: rewind is impossible, so walk the placeholder by hand */
        advance(lexer);
        int depth = 1;
        while (!lexer->eof(lexer) && depth > 0) {
          int32_t d = lexer->lookahead;
          if (d == '\'' || d == '"') {
            skip_quoted(lexer, d);
          } else if (d == '`') {
            skip_template(lexer);
          } else {
            if (d == '{') depth++;
            if (d == '}') depth--;
            advance(lexer);
          }
        }
      }
    } else {
      advance(lexer);
    }
  }
}

/* `closer` is 1 for `)`, 2 for `}}`, 3 for `}}}`. Returns true when it consumed at least one character. */
static bool scan_balanced(TSLexer *lexer, int closer) {
  bool any = false;
  int depth = 0;

  lexer->mark_end(lexer);

  while (!lexer->eof(lexer)) {
    int32_t c = lexer->lookahead;

    if (depth == 0) {
      if (closer == 1 && c == ')') break;
      if (closer >= 2 && c == '}') {
        /* `}}` ends it; so does `}}}` for raw output. */
        lexer->mark_end(lexer);
        advance(lexer);
        if (lexer->lookahead == '}') {
          if (closer == 2) break;
          advance(lexer);
          if (lexer->lookahead == '}') break;
          any = true;
          lexer->mark_end(lexer);
          continue;
        }
        any = true;
        lexer->mark_end(lexer);
        continue;
      }
    }

    if (c == '\'' || c == '"') {
      skip_quoted(lexer, c);
    } else if (c == '`') {
      skip_template(lexer);
    } else if (c == '\\') {
      /* escapes inside regular expression literals, e.g. /\/(a|b)\// */
      advance(lexer);
      if (!lexer->eof(lexer)) advance(lexer);
    } else if (c == '/') {
      advance(lexer);
      if (lexer->lookahead == '/') {
        while (!lexer->eof(lexer) && lexer->lookahead != '\n') advance(lexer);
      } else if (lexer->lookahead == '*') {
        advance(lexer);
        while (!lexer->eof(lexer)) {
          int32_t d = lexer->lookahead;
          advance(lexer);
          if (d == '*' && lexer->lookahead == '/') {
            advance(lexer);
            break;
          }
        }
      }
    } else {
      if (c == '(' || c == '[' || c == '{') depth++;
      if ((c == ')' || c == ']' || c == '}') && depth > 0) depth--;
      advance(lexer);
    }

    any = true;
    lexer->mark_end(lexer);
  }

  return any;
}


static bool is_space(int32_t c) { return c == ' ' || c == '\t' || c == '\n' || c == '\r'; }

/* `{{--` followed by `@ts` and a whitespace: the token is only the `{{--`. Anything else is a plain comment. */
static bool scan_ts_comment_open(TSLexer *lexer) {
  const char *open = "{{--";
  for (int i = 0; i < 4; i++) {
    if (lexer->lookahead != open[i]) return false;
    advance(lexer);
  }
  lexer->mark_end(lexer);
  while (is_space(lexer->lookahead)) advance(lexer);
  if (lexer->lookahead != '@') return false;
  advance(lexer);
  if (lexer->lookahead != 't') return false;
  advance(lexer);
  if (lexer->lookahead != 's') return false;
  advance(lexer);
  return is_space(lexer->lookahead);
}

/* The code of a `@ts` block: everything up to the closing `--}}`, which is not part of the token. */
static bool scan_ts_code(TSLexer *lexer) {
  bool any = false;
  lexer->mark_end(lexer);

  while (!lexer->eof(lexer)) {
    if (lexer->lookahead == '-') {
      lexer->mark_end(lexer);
      advance(lexer);
      if (lexer->lookahead == '-') {
        advance(lexer);
        if (lexer->lookahead == '}') {
          advance(lexer);
          if (lexer->lookahead == '}') return any;
        }
      }
      any = true;
      lexer->mark_end(lexer);
      continue;
    }
    advance(lexer);
    any = true;
    lexer->mark_end(lexer);
  }

  return any;
}

bool tree_sitter_edge_external_scanner_scan(void *payload, TSLexer *lexer, const bool *valid_symbols) {
  (void)payload;

  if (valid_symbols[TS_CODE]) {
    lexer->result_symbol = TS_CODE;
    return scan_ts_code(lexer);
  }
  if (valid_symbols[TS_COMMENT_OPEN] && lexer->lookahead == '{') {
    lexer->result_symbol = TS_COMMENT_OPEN;
    if (scan_ts_comment_open(lexer)) return true;
    return false;
  }
  if (valid_symbols[EXPRESSION]) {
    lexer->result_symbol = EXPRESSION;
    return scan_balanced(lexer, 2);
  }
  if (valid_symbols[RAW_EXPRESSION]) {
    lexer->result_symbol = RAW_EXPRESSION;
    return scan_balanced(lexer, 3);
  }
  if (valid_symbols[TAG_ARGUMENTS]) {
    lexer->result_symbol = TAG_ARGUMENTS;
    return scan_balanced(lexer, 1);
  }

  return false;
}
