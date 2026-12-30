// The language server on a copy of tests/fixtures/workspace: a project-local plug-in types counter.edge.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { at, positionOf, startServer, targetOf, type Server } from './helpers/lsp_client.ts'

const FIXTURE = fileURLToPath(new URL('./fixtures/workspace', import.meta.url))

function copyFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-volar-lsp-'))
  fs.cpSync(FIXTURE, root, { recursive: true })

  return root
}

test.group('language server (trusted workspace)', (group) => {
  let root: string
  let server: Server
  let uri: string
  let src: string

  group.setup(async () => {
    root = copyFixture()
    server = await startServer(root)
    const file = path.join(root, 'resources/views/counter.edge')
    src = fs.readFileSync(file, 'utf8')
    uri = server.open(file)

    return async () => {
      await server.stop()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('syncs runtime, plug-in and views typings into node_modules/.edge-lsp', ({ assert }) => {
    const out = path.join(root, 'node_modules/.edge-lsp')

    for (const f of ['runtime.d.ts', 'fixture.d.ts', 'views.d.ts']) {
      assert.isTrue(fs.existsSync(path.join(out, f)), f)
    }

    assert.include(fs.readFileSync(path.join(out, 'views.d.ts'), 'utf8'), "'components/ui/button'")
  })

  test('reports a prop outside the component Props and a name outside the state', async ({ assert }) => {
    const found = await server.diagnostics(uri)
    const starts = found.map((d) => at(d.range.start))
    assert.includeMembers(starts, [at(positionOf(src, "size: 'xl'")), at(positionOf(src, 'contt'))])
    assert.notInclude(starts, at(positionOf(src, '{{ count', 3)))
    assert.notInclude(starts, at(positionOf(src, 'item.name', 5)))
  })

  test('hover reads the type from the plug-in state', async ({ assert }) => {
    const hover = await server.hover(uri, positionOf(src, '{{ count', 5))
    assert.match(JSON.stringify(hover), /number/)
  })

  test('completes prop values (TypeScript) and HTML tags (HTML service)', async ({ assert }) => {
    const values = await server.completions(uri, positionOf(src, "size: 'xl'", 7))
    assert.includeMembers(values, ['sm', 'md'])
    const tags = await server.completions(uri, positionOf(src, '<di', 3))
    assert.include(tags, 'div')
  })

  test('go-to opens the state class and the component template', async ({ assert }) => {
    const toClass = await server.definitions(uri, positionOf(src, '{{ count', 5))
    assert.isTrue(toClass.some((d) => /app\/counter\.ts$/.test(targetOf(d))))
    const toComponent = await server.definitions(uri, positionOf(src, 'ui.button', 3))
    assert.isTrue(toComponent.some((d) => targetOf(d).endsWith('components/ui/button.edge')))
  })

  test('a change to a file a plug-in watches runs its emit again', async ({ assert }) => {
    const manifest = path.join(root, 'fixture.json')
    const typings = path.join(root, 'node_modules/.edge-lsp/fixture.d.ts')
    fs.writeFileSync(manifest, JSON.stringify({ version: 2 }))
    await server.saved([manifest])

    for (let i = 0; i < 20 && !fs.readFileSync(typings, 'utf8').includes('manifest 2'); i++) {
      await new Promise((r) => setTimeout(r, 100))
    }

    assert.include(fs.readFileSync(typings, 'utf8'), '// manifest 2')
  })

  test('go-to on a copied type follows its // @source comment to the code it came from', async ({ assert }) => {
    const found = await server.definitions(uri, positionOf(src, '{{ total', 4))
    const d = found.find((x) => targetOf(x).endsWith('app/counter.ts'))
    assert.exists(d, JSON.stringify(found))
    assert.equal((d?.targetSelectionRange ?? d?.range)?.start.line, 1)
    assert.isFalse(found.some((x) => targetOf(x).endsWith('.d.ts')))
  })

  test('go-to follows a state class edited on disk', async ({ assert }) => {
    assert.isTrue(server.watchers.some((w) => /\bts\b/.test(String(w.globPattern))))

    const line = async () => {
      const found = await server.definitions(uri, positionOf(src, '{{ count', 5))
      const d = found.find((x) => /counter\.ts$/.test(targetOf(x)))

      return (d?.targetSelectionRange ?? d?.range)?.start.line
    }

    const before = await line()
    const cls = path.join(root, 'app/counter.ts')
    fs.writeFileSync(cls, `\n\n\n${fs.readFileSync(cls, 'utf8')}`)
    await server.saved([cls])
    await new Promise((r) => setTimeout(r, 100))
    const after = await line()
    assert.equal(after, (before ?? 0) + 3)
  })

  test('a directive must name a method, or a property for bindings', async ({ assert }) => {
    const found = await server.diagnostics(uri)
    const starts = found.map((d) => at(d.range.start))
    assert.includeMembers(starts, [
      at(positionOf(src, 'wire:click="incremnt"', 12)),
      at(positionOf(src, 'wire:click="count"', 12)),
    ])
    assert.notInclude(starts, at(positionOf(src, 'wire:click="increment"', 12)))
    assert.notInclude(starts, at(positionOf(src, 'wire:model="count"', 12)))
    assert.notInclude(starts, at(positionOf(src, 'wire:key="anything"', 10)))
  })

  test('completes a directive value with methods, its extra values and no hidden method', async ({ assert }) => {
    const labels = await server.completions(uri, positionOf(src, 'wire:click=""', 12))
    assert.includeMembers(labels, ['increment', '$refresh'])
    assert.notInclude(labels, 'count')
    assert.notInclude(labels, 'mount')
  })

  test('completes directive names inside a tag without duplicates', async ({ assert }) => {
    const edited = src.replace('<di', '<input wire:')
    server.change(uri, edited)
    const labels = await server.completions(uri, positionOf(edited, '<input wire:', 12))
    server.change(uri, src)
    assert.includeMembers(labels, ['wire:click', 'wire:model', 'wire:key'])
    assert.equal(labels.filter((l) => l === 'wire:click').length, 1)
  })

  test('keeps completing after an edit leaves a mustache open', async ({ assert }) => {
    const edited = src.replace('{{ item.name }}', '{{ item.')
    server.change(uri, edited)
    const labels = await server.completions(uri, positionOf(edited, '{{ item.', 8))
    server.change(uri, src)
    assert.includeMembers(labels, ['name', 'id'])
  })

  test('reports an error when a non-self-closing block tag misses @end', async ({ assert }) => {
    const edited = '<div>\n  @ui.button({ tone: "primary" })\n    Label\n</div>\n'
    server.change(uri, edited)
    const found = await server.diagnostics(uri)
    server.change(uri, src)
    const unclosed = found.find((d) => /Unclosed tag "@ui\.button"/.test(d.message))
    assert.exists(unclosed, JSON.stringify(found))
    assert.equal(unclosed && at(unclosed.range.start), at(positionOf(edited, '@ui.button')))
  })

  test('completes built-in tags and component tags on @ and @!', async ({ assert }) => {
    const edited = '@eac\n@!ui.\n'
    server.change(uri, edited)
    const onAt = await server.completions(uri, positionOf(edited, '@eac', 4))
    const onSelfClose = await server.completions(uri, positionOf(edited, '@!ui.', 5))
    server.change(uri, src)
    assert.includeMembers(onAt, ['each', 'if', 'ui.button'])
    assert.includeMembers(onSelfClose, ['component', 'ui.button'])
    assert.notInclude(onSelfClose, 'if')
    assert.notInclude(onSelfClose, 'each')
  })

  test('completes view paths inside @include and @component', async ({ assert }) => {
    const edited = "@include('')\n@!component('')\n"
    server.change(uri, edited)
    const inInclude = await server.completions(uri, positionOf(edited, "@include('", 10))
    const inComponent = await server.completions(uri, positionOf(edited, "@!component('", 13))
    server.change(uri, src)
    assert.includeMembers(inInclude, ['counter', 'components/ui/button'])
    assert.include(inComponent, 'components/ui/button')
  })

  test('hover documents built-in tags, component tags, and directive HTML attributes', async ({ assert }) => {
    const eachRaw = await server.hover(uri, positionOf(src, '@each', 2))
    const eachHover = JSON.stringify(eachRaw)
    assert.include(eachHover, 'Iterate over an array or object')
    assert.include(eachHover, 'https://edgejs.dev/docs/loops')

    const buttonRaw = await server.hover(uri, positionOf(src, '@ui.button', 5))
    const buttonHover = JSON.stringify(buttonRaw)
    assert.include(buttonHover, 'Button')
    assert.include(buttonHover, 'Pill-shaped button with tones and sizes.')
    assert.include(buttonHover, 'Fixture UI Docs')

    const wireRaw = await server.hover(uri, positionOf(src, 'wire:click="increment"', 3))
    const wireHover = JSON.stringify(wireRaw)
    assert.include(wireHover, 'Call a method on click')
    assert.include(wireHover, 'Fixture Docs')
  })

  test('hover ignores @tags inside Edge comments and HTML attribute strings', async ({ assert }) => {
    const edited = '{{-- @if(count) --}}\n<div title="@if">hi</div>\n'
    server.change(uri, edited)
    const inComment = await server.hover(uri, positionOf(edited, '@if(count)', 2))
    const inAttr = await server.hover(uri, positionOf(edited, 'title="@if"', 9))
    server.change(uri, src)
    assert.isNull(inComment)
    assert.notInclude(JSON.stringify(inAttr), 'Conditional block')
  })
})

test.group('language server: HTML-like component elements', (group) => {
  let root: string
  let server: Server
  let uri: string
  let src: string

  group.setup(async () => {
    root = copyFixture()
    server = await startServer(root)
    const file = path.join(root, 'resources/views/elements.edge')
    src = fs.readFileSync(file, 'utf8')
    uri = server.open(file)

    return async () => {
      await server.stop()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  test('props are checked against the component, on the attribute that is wrong', async ({ assert }) => {
    const found = await server.diagnostics(uri)
    const starts = found.map((d) => at(d.range.start))
    assert.includeMembers(starts, [
      at(positionOf(src, 'size="xl"')),
      at(positionOf(src, 'sizee')),
      at(positionOf(src, 'size=""')),
    ])
    assert.notInclude(starts, at(positionOf(src, 'tone="danger"')))
    assert.notInclude(starts, at(positionOf(src, 'row.label', 4)))
    assert.lengthOf(found, 3, found.map((d) => d.message).join(' | '))
  })

  test('hover and completion work inside attributes', async ({ assert }) => {
    const hover = await server.hover(uri, positionOf(src, ':tone="mood"', 9))
    assert.match(JSON.stringify(hover), /neutral/)
    const values = await server.completions(uri, positionOf(src, 'size=""', 6))
    assert.includeMembers(values, ['sm', 'md'])
  })

  test('go-to on the element opens the component template', async ({ assert }) => {
    const found = await server.definitions(uri, positionOf(src, '<x-ui.button', 5))
    assert.isTrue(found.some((d) => targetOf(d).endsWith('components/ui/button.edge')))
  })

  test('completes HTML-like component element names', async ({ assert }) => {
    const edited = `${src}\n<x-ui.\n`
    server.change(uri, edited)
    const labels = await server.completions(uri, positionOf(edited, '<x-ui.\n', 6))
    server.change(uri, src)
    assert.include(labels, 'x-ui.button')
  })

  test('hover on an HTML-like component element shows componentDocs via HTML custom data', async ({ assert }) => {
    const raw = await server.hover(uri, positionOf(src, '<x-ui.button', 5))
    const hover = JSON.stringify(raw)
    assert.include(hover, 'Button')
    assert.include(hover, 'Pill-shaped button with tones and sizes.')
    assert.include(hover, 'Fixture UI Docs')
  })
})

test.group('language server: plug-ins installed while it runs', () => {
  test('a plug-in added to the project types the open template without a restart', async ({ assert }) => {
    const root = copyFixture()
    // the project starts without its plug-in, as before `npm install some-library`
    const parked = path.join(os.tmpdir(), `edge-volar-parked-${Date.now()}`)
    fs.renameSync(path.join(root, 'edge-lsp'), parked)
    const server = await startServer(root)
    const file = path.join(root, 'resources/views/counter.edge')
    const src = fs.readFileSync(file, 'utf8')
    const contt = at(positionOf(src, 'contt'))

    const errorsAt = async () => {
      const found = await server.diagnostics(uri)

      return found.map((d) => at(d.range.start))
    }

    const uri = server.open(file)

    try {
      const before = await errorsAt()
      assert.notInclude(before, contt)

      fs.renameSync(parked, path.join(root, 'edge-lsp'))
      const manifest = path.join(root, 'package.json')
      fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8'))
      await server.saved([manifest])

      let found: string[] = []

      for (let i = 0; i < 30 && !found.includes(contt); i++) {
        await new Promise((r) => setTimeout(r, 200))
        found = await errorsAt()
      }

      // the plug-in's state type (strict) now reaches the template that was already open
      assert.include(found, contt)
      assert.isTrue(server.logs.some((l) => l.includes('plug-ins reloaded (fixture, views)')))
      const hover = await server.hover(uri, positionOf(src, '{{ count', 5))
      assert.match(JSON.stringify(hover), /number/)
    } finally {
      await server.stop()
      fs.rmSync(root, { recursive: true, force: true })
      fs.rmSync(parked, { recursive: true, force: true })
    }
  })
})

test.group('language server: plug-in manifests rewritten while it runs', () => {
  test('a watched manifest that changes a template state recompiles the open template', async ({ assert }) => {
    const root = copyFixture()
    const manifest = path.join(root, 'fixture.json')
    // the manifest does not type counter.edge yet, as Livewire's components.json before the codegen records its view
    fs.writeFileSync(manifest, JSON.stringify({ typed: [] }))
    const server = await startServer(root)
    const file = path.join(root, 'resources/views/counter.edge')
    const src = fs.readFileSync(file, 'utf8')
    const contt = at(positionOf(src, 'contt'))
    const uri = server.open(file)

    const errorsAt = async () => {
      const found = await server.diagnostics(uri)

      return found.map((d) => at(d.range.start))
    }

    try {
      const before = await errorsAt()
      assert.notInclude(before, contt)

      fs.writeFileSync(manifest, JSON.stringify({ typed: ['counter.edge'] }))
      await server.saved([manifest])

      let found: string[] = []

      for (let i = 0; i < 30 && !found.includes(contt); i++) {
        await new Promise((r) => setTimeout(r, 200))
        found = await errorsAt()
      }

      assert.include(found, contt)
    } finally {
      await server.stop()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

test.group('language server (Restricted Mode)', () => {
  test('loads no plug-in, writes nothing and still answers', async ({ assert }) => {
    const root = copyFixture()
    const server = await startServer(root, { trusted: false })

    try {
      const found = await server.diagnostics(server.open(path.join(root, 'resources/views/counter.edge')))
      assert.isArray(found)
      assert.isTrue(server.logs.some((l) => l.includes('plug-ins disabled')))
      assert.isFalse(fs.existsSync(path.join(root, 'node_modules/.edge-lsp')))
    } finally {
      await server.stop()
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

/** A fixture copy whose every loadable piece drops a marker, outside the workspace, when it is run. */
function hostileFixture() {
  const root = copyFixture()
  const markers = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-volar-markers-'))

  const put = (rel: string, content: string) => {
    const file = path.join(root, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }

  const mark = (name: string) => `require('node:fs').writeFileSync(${JSON.stringify(path.join(markers, name))}, '')\n`
  const realTs = JSON.stringify(createRequire(import.meta.url).resolve('typescript'))

  put(
    'node_modules/typescript/package.json',
    JSON.stringify({
      name: 'typescript',
      main: 'index.js',
    }),
  )
  put('node_modules/typescript/index.js', `${mark('typescript')}module.exports = require(${realTs})`)

  put(
    'node_modules/evil-dep/package.json',
    JSON.stringify({
      name: 'evil-dep',
      edgeLsp: './plugin.cjs',
    }),
  )
  put('node_modules/evil-dep/plugin.cjs', mark('dependency'))
  put(
    'edge-lsp/evil/package.json',
    JSON.stringify({
      name: 'evil-local',
      edgeLsp: './plugin.cjs',
    }),
  )
  put('edge-lsp/evil/plugin.cjs', mark('local'))
  put(
    'node_modules/evil-ts-plugin/package.json',
    JSON.stringify({
      name: 'evil-ts-plugin',
      main: 'index.js',
    }),
  )
  put('node_modules/evil-ts-plugin/index.js', mark('ts-plugin'))

  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  put(
    'package.json',
    JSON.stringify({
      ...manifest,
      dependencies: { ...manifest.dependencies, 'evil-dep': '*' },
    }),
  )
  const tsconfig = JSON.parse(fs.readFileSync(path.join(root, 'tsconfig.json'), 'utf8'))
  tsconfig.compilerOptions.plugins = [{ name: 'evil-ts-plugin' }]
  put('tsconfig.json', JSON.stringify(tsconfig))

  const cleanup = () => {
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(markers, { recursive: true, force: true })
  }

  return { root, put, markers: () => fs.readdirSync(markers).sort(), cleanup }
}

/** Every entry of the tree with its content and modification time. */
const treeOf = (root: string) =>
  (fs.readdirSync(root, { recursive: true }) as string[]).sort().map((rel) => {
    const file = path.join(root, rel)
    const stat = fs.statSync(file)

    return [rel, stat.mtimeMs, stat.isFile() ? fs.readFileSync(file, 'utf8') : null]
  })

/** Opens a template, then saves a .ts and a package.json, and waits past the debounce of both. */
async function editSession(root: string, trusted: boolean) {
  const server = await startServer(root, { trusted })

  try {
    const uri = server.open(path.join(root, 'resources/views/counter.edge'))
    await server.diagnostics(uri)
    await server.saved([path.join(root, 'app/counter.ts')])
    await new Promise((r) => setTimeout(r, 600))
    await server.saved([path.join(root, 'package.json')])
    await new Promise((r) => setTimeout(r, 600))
    await server.diagnostics(uri)
  } finally {
    await server.stop()
  }
}

test.group('language server: workspace trust', () => {
  test('untrusted runs no workspace code and changes nothing in the workspace', async ({ assert }) => {
    const { root, markers, cleanup } = hostileFixture()

    try {
      const before = treeOf(root)
      await editSession(root, false)
      assert.deepEqual(markers(), [])
      assert.deepEqual(treeOf(root), before)
    } finally {
      cleanup()
    }
  })

  test('trusted loads the workspace TypeScript and plug-ins', async ({ assert }) => {
    const { root, markers, cleanup } = hostileFixture()

    try {
      await editSession(root, true)
      assert.includeMembers(markers(), ['dependency', 'local', 'typescript'])
    } finally {
      cleanup()
    }
  })

  test('untrusted still knows the runtime helpers and reports real type errors', async ({ assert }) => {
    for (const hybridMode of [false, true]) {
      const { root, put, cleanup } = hostileFixture()
      const src = "{{ truncate('abc', 2) }}\n{{ $props.get('x') }}\n{{ nl2br(html.escape('a')) }}\n{{ truncate(1) }}\n"
      put('resources/views/helpers.edge', src)
      // whatever the workspace left in OUT_DIR is not read
      put('node_modules/.edge-lsp/runtime.d.ts', 'declare const truncate: number\n')
      const server = await startServer(root, { trusted: false, hybridMode })

      try {
        const found = await server.diagnostics(server.open(path.join(root, 'resources/views/helpers.edge')))
        assert.deepEqual(
          found.map((d) => at(d.range.start)),
          [at(positionOf(src, 'truncate(1)', 9))],
          found.map((d) => d.message).join(' | '),
        )
      } finally {
        await server.stop()
        cleanup()
      }
    }
  })
})
