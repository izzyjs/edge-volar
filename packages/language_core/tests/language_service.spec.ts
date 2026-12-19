// The compiler through a real TypeScript language service (Volar kit): diagnostics land on the right columns,
// hover and completion read the template's types.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from '@japa/runner'
import { createTypeScriptInferredChecker, createLanguageService, type Language } from '@volar/kit'
import { createServiceEnvironment } from '@volar/kit/lib/createServiceEnvironment.js'
import ts from 'typescript'
import { create as createTsServices } from 'volar-service-typescript'
import { URI } from 'vscode-uri'
import { edgeLanguagePlugin, type CompileContext } from '../index.ts'

const counter: CompileContext = { stateType: 'CounterView', strictState: true }
const CRLF = '\r\n'

const files = {
  'c1.edge': ['<p>{{ count }}</p>\n<p>{{ items[0].name }}</p>\n', counter],
  'c1b.edge': ['<p>{{ items[0]. }}</p>\n', counter],
  'c2.edge': ['@if(maybe)\n  {{ maybe.toUpperCase() }}\n@end\n{{ maybe.toUpperCase() }}\n', counter],
  'c3.edge': ['@each((item, i) in items)\n  {{ item.name }} {{ i.toFixed() }} {{ item.nam }}\n@end\n', counter],
  'c4.edge': ['@let(total = items.length)\n{{ total.toFixed() }} {{ total.foo }}\n', counter],
  'c5.edge': [
    "@component('ui/button', { tone: 'x' })\n@end\n@component('ui/button', { tone: '' })\n@end\n@ui.button({ tone: 'danger', size: 'xl' })\n@end\n@ui.button({ tone: 'danger' })\n@end\n",
    { componentTags: { 'ui.button': 'ui/button' } },
  ],
  'c6.edge': ['{{ count }} {{ contt }}\n', counter],
  'c7.edge': ['@if(items.\n<p>x</p>\n', counter],
  'c7b.edge': ['<p>{{ items.\n</p>\n', counter],
  'c8.edge': [["@component('ui/button', {", "  tone: 'primary',", "  size: 'xl'", '})', '@end', ''].join(CRLF), {}],
  'c9.edge': [
    "{{-- @ts\n  interface Props { tone?: 'a' | 'b' }\n  declare const $props: Props\n  const bad: number = 's'\n--}}\n{{ $props.tone }} {{ $props.tonee }}\n",
    {},
  ],
  'c10.edge': [
    '{{-- @ts\nexport interface Props { total: number }\n--}}\n{{ count }} {{ total.toFixed() }} {{ nope }}\n',
    counter,
  ],
  'c11.edge': [
    '{{-- @ts\nexport interface Props { count: number; total: number }\n--}}\n{{ count }} {{ total }}\n',
    counter,
  ],
  'c12.edge': [
    '{{-- @ts\nexport type Props = { failed: true; rows: null } | { failed: false; rows: string[] }\n--}}\n@if(failed)\n  {{ count }}\n@else\n  {{ rows.length }}\n@end\n{{ rows.length }}\n',
    counter,
  ],
} satisfies Record<string, [string, CompileContext]>

type FileName = keyof typeof files

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-volar-'))
const fixtures = new URL('./fixtures/', import.meta.url)

for (const f of ['runtime.d.ts', 'types.d.ts']) {
  fs.copyFileSync(new URL(f, fixtures), path.join(dir, f))
}

for (const [f, [src]] of Object.entries(files)) {
  fs.writeFileSync(path.join(dir, f), src)
}

let ls!: ReturnType<typeof createLanguageService>

const checker = createTypeScriptInferredChecker(
  [edgeLanguagePlugin((fileName) => files[path.basename(fileName) as FileName]?.[1] ?? {})],
  createTsServices(ts),
  () => ['runtime.d.ts', 'types.d.ts', ...Object.keys(files)].map((f) => path.join(dir, f)),
  {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
  },
  ({ language, project }) => {
    ls = createLanguageService(
      language as Language<URI>,
      createTsServices(ts),
      createServiceEnvironment(() => ({})),
      project,
    )
  },
)

/** 1-based "line:col" of an offset, as the diagnostics below are compared */
const lc = (src: string, off: number) => {
  const before = src.slice(0, off).split('\n')

  return `${before.length}:${(before.at(-1) ?? '').replace(/\r$/, '').length + 1}`
}

const offsetOf = (src: string, needle: string, nth = 1) => {
  let i = -1

  for (let k = 0; k < nth; k++) {
    i = src.indexOf(needle, i + 1)
  }

  return i
}

const posOf = (src: string, off: number) => {
  const before = src.slice(0, off).split('\n')

  return { line: before.length - 1, character: (before.at(-1) ?? '').replace(/\r$/, '').length }
}

const uriOf = (f: string) => URI.file(path.join(dir, f))

const diagnostics = async (f: FileName) => {
  const found = await checker.check(path.join(dir, f))

  return found.filter((d) => d.code !== 6133).map((d) => `${d.range.start.line + 1}:${d.range.start.character + 1}`)
}

const labels = async (f: FileName, off: number) => {
  const list = await ls.getCompletionItems(uriOf(f), posOf(files[f][0], off))

  return (list?.items ?? []).map((i) => i.label)
}

test.group('language service', (group) => {
  group.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))

  test('a typed state: no errors, hover and member completion', async ({ assert }) => {
    const [src] = files['c1.edge']
    const errors = await diagnostics('c1.edge')
    assert.deepEqual(errors, [])
    const hover = await ls.getHover(uriOf('c1.edge'), posOf(src, offsetOf(src, 'count') + 1))
    assert.match(JSON.stringify(hover?.contents ?? ''), /number/)
    const [src2] = files['c1b.edge']
    const items = await labels('c1b.edge', offsetOf(src2, '. }}') + 1)
    assert.includeMembers(items, ['name', 'id'])
  })

  test('@if narrows: only the use outside reports, on the right column', async ({ assert }) => {
    const [src] = files['c2.edge']
    const errors = await diagnostics('c2.edge')
    assert.deepEqual(errors, [lc(src, offsetOf(src, 'maybe.toUpperCase', 2))])
  })

  test('@each types item and index; a typo points at the member', async ({ assert }) => {
    const [src] = files['c3.edge']
    const errors = await diagnostics('c3.edge')
    assert.deepEqual(errors, [lc(src, offsetOf(src, 'item.nam }}') + 5)])
  })

  test('@let is typed', async ({ assert }) => {
    const [src] = files['c4.edge']
    const errors = await diagnostics('c4.edge')
    assert.deepEqual(errors, [lc(src, offsetOf(src, 'total.foo') + 6)])
  })

  test('@component props are checked and completed', async ({ assert }) => {
    const [src] = files['c5.edge']
    const got = await diagnostics('c5.edge')
    assert.lengthOf(got, 3)
    assert.includeMembers(got, [lc(src, offsetOf(src, 'tone')), lc(src, offsetOf(src, 'size'))])
    const items = await labels('c5.edge', offsetOf(src, "tone: ''") + 7)
    assert.includeMembers(items, ['primary', 'danger'])
  })

  test('strict state: an unknown name is an error where it is written', async ({ assert }) => {
    const [src] = files['c6.edge']
    const errors = await diagnostics('c6.edge')
    assert.deepEqual(errors, [lc(src, offsetOf(src, 'contt'))])
  })

  test('completion keeps working inside unclosed constructs', async ({ assert }) => {
    const items = await labels('c7.edge', offsetOf(files['c7.edge'][0], 'items.') + 6)
    assert.includeMembers(items, ['length', 'map'])
    const itemsInMustache = await labels('c7b.edge', offsetOf(files['c7b.edge'][0], 'items.') + 6)
    assert.includeMembers(itemsInMustache, ['length', 'map'])
  })

  test('a multi-line expression with CRLF maps to the right line and column', async ({ assert }) => {
    const [src] = files['c8.edge']
    const errors = await diagnostics('c8.edge')
    assert.deepEqual(errors, [lc(src, offsetOf(src, 'size'))])
  })

  test('errors inside and outside an @ts block are mapped', async ({ assert }) => {
    const [src] = files['c9.edge']
    const got = await diagnostics('c9.edge')
    assert.lengthOf(got, 2)
    assert.includeMembers(got, [lc(src, offsetOf(src, 'tonee')), lc(src, offsetOf(src, 'bad'))])
  })

  test('a plug-in state and the Props of the template are both in scope', async ({ assert }) => {
    const [src] = files['c10.edge']
    const errors = await diagnostics('c10.edge')
    assert.deepEqual(errors, [lc(src, offsetOf(src, 'nope'))])
  })

  test('a Props union narrows on its discriminant', async ({ assert }) => {
    const [src] = files['c12.edge']
    const errors = await diagnostics('c12.edge')
    assert.deepEqual(errors, [lc(src, offsetOf(src, 'rows.length', 2))])
  })

  test('Props may not repeat a name of the plug-in state: the error lands on Props', async ({ assert }) => {
    const [src] = files['c11.edge']
    const found = await checker.check(path.join(dir, 'c11.edge'))
    assert.deepEqual(
      found.map((d) => `${d.range.start.line + 1}:${d.range.start.character + 1}`),
      [lc(src, offsetOf(src, 'Props'))],
    )
    assert.include(String(found[0].message), 'already component state, remove from Props: count')
  })
})
