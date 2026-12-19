// HTML-like component elements (`<x-button :tone="variant" />`, `<ui::card>`, `<livewire:counter />`), as libraries
// such as @izzyjs/edge-tags turn them into Edge tags before edge.js reads a template. The same transform runs here,
// but every piece of it remembers where it came from: attribute expressions, quoted values, prop names and the
// element name map back to the template, so errors, hover and completion land on what the user wrote.
import type { ElementSyntax } from './types.ts'

/**
 * A piece of the transformed template. `src` set and `srcLength` unset: copied verbatim from the template at `src`.
 * Both set: stands for `srcLength` characters of the template at `src` with a different text (`menu.item` written
 * as `menu/item`). Neither: generated.
 */
export interface ShadowPiece {
  text: string
  src?: number
  srcLength?: number
}

interface Occurrence {
  start: number
  end: number
  kind: 'open' | 'self' | 'close' | 'slot-open' | 'slot-close'
  /** what pairs an opening and a closing element: the element name as written after `<` */
  key: string
  syntax?: ElementSyntax
  name?: string
  nameAt?: number
  disk?: string
  attrs?: string
  attrsAt?: number
}

const NAME = '[a-zA-Z0-9.-]+'
const DISK = '[a-zA-Z0-9_-]+'
const ATTRIBUTE = /([:@])?([a-zA-Z0-9\-:.]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^'"=<>\s]+))/g
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function findOccurrences(source: string, syntaxes: ElementSyntax[]): Occurrence[] {
  const found: Occurrence[] = []

  for (const syntax of syntaxes) {
    const prefix = escapeRegExp(syntax.prefix)
    const disk = syntax.disks ? `(?:(${DISK})::)?` : '()'
    // `<x-name`, `<x-disk::name` and, with disks, the bare `<disk::name`
    const head = syntax.disks ? `(?:${prefix}${disk}(${NAME})|(${DISK})::(${NAME}))` : `(?:${prefix}()(${NAME})()())`

    for (const m of source.matchAll(new RegExp(`<${head}((?:\\s[^<>]*?)?)(\\/?)>`, 'g'))) {
      const [all, prefixedDisk, prefixedName, bareDisk, bareName, attrs, selfClosing] = m
      const name = prefixedName ?? bareName

      // `<x-ui::button` is the prefixed form, not the disk `x-ui`
      if (bareDisk?.startsWith(syntax.prefix) || (syntax.slot && name === syntax.slot.slice(syntax.prefix.length))) {
        continue
      }

      found.push({
        start: m.index,
        end: m.index + all.length,
        kind: selfClosing ? 'self' : 'open',
        key: all.slice(1, 1 + all.slice(1).search(/[\s/>]/)),
        syntax,
        name,
        nameAt:
          m.index +
          1 +
          (bareDisk ? bareDisk.length + 2 : syntax.prefix.length + (prefixedDisk ? prefixedDisk.length + 2 : 0)),
        disk: prefixedDisk ?? bareDisk,
        attrs,
        attrsAt: m.index + all.length - attrs.length - selfClosing.length - 1,
      })
    }

    const closing = syntax.disks ? `${prefix}(?:${DISK}::)?${NAME}|${DISK}::${NAME}` : `${prefix}${NAME}`

    for (const m of source.matchAll(new RegExp(`</(${closing})\\s*>`, 'g'))) {
      if (m[1] !== syntax.slot) {
        found.push({ start: m.index, end: m.index + m[0].length, kind: 'close', key: m[1] })
      }
    }

    if (syntax.slot) {
      const slot = escapeRegExp(syntax.slot)

      for (const m of source.matchAll(new RegExp(`<${slot}(?::(${DISK})|\\s+name=["'](${DISK})["']\\s*)>`, 'g'))) {
        const name = m[1] ?? m[2]
        found.push({
          start: m.index,
          end: m.index + m[0].length,
          kind: 'slot-open',
          key: m[1] ? `${syntax.slot}:${name}` : syntax.slot,
          name,
          nameAt: m.index + m[0].indexOf(name, syntax.slot.length + 1),
        })
      }

      for (const m of source.matchAll(new RegExp(`</(${slot}(?::${DISK})?)>`, 'g'))) {
        found.push({ start: m.index, end: m.index + m[0].length, kind: 'slot-close', key: m[1] })
      }
    }
  }

  return found.sort((a, b) => a.start - b.start)
}

/** Openings and closings that match each other (by name, innermost first); unmatched ones stay plain HTML. */
function paired(occurrences: Occurrence[]): Occurrence[] {
  const kept = new Set<Occurrence>()
  const stack: Occurrence[] = []

  for (const o of occurrences) {
    if (o.kind === 'self') {
      kept.add(o)
    } else if (o.kind === 'open' || o.kind === 'slot-open') {
      stack.push(o)
    } else {
      const i = stack.findLastIndex((open) => open.key === o.key)

      if (i < 0) {
        continue
      }

      kept.add(stack[i])
      kept.add(o)
      stack.splice(i)
    }
  }

  return occurrences.filter((o) => kept.has(o))
}

/** `menu.item` -> the view edge.js would load: `menu/item`, `components/menu/item`, `menu/item/index`... */
export function viewPath(name: string, disk: string | undefined, viewNames: ReadonlySet<string>) {
  const path = name.split('.').join('/')

  if (disk) {
    return { before: `${disk}::`, path, after: '' }
  }

  const candidates = [
    { before: '', path, after: '' },
    { before: 'components/', path, after: '' },
    { before: '', path, after: '/index' },
    { before: 'components/', path, after: '/index' },
  ]

  return candidates.find((c) => viewNames.has(`${c.before}${c.path}${c.after}`)) ?? candidates[0]
}

function camelCase(key: string, verbatim: string[]) {
  return verbatim.some((prefix) => key.startsWith(prefix))
    ? key
    : key.replace(/:([a-z])/g, (_, c: string) => c.toUpperCase())
}

/** `{ tone: variant, 'wire:click': 'save', label: `Hi ${name}`, disabled: true }`, mapped piece by piece */
function propsObject(attrs: string, at: number, syntax: ElementSyntax): ShadowPiece[] {
  const verbatim = syntax.verbatim ?? []
  const props: { start: number; pieces: ShadowPiece[] }[] = []
  let rest = attrs

  const key = (raw: string, src: number): ShadowPiece[] => {
    const written = camelCase(raw, verbatim)

    if (written !== raw) {
      return [{ text: written, src, srcLength: raw.length }]
    }

    // a quoted key stands for the attribute name as a whole: errors on it start on the quote
    return IDENTIFIER.test(raw) ? [{ text: raw, src }] : [{ text: `'${raw}'`, src, srcLength: raw.length }]
  }

  for (const m of attrs.matchAll(ATTRIBUTE)) {
    const [all, sigil, name, doubleQuoted, singleQuoted, unquoted] = m
    const start = at + m.index
    const keyAt = start + (sigil === ':' ? 1 : 0)
    const value = doubleQuoted ?? singleQuoted ?? unquoted
    const valueAt = start + all.length - value.length - (unquoted === undefined ? 1 : 0)
    const pieces = [...key(sigil === '@' ? `@${name}` : name, keyAt), { text: ': ' }]

    if (sigil === ':') {
      pieces.push(value.trim() ? { text: value, src: valueAt } : { text: 'undefined' })
    } else if (/\{\{/.test(value)) {
      // `label="Hi {{ name }}"` -> `Hi ${name}`, the expression mapped
      // the backticks stand for the attribute's quotes, so an error on the whole value starts on the template
      pieces.push({ text: '`', src: valueAt - 1, srcLength: 1 })
      let last = 0

      for (const e of value.matchAll(/\{\{\s*([\s\S]+?)\s*\}\}/g)) {
        pieces.push({ text: value.slice(last, e.index).replace(/[`\\]|\$\{/g, '\\$&') }, { text: '${' })
        pieces.push({ text: e[1], src: valueAt + e.index + e[0].indexOf(e[1]) }, { text: '}' })
        last = e.index + e[0].length
      }

      pieces.push(
        { text: value.slice(last).replace(/[`\\]|\$\{/g, '\\$&') },
        { text: '`', src: valueAt + value.length, srcLength: 1 },
      )
    } else if (unquoted !== undefined || /[\n\\]/.test(value)) {
      pieces.push({ text: JSON.stringify(value), src: valueAt, srcLength: value.length })
    } else {
      // the quotes as written: `"xl"` stays `"xl"`, so a wrong value is reported on it
      pieces.push({ text: all.slice(-value.length - 2), src: valueAt - 1 })
    }

    props.push({ start, pieces })
    rest = rest.slice(0, m.index) + ' '.repeat(all.length) + rest.slice(m.index + all.length)
  }

  // bare attributes: `disabled` -> `disabled: true`
  for (const m of rest.matchAll(/\S+/g)) {
    props.push({ start: at + m.index, pieces: [...key(m[0], at + m.index), { text: ': true' }] })
  }

  if (!props.length) {
    return [{ text: '{}' }]
  }

  const out: ShadowPiece[] = [{ text: '{ ' }]

  for (const [i, p] of props.sort((a, b) => a.start - b.start).entries()) {
    if (i) {
      out.push({ text: ', ' })
    }

    out.push(...p.pieces)
  }

  out.push({ text: ' }' })

  return out
}

/**
 * The template with its component elements turned into Edge tags, as pieces, or undefined when it has none.
 * @param viewNames views that exist, as view.render() names them, to resolve `<x-button>` like edge.js does
 */
export function transformElements(
  source: string,
  syntaxes: ElementSyntax[],
  viewNames: ReadonlySet<string>,
): ShadowPiece[] | undefined {
  if (!syntaxes.length || !source.includes('<')) {
    return undefined
  }

  const occurrences = paired(findOccurrences(source, syntaxes))

  if (!occurrences.length) {
    return undefined
  }

  const pieces: ShadowPiece[] = []
  let last = 0

  // Edge tags must start a line and own it: break before an element that follows text on its line, and after one
  // that text follows (`~` trims that newline at render time, as edge-tags does)
  const breakBefore = (o: Occurrence) => {
    const lineStart = source.lastIndexOf('\n', o.start - 1) + 1

    return source.slice(Math.max(lineStart, last), o.start).trim() ? '\n' : ''
  }

  // a block's body starts on its own line
  const lineAfterOpening = (o: Occurrence) => (source[o.end] === '\n' ? '' : '\n')

  const breakAfter = (o: Occurrence) => {
    const after = source.slice(o.end)

    return after.trim() === '' || after.startsWith('\n') ? '' : '~\n'
  }

  for (const o of occurrences) {
    if (o.start < last) {
      continue
    }

    pieces.push({ text: source.slice(last, o.start), src: last })
    const { name = '', syntax } = o

    if (o.kind === 'close' || o.kind === 'slot-close') {
      pieces.push({ text: `${source[o.start - 1] === '\n' ? '' : '\n'}@end${breakAfter(o)}` })
    } else if (o.kind === 'slot-open') {
      pieces.push({ text: `${breakBefore(o)}@slot('` }, { text: name, src: o.nameAt }, { text: "')" })
      pieces.push({ text: lineAfterOpening(o) })
    } else if (syntax) {
      const bang = o.kind === 'self' ? '!' : ''
      pieces.push({ text: `${breakBefore(o)}@${bang}${syntax.tag}(` })

      // the quoted name stands for the element name, so an error on it (no such component) lands on the template
      const view = syntax.name === 'view' ? viewPath(name, o.disk, viewNames) : undefined
      // `menu/index.edge` is the component `menu`, as for component tags (edge.js loads either)
      const argument = view ? `${view.before}${view.path}` : name
      pieces.push({ text: `'${argument}'`, src: o.nameAt, srcLength: name.length })
      pieces.push({ text: ', ' }, ...propsObject(o.attrs ?? '', o.attrsAt ?? o.end, syntax), { text: ')' })
      pieces.push({ text: o.kind === 'self' ? breakAfter(o) : lineAfterOpening(o) })
    }

    last = o.end
  }

  pieces.push({ text: source.slice(last), src: last })

  return pieces.filter((p) => p.text.length)
}

/** Offsets between the transformed text and the template. */
export function shadowMap(source: string, pieces: ShadowPiece[] = [{ text: source, src: 0 }]) {
  const starts: number[] = []
  let text = ''

  for (const p of pieces) {
    starts.push(text.length)
    text += p.text
  }

  const at = (offset: number) => {
    let lo = 0
    let hi = pieces.length - 1

    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1

      if (starts[mid] <= offset) {
        lo = mid
      } else {
        hi = mid - 1
      }
    }

    return lo
  }

  return {
    text,
    /** template offset of a transformed offset, undefined inside generated text */
    point(offset: number): number | undefined {
      const i = at(offset)
      const p = pieces[i]

      if (p?.src === undefined) {
        return undefined
      }

      const delta = offset - starts[i]

      return p.src + (p.srcLength === undefined ? delta : Math.min(delta, p.srcLength))
    },
    /** the transformed text [offset, offset + length) cut where its origin changes */
    runs(offset: number, length: number): ShadowPiece[] {
      const out: ShadowPiece[] = []

      for (let i = at(offset); i < pieces.length && starts[i] < offset + length; i++) {
        const p = pieces[i]
        const from = Math.max(offset, starts[i])
        const to = Math.min(offset + length, starts[i] + p.text.length)
        const slice = p.text.slice(from - starts[i], to - starts[i])

        if (p.src === undefined) {
          out.push({ text: slice })
        } else if (p.srcLength === undefined) {
          out.push({ text: slice, src: p.src + from - starts[i] })
        } else if (slice.length === p.text.length) {
          out.push(p)
        } else {
          out.push({ text: slice })
        }
      }

      return out
    },
  }
}
