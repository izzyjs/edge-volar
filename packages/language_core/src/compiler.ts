import { Tokenizer } from 'edge-lexer'
// Edge -> TypeScript virtual code. Every user expression is copied verbatim and mapped 1:1;
// the surrounding glue is generated and unmapped.
import ts from 'typescript'
import { shadowMap, transformElements } from './elements.ts'
import type { CompileContext, EdgeDiagnostic, TagDefinitions } from './types.ts'
import type { CodeInformation, CodeMapping } from '@volar/language-core'
import type { LexerLoc, TagToken, Token } from 'edge-lexer/types'

type Position = LexerLoc['start']

export const CORE_TAGS: TagDefinitions = {
  if: { block: true, seekable: true },
  elseif: { block: false, seekable: true },
  else: { block: false, seekable: false },
  unless: { block: true, seekable: true },
  each: { block: true, seekable: true },
  let: { block: false, seekable: true, noNewLine: true },
  assign: { block: false, seekable: true, noNewLine: true },
  eval: { block: false, seekable: true, noNewLine: true },
  inject: { block: false, seekable: true, noNewLine: true },
  include: { block: false, seekable: true },
  includeIf: { block: false, seekable: true },
  component: { block: true, seekable: true },
  slot: { block: true, seekable: true, noNewLine: true },
  stack: { block: false, seekable: true },
  pushTo: { block: true, seekable: true, noNewLine: true },
  pushOnceTo: { block: true, seekable: true, noNewLine: true },
  debugger: { block: false, seekable: false, noNewLine: true },
  newError: { block: false, seekable: true, noNewLine: true },
}

// hoisted `const { x } = __state`: only errors may surface here, never go-to/references (they'd point back at the template itself)
const HOIST: CodeInformation = {
  verification: true,
  completion: false,
  semantic: false,
  navigation: true,
  structure: false,
  format: false,
}

// A template is JavaScript: nothing in it can carry a type annotation, so noImplicitAny (7xxx) only adds noise
// (`sizes[size]` with `size` from $props, `(sum, ch) =>` callbacks). Real type errors still surface.
const IMPLICIT_ANY = new Set([7005, 7006, 7008, 7015, 7019, 7031, 7034, 7053])

const FULL: CodeInformation = {
  verification: { shouldReport: (_source, code) => !IMPLICIT_ANY.has(Number(code)) },
  completion: true,
  semantic: true,
  navigation: true,
  structure: true,
  format: false,
}

// directive checks: the source span is also the string the user typed, completion there comes from the server
const DIRECTIVE: CodeInformation = {
  verification: true,
  completion: false,
  semantic: true,
  navigation: true,
  structure: false,
  format: false,
}

/** `wire:click="increment"` (HTML attribute) and `'wire:click': 'increment'` (component argument) for a prefix */
export function directivePattern(prefix: string): RegExp {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  return new RegExp(`(?<![\\w-])${escaped}([a-z][\\w.-]*)['"]?\\s*[=:]\\s*(['"])([^'"]*)\\2`, 'g')
}

function lineStarts(text: string) {
  const starts = [0]

  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      starts.push(i + 1)
    }
  }

  return starts
}

interface Insert {
  at: number
  len: number
}

interface LexerError {
  code: string
  message: string
  /** Offset in the source passed to tokenize (before shadow insertions). */
  offset: number
  /** Tag name for E_UNCLOSED_TAG. */
  tag?: string
}

/** Core block tags that cannot be self-closed with `@!`. */
const CONTROL_BLOCK_TAGS = new Set(['if', 'unless', 'each', 'slot', 'pushTo', 'pushOnceTo'])

/**
 * Tokenize with recovery. edge-lexer throws on incomplete constructs, so we repair a shadow copy of the source by
 * inserting closing tokens, and keep a table of insertions to translate shadow offsets back to real offsets.
 * Every error caught along the way is preserved so the server can report it as a diagnostic.
 */
export function tokenize(source: string, tags: TagDefinitions) {
  let shadow = source
  const inserts: Insert[] = []
  const errors: LexerError[] = []
  let attempts = 0

  while (true) {
    try {
      const tokenizer = new Tokenizer(shadow, tags, {
        filename: 'a.edge',
        claimTag: (name) => tags[name] ?? null,
      })

      tokenizer.parse()

      return { tokens: tokenizer.tokens, shadow, toSource: makeToSource(inserts), repaired: attempts, errors }
    } catch (error) {
      const {
        code = 'E_SYNTAX',
        message = '',
        line = 0,
        col = 0,
      } = error as { code?: string; message?: string; line?: number; col?: number }

      const starts = lineStarts(shadow)
      const shadowOffset = Math.min(Math.max((starts[line - 1] ?? 0) + col, 0), shadow.length)
      const offset = Math.min(Math.max(makeToSource(inserts)(shadowOffset), 0), source.length)
      const tag = /^Unclosed tag (.+)$/.exec(message)?.[1]

      errors.push({ code, message, offset, ...(tag && { tag }) })

      if (++attempts > 8) {
        return { tokens: [] as Token[], shadow, toSource: makeToSource(inserts), repaired: attempts, errors }
      }

      if (/Missing token "\)"/.test(message)) {
        shadow = insertAtLineEnd(shadow, inserts, line, ')')
      } else if (/Missing token "}"/.test(message)) {
        const idx = shadow.lastIndexOf('{{')
        shadow = insertAtLineEnd(shadow, inserts, shadow.slice(0, idx).split('\n').length, '}}')
      } else if (/Unclosed tag/.test(message)) {
        inserts.push({ at: shadow.length, len: 5 })
        shadow += '\n@end'
      } else {
        return { tokens: [] as Token[], shadow, toSource: makeToSource(inserts), repaired: attempts, errors }
      }
    }
  }
}

function insertAtLineEnd(shadow: string, inserts: Insert[], line: number, str: string) {
  const starts = lineStarts(shadow)
  const end = (starts[line] ?? shadow.length + 1) - 1
  let pos = Math.min(Math.max(end, 0), shadow.length)

  if (shadow[pos - 1] === '\r') {
    pos -= 1
  }

  for (const insert of inserts) {
    if (insert.at >= pos) {
      insert.at += str.length
    }
  }

  inserts.push({ at: pos, len: str.length })

  return shadow.slice(0, pos) + str + shadow.slice(pos)
}

function makeToSource(inserts: Insert[]) {
  const sorted = [...inserts].sort((a, b) => a.at - b.at)

  return (offset: number) => {
    let delta = 0

    for (const insert of sorted) {
      if (insert.at < offset) {
        delta += insert.len
      } else {
        break
      }
    }

    return offset - delta
  }
}

function declaredNames(code: string) {
  const names = new Set<string>()
  const sf = ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true)

  const addBinding = (node: ts.BindingName) => {
    if (ts.isIdentifier(node)) {
      names.add(node.text)
    } else {
      for (const element of node.elements) {
        if (!ts.isOmittedExpression(element)) {
          addBinding(element.name)
        }
      }
    }
  }

  const walk = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) {
      addBinding(node.name)
    } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) {
      names.add(node.name.text)
    }

    ts.forEachChild(node, walk)
  }

  walk(sf)

  return { sf, names }
}

/** Free identifiers of the generated body (flat-scope approximation) -> first generated offset */
function freeIdentifiers(code: string, extraDeclared: Set<string>) {
  if (!code.trim()) {
    return new Map<string, number>()
  }

  const { sf, names } = declaredNames(code)
  const free = new Map<string, number>()

  const walk = (node: ts.Node) => {
    if (ts.isIdentifier(node)) {
      const p = node.parent

      const isRef =
        !(ts.isPropertyAccessExpression(p) && p.name === node) &&
        !(ts.isPropertyAssignment(p) && p.name === node) &&
        !(ts.isBindingElement(p) && (p.propertyName === node || p.name === node)) &&
        !(ts.isVariableDeclaration(p) && p.name === node) &&
        !(ts.isParameter(p) && p.name === node) &&
        !(ts.isFunctionDeclaration(p) && p.name === node)

      const name = node.text
      const declaredElsewhere = names.has(name) || extraDeclared.has(name) || name in globalThis
      const isFreeName = isRef && name && !declaredElsewhere && !name.startsWith('__') && !free.has(name)

      if (isFreeName) {
        free.set(name, node.getStart(sf))
      }
    }

    ts.forEachChild(node, walk)
  }

  walk(sf)

  return free
}

interface Piece {
  text: string
  src?: number
  /** set when the piece stands for that many template characters with another text (see ShadowPiece) */
  srcLength?: number
  data?: CodeInformation
}

export interface CompileResult {
  /** The generated TypeScript. */
  text: string
  mappings: CodeMapping[]
  tokens: Token[]
  /** How many closing tokens the recovery inserted. */
  repaired: number
  /** Syntax errors edge-lexer found, mapped back to offsets in the original template. */
  diagnostics: EdgeDiagnostic[]
  /** The template with every Edge construct blanked out, offsets unchanged. */
  html: string
}

export function compile(source: string, ctx: CompileContext = {}): CompileResult {
  const tags: TagDefinitions = { ...CORE_TAGS, ...ctx.tags }

  for (const tag of Object.keys(ctx.componentTags ?? {})) {
    tags[tag] = { block: true, seekable: true }
  }

  // HTML-like component elements (edge-tags...) become Edge tags first, keeping track of where each piece came from
  const elements = shadowMap(source, transformElements(source, ctx.elements ?? [], ctx.viewNames ?? new Set()))
  const { tokens, shadow, toSource: toTransformed, repaired, errors } = tokenize(elements.text, tags)
  const starts = lineStarts(shadow)
  const off = (p: Position) => elements.point(toTransformed(starts[p.line - 1] + p.col))

  const body: Piece[] = []
  const header: Piece[] = []
  const glue = (text: string) => body.push({ text })

  // a slice of the transformed text: copied pieces are mapped, generated ones are glue
  const user = (text: string, transformedOffset: number) => {
    for (const run of elements.runs(transformedOffset, text.length)) {
      body.push(run)
    }
  }

  // emit a slice of a token's jsArg, one mapped piece per line (edge-lexer strips \r and we must not drift on CRLF)
  const emit = (tk: { loc: LexerLoc }, arg: string, from = 0, to = arg.length) => {
    const base = tk.loc.start
    let idx = from

    for (const [k, ln] of arg.slice(from, to).split('\n').entries()) {
      const before = arg.slice(0, idx).split('\n')
      const line = base.line + before.length - 1
      const col = before.length === 1 ? base.col + idx : (before.at(-1) ?? '').length

      if (k > 0) {
        glue('\n')
      }

      if (ln.length) {
        user(ln, toTransformed(starts[line - 1] + col))
      }

      idx += ln.length + 1
    }
  }

  const block = (tag: TagToken) => {
    if (!tag.children.length) {
      return
    }

    glue('{\n')
    visit(tag.children)
    glue('}\n')
  }

  const visit = (list: Token[]) => {
    for (const tk of list) {
      const type = tk.type as string

      if (type.endsWith('mustache')) {
        const mustache = tk as Extract<Token, { properties: { jsArg: string }; loc: LexerLoc }>
        glue('__e(')
        emit(mustache, mustache.properties.jsArg)
        glue(');\n')
      } else if (tk.type === 'comment') {
        const m = /^\s*@ts\b/.exec(tk.value)

        if (m) {
          header.push({ text: tk.value.slice(m[0].length), src: (off(tk.loc.start) ?? 0) + m[0].length })
        }
      } else if (type === 'tag') {
        const tag = tk as TagToken
        const { name, jsArg: arg } = tag.properties

        switch (name) {
          case 'if':
          case 'unless':
            glue(name === 'if' ? 'if (' : 'if (!(')
            emit(tag, arg)
            glue(name === 'if' ? ') {\n' : ')) {\n')
            visit(tag.children)
            glue('}\n')
            break
          case 'elseif':
            glue('} else if (')
            emit(tag, arg)
            glue(') {\n')
            break
          case 'else':
            glue('} else {\n')
            break
          case 'each': {
            const m = /^(\s*)(\(?[^()]*?\)?)(\s+in\s+)([\s\S]+)$/.exec(arg)

            if (!m) {
              glue('__tag("each");\n')
              break
            }

            let binding = m[2]
            let bindingOffset = m[1].length

            if (binding.startsWith('(') && binding.endsWith(')')) {
              binding = binding.slice(1, -1)
              bindingOffset += 1
            }

            glue('for (const [')
            emit(tag, arg, bindingOffset, bindingOffset + binding.length)
            glue('] of __each(')
            emit(tag, arg, m[1].length + m[2].length + m[3].length)
            glue(')) {\n')
            visit(tag.children)
            glue('}\n')
            break
          }

          case 'let':
            glue('let ')
            emit(tag, arg)
            glue(';\n')
            break
          case 'assign':
            emit(tag, arg)
            glue(';\n')
            break
          case 'component':
            glue('__component(')
            emit(tag, arg)
            glue(');\n')
            block(tag)
            break
          case 'slot':
            glue('{ __slot(')
            emit(tag, arg)
            glue(');\n')
            visit(tag.children)
            glue('}\n')
            break
          case 'include':
          case 'includeIf':
            glue('__include(')
            emit(tag, arg)
            glue(');\n')
            break
          default: {
            const view = ctx.componentTags?.[name]

            if (view) {
              // `accordion/index.edge` is the component `accordion`
              glue(`__component(${JSON.stringify(view.replace(/\/index$/, ''))}, `)

              if (arg) {
                emit(tag, arg)
              } else {
                glue('{}')
              }

              glue(');\n')
              block(tag)
            } else {
              // a plug-in tag with a typed function gets its arguments checked; any other tag is opaque
              const call = tags[name]?.call
              glue(call ? `${call}(` : `__tag(${JSON.stringify(name)}, `)

              if (arg) {
                emit(tag, arg)
              } else if (!call) {
                glue('undefined')
              }

              glue(');\n')
              visit(tag.children)
            }
          }
        }
      }
    }
  }

  visit(tokens)

  const bodyText = body.map((p) => p.text).join('')
  const headerText = header.map((h) => h.text).join('\n')
  const headerNames = headerText.trim() ? declaredNames(headerText).names : []
  const free = freeIdentifiers(bodyText, new Set([...(ctx.globals ?? []), ...headerNames]))
  const bodyStarts: number[] = []
  let acc = 0

  for (const p of body) {
    bodyStarts.push(acc)
    acc += p.text.length
  }

  const srcOfBodyOffset = (g: number) => {
    for (const [i, p] of body.entries()) {
      if (p.src !== undefined && g >= bodyStarts[i] && g < bodyStarts[i] + p.text.length) {
        return p.src + Math.min(g - bodyStarts[i], p.srcLength ?? p.text.length)
      }
    }

    return undefined
  }

  const pieces: Piece[] = []
  const push = (text: string, src?: number, data?: CodeInformation) => pieces.push({ text, src, data })
  push('export {};\n')

  for (const h of header) {
    push(h.text, h.src)
    push('\n')
  }

  // `{{-- @ts export interface Props {...} --}}`: the template declares its own state (unless a plug-in already typed it)
  const ownProps = !ctx.stateType && /\bexport\s+(?:interface|type)\s+Props\b/.test(headerText)
  const stateType = ctx.stateType ?? (ownProps ? 'Props' : 'Record<string, any>')
  const strict = ctx.strictState || ownProps

  push(`export async function __render(__state: ${stateType}) {\n`)

  if (ownProps && ctx.component) {
    push('const $props = __props(__state);\n')
  }

  // one destructuring for every name: TypeScript narrows names destructured together, so a Props union like
  // `{ failed: true; rows: null } | { failed: false; rows: Row[] }` narrows `rows` under `@if(!failed)`
  if (free.size > 0) {
    push('const { ')

    for (const [i, [name, generatedOffset]] of [...free].entries()) {
      push(i ? ', ' : '')
      push(name, srcOfBodyOffset(generatedOffset), HOIST)
    }

    push(' } = ')
    push(strict ? '__state' : '__loose(__state)')
    push(';\n')
  }

  pieces.push(...body)

  // A directive whose value names a state member (Livewire's wire:click, wire:model...): the member must exist, and
  // be a method where the directive calls one. Mapped onto the name inside the quotes, so errors, hover and
  // Ctrl+click land on it.
  if (ctx.strictState) {
    for (const set of ctx.directives ?? []) {
      for (const m of source.matchAll(directivePattern(set.prefix))) {
        const target = set.target(m[1])
        const name = target && /^\s*([A-Za-z_]\w*)\s*(?:\(|\.|$)/.exec(m[3])?.[1]

        // `$refresh`, `{{ dynamic }}`, empty: nothing to check
        if (!name) {
          continue
        }

        const at = m.index + m[0].length - 1 - m[3].length + m[3].indexOf(name)

        // the error must start on the mapped name, or Volar drops it: `__methods(__state).name`, not `__methods(__state.name)`
        push(target === 'methods' ? '__methods(__state).' : '__state.')
        push(name, at, DIRECTIVE)
        push(';\n')
      }
    }
  }

  push('}\n')

  let text = ''
  const mappings: CodeMapping[] = []

  for (const p of pieces) {
    if (p.src !== undefined) {
      mappings.push({
        sourceOffsets: [p.src],
        generatedOffsets: [text.length],
        lengths: [p.srcLength ?? p.text.length],
        ...(p.srcLength !== undefined && { generatedLengths: [p.text.length] }),
        data: p.data ?? FULL,
      })
    }

    text += p.text
  }

  // a tag whose `@` the element transform generated is not in the template: its element stays plain HTML
  const inTemplate = (p: Position) => {
    const at = shadow.lastIndexOf('@', starts[p.line - 1] + p.col)

    return at >= 0 && elements.point(toTransformed(at)) !== undefined
  }

  const diagnostics: EdgeDiagnostic[] = []
  const seen = new Set<string>()

  for (const err of errors) {
    let start: number
    let end: number
    let message = err.message

    if (err.tag) {
      const atTransformed = elements.text.lastIndexOf('@', err.offset)
      const srcAt = atTransformed >= 0 ? elements.point(atTransformed) : undefined

      if (srcAt !== undefined) {
        start = srcAt
        end = Math.min(source.length, srcAt + 1 + err.tag.length)
      } else {
        const mapped = elements.point(err.offset) ?? Math.min(err.offset, source.length)
        start = Math.min(mapped, source.length)
        end = Math.min(source.length, start + 1)
      }

      message = CONTROL_BLOCK_TAGS.has(err.tag)
        ? `Unclosed tag "@${err.tag}": missing @end`
        : `Unclosed tag "@${err.tag}": add @end or use @!${err.tag}`
    } else {
      const mapped = elements.point(err.offset) ?? Math.min(err.offset, source.length)
      start = Math.min(Math.max(mapped, 0), source.length)
      end = Math.min(source.length, start + 1)

      if (start === end && start > 0) {
        start -= 1
      }
    }

    const key = `${err.code}:${start}`

    if (!seen.has(key)) {
      seen.add(key)
      diagnostics.push({ code: err.code, message, start, end })
    }
  }

  for (const h of header) {
    if (h.src === undefined) {
      continue
    }

    for (const found of codeInTsBlock(h.text)) {
      diagnostics.push({
        code: 'E_TS_BLOCK_CODE',
        message: found.message,
        start: h.src + found.start,
        end: h.src + found.end,
      })
    }
  }

  return { text, mappings, tokens, repaired, diagnostics, html: blankHtml(source, tokens, off, inTemplate) }
}

/** Statements of a `{{-- @ts --}}` block that are type definitions, whatever their modifiers. */
const TYPE_DEFINITIONS = new Set([
  ts.SyntaxKind.ImportDeclaration,
  ts.SyntaxKind.InterfaceDeclaration,
  ts.SyntaxKind.TypeAliasDeclaration,
  ts.SyntaxKind.ExportDeclaration,
  ts.SyntaxKind.EmptyStatement,
])

/** `declare const $props: Props`, `declare function`, `declare module`: ambient, so there is no code to run. */
function isDeclared(node: ts.Statement) {
  return ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)
}

function variableKeyword(node: ts.VariableStatement) {
  const flags = node.declarationList.flags

  if (flags & ts.NodeFlags.Const) {
    return 'const'
  }

  return flags & ts.NodeFlags.Let ? 'let' : 'var'
}

/** What to call a statement that is code, in the message. */
function describeCode(node: ts.Statement) {
  if (ts.isVariableStatement(node)) {
    return `"${variableKeyword(node)}"`
  }

  if (ts.isFunctionDeclaration(node)) {
    return 'A function'
  }

  if (ts.isClassDeclaration(node)) {
    return 'A class'
  }

  if (ts.isEnumDeclaration(node)) {
    return 'An enum'
  }

  if (ts.isModuleDeclaration(node)) {
    return 'A namespace'
  }

  return ts.isExpressionStatement(node) ? 'An expression' : 'A statement'
}

/**
 * What a `{{-- @ts --}}` block may hold: type definitions, so the imports they need, `interface`, `type` and `declare`.
 * The block is not a place for code: it is copied as is into the generated module of the view, and a `const` there
 * would be code of the template that nothing runs. Returns every statement that is not a type definition.
 */
function codeInTsBlock(text: string): { start: number; end: number; message: string }[] {
  const sf = ts.createSourceFile('ts_block.ts', text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS)
  const found: { start: number; end: number; message: string }[] = []

  for (const node of sf.statements) {
    if (TYPE_DEFINITIONS.has(node.kind) || isDeclared(node)) {
      continue
    }

    found.push({
      start: node.getStart(sf),
      end: node.getEnd(),
      message: `${describeCode(node)} does not belong in a @ts block, which only holds type definitions: use interface, type, import or declare`,
    })
  }

  return found
}

/**
 * HTML view of the template: every Edge construct is replaced by spaces of the same length (newlines kept),
 * so offsets are identical to the source (1:1).
 */
export function blankHtml(
  source: string,
  tokens: Token[],
  off: (p: Position) => number | undefined,
  inTemplate: (p: Position) => boolean = () => true,
) {
  const ranges: [number, number][] = []

  const walk = (list: Token[]) => {
    for (const tk of list) {
      const type = tk.type as string

      if (type === 'tag') {
        const tag = tk as TagToken

        const a = off(tag.loc.start)
        const b = off(tag.loc.end)

        // a tag the element transform generated has no `@...` in the template: the element stays plain HTML
        const written = a !== undefined && b !== undefined && inTemplate(tag.loc.start)
        const hasArguments = tag.loc.end.line !== tag.loc.start.line || tag.loc.end.col !== tag.loc.start.col

        if (written && hasArguments) {
          const at = source.lastIndexOf('@', a)
          ranges.push([at < 0 ? a : at, b])
        }

        walk(tag.children)
      } else if (tk.type === 'comment' || type.endsWith('mustache')) {
        const { loc } = tk as { loc: LexerLoc }
        const a = off(loc.start)
        const b = off(loc.end)
        // `{{--`, `{{{` or `{{` before the token's start
        const OPENING: Record<string, number> = { comment: 4, s__mustache: 3 }
        const opening = OPENING[type] ?? 2

        if (a !== undefined && b !== undefined) {
          ranges.push([a - opening, b])
        }
      }
    }
  }

  walk(tokens)
  const re = /^[ \t]*(@(?:end|else)\b)/gm

  for (let m; (m = re.exec(source));) {
    ranges.push([m.index + m[0].length - m[1].length, m.index + m[0].length])
  }

  const chars = source.split('')

  for (const [a, b] of ranges) {
    for (let i = Math.max(a, 0); i < Math.min(b, chars.length); i++) {
      if (chars[i] !== '\n' && chars[i] !== '\r') {
        chars[i] = ' '
      }
    }
  }

  return chars.join('')
}
