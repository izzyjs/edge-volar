import { test } from '@japa/runner'
import { compile, tokenize, CORE_TAGS } from '../index.ts'

test.group('compile', () => {
  test('maps every user expression 1:1 (source text equals generated text)', ({ assert }) => {
    const sources = [
      '<p>{{ count }}</p>\n<p>{{ items[0].name }}</p>\n',
      '@if(maybe)\n  {{ maybe.toUpperCase() }}\n@end\n',
      '@each((item, i) in items)\n  {{ item.name }} {{ i.toFixed() }}\n@end\n',
      "@component('ui/button', {\r\n  tone: 'primary',\r\n  size: 'xl'\r\n})\r\n@end\r\n",
      '{{-- @ts\n  export interface Props { tone?: string }\n--}}\n{{ tone }}\n',
    ]

    for (const source of sources) {
      const gen = compile(source)

      for (const m of gen.mappings) {
        const [src, out, len] = [m.sourceOffsets[0], m.generatedOffsets[0], m.lengths[0]]
        assert.equal(gen.text.slice(out, out + len), source.slice(src, src + len))
      }
    }
  })

  test('recovers from an unclosed construct and records the diagnostic', ({ assert }) => {
    const { repaired, errors } = tokenize('<p>{{ items.\n</p>\n', CORE_TAGS)
    assert.isAbove(repaired, 0)
    assert.lengthOf(errors, 1)
    assert.equal(errors[0].code, 'E_UNCLOSED_CURLY_BRACE')
  })

  test('reports unclosed block tags with exact range and self-close hint when applicable', ({ assert }) => {
    const src = '<div>\n  @ui.button({ tone: "primary" })\n    Click\n</div>\n'
    const gen = compile(src, { componentTags: { 'ui.button': 'components/ui/button' } })
    assert.lengthOf(gen.diagnostics, 1)
    assert.equal(gen.diagnostics[0].code, 'E_UNCLOSED_TAG')
    assert.equal(src.slice(gen.diagnostics[0].start, gen.diagnostics[0].end), '@ui.button')
    assert.include(gen.diagnostics[0].message, '@!ui.button')

    const selfClosed = compile('<div>\n  @!ui.button({ tone: "primary" })\n</div>\n', {
      componentTags: { 'ui.button': 'components/ui/button' },
    })

    assert.lengthOf(selfClosed.diagnostics, 0)

    const control = compile('@if(ok)\n  <p>hi</p>\n')
    assert.lengthOf(control.diagnostics, 1)
    assert.equal(control.diagnostics[0].code, 'E_UNCLOSED_TAG')
    assert.include(control.diagnostics[0].message, 'missing @end')
    assert.notInclude(control.diagnostics[0].message, '@!if')
  })

  test('types the state from an @ts Props block', ({ assert }) => {
    const gen = compile('{{-- @ts\n  export interface Props { title: string }\n--}}\n{{ title }}\n')
    assert.include(gen.text, '__render(__state: Props)')
    assert.include(gen.text, 'const { title } = __state;')
  })

  test('a component tag becomes a __component call on its view', ({ assert }) => {
    const gen = compile("@ui.button({ tone: 'x' })\n@end\n", { componentTags: { 'ui.button': 'components/ui/button' } })
    assert.include(gen.text, '__component("components/ui/button", ')
  })

  test('the HTML view blanks Edge constructs and keeps offsets', ({ assert }) => {
    const source = '<p>{{ count }}</p>\n@if(a)\n<b>x</b>\n@end\n'
    const { html } = compile(source)
    assert.lengthOf(html, source.length)
    assert.notInclude(html, '{{')
    assert.include(html, '<b>x</b>')
  })
})

test.group('compile: plug-in directives', () => {
  const directives = [
    {
      prefix: 'wire:',
      label: 'Test',
      directives: [],
      target: (d: string) => (d.startsWith('model') ? ('properties' as const) : ('methods' as const)),
    },
  ]

  test('checks the member a directive names when the state is strict', ({ assert }) => {
    const source = `<button wire:click="save">s</button>\n@ui.button({ 'wire:model': 'title' })\n@end\n`
    const gen = compile(source, { stateType: 'State', strictState: true, directives })
    assert.include(gen.text, '__methods(__state).save;')
    assert.include(gen.text, '__state.title;')
    const check = gen.mappings.find((m) => gen.text.slice(m.generatedOffsets[0]).startsWith('save;'))
    assert.equal(source.slice(check?.sourceOffsets[0], (check?.sourceOffsets[0] ?? 0) + 4), 'save')
  })

  test('leaves directives alone when the state is loose', ({ assert }) => {
    const gen = compile('<button wire:click="save">s</button>\n', { directives })
    assert.notInclude(gen.text, '__methods')
  })
})

test.group('@ts block', () => {
  const block = (code: string) => `{{-- @ts\n${code}\n--}}\n<p>{{ title }}</p>\n`
  const codeErrors = (source: string) => compile(source).diagnostics.filter((d) => d.code === 'E_TS_BLOCK_CODE')

  test('accepts type definitions, imports and declare', ({ assert }) => {
    const sources = [
      "  import type { Post } from '#models/post'\n  import { User } from '#models/user'\n  export interface Props { post: Post; user: User }",
      '  export type Props = { failed: true; rows: null } | { failed: false; rows: string[] }',
      '  interface Row { id: number }\n  export type { Row }\n  export interface Props { rows: Row[] }',
      '  export interface Props { title: string }\n  declare const $props: Props',
      '  declare function format(value: string): string\n  declare module "x" { export const y: number }',
      '  export interface Props { title: string };',
    ]

    for (const code of sources) {
      assert.deepEqual(codeErrors(block(code)), [], code)
    }
  })

  test('rejects const, let, var, functions, classes, enums and expressions', ({ assert }) => {
    const cases: [string, string][] = [
      ['const total = 1', '"const"'],
      ['let total = 1', '"let"'],
      ['var total = 1', '"var"'],
      ['export const total = 1', '"const"'],
      ['function format() { return 1 }', 'A function'],
      ['class Row {}', 'A class'],
      ['enum Kind { A }', 'An enum'],
      ['console.log(1)', 'An expression'],
    ]

    for (const [code, what] of cases) {
      const errors = codeErrors(block(`  export interface Props { title: string }\n  ${code}`))

      assert.lengthOf(errors, 1, code)
      assert.include(errors[0].message, `${what} does not belong in a @ts block`, code)
    }
  })

  test('marks the statement in the template, not the block', ({ assert }) => {
    const source = block('  export interface Props { title: string }\n  const total = 1')
    const [error] = codeErrors(source)

    assert.equal(source.slice(error.start, error.end), 'const total = 1')
  })

  test('only a @ts comment is checked', ({ assert }) => {
    assert.deepEqual(codeErrors('{{-- const total = 1 --}}\n{{-- @tsx const total = 1 --}}\n'), [])
  })
})
