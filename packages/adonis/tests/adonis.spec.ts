import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from '@japa/runner'
import { configure, patchEdgeTypes } from '../index.ts'
import plugin from '../src/edge_lsp.ts'
import { indexViews } from '../src/index_views.ts'
import { pageScanner, pageStateTypes } from '../src/page_state.ts'
import type { IndexGeneratorSourceConfig } from '@adonisjs/assembler/types'

const RENDER = 'render(templatePath: string, state?: Record<string, any>): Promise<string>;'

function tmpApp(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-volar-adonis-'))

  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), content)
  }

  return root
}

const context = (root: string) => ({ root, log: () => {}, outDir: path.join(root, 'node_modules/.edge-lsp') })

test.group('edgeLsp plug-in', () => {
  test('stays out of a project without @adonisjs/core', async ({ assert }) => {
    const root = tmpApp({ 'package.json': JSON.stringify({ dependencies: { 'edge.js': '6' } }) })
    const contribution = await plugin.activate(context(root))
    assert.isUndefined(contribution)
  })

  test('declares the globals of the installed AdonisJS packages only', async ({ assert }) => {
    const deps = { '@adonisjs/core': '7', '@adonisjs/shield': '9' }
    const root = tmpApp({ 'package.json': JSON.stringify({ dependencies: deps }) })
    const contribution = await plugin.activate(context(root))
    assert.includeMembers(contribution?.globals ?? [], ['urlFor', 'request', 'csrfField'])
    assert.notInclude(contribution?.globals ?? [], 'auth')
    assert.deepEqual(contribution?.views, ['resources/views'])
    const [typings] = contribution?.emit?.() ?? []
    assert.include(typings.content, 'declare const csrfField:')
  })
})

test.group('views codegen hook', () => {
  test('writes the @ts block of each view and the EdgeViews typings', ({ assert }) => {
    const root = tmpApp({
      'resources/views/pages/home.edge':
        '{{-- @ts\n  export interface Props { title: string }\n--}}\n<h1>{{ title }}</h1>\n',
      'resources/views/partials/nav.edge': '<nav></nav>\n',
    })

    const lines: string[] = []
    let source: IndexGeneratorSourceConfig | undefined

    const generator = {
      add: (_name: string, config: IndexGeneratorSourceConfig) => {
        source = config
      },
    }

    indexViews().run({ cwdPath: root }, undefined, generator)
    const views = path.join(root, 'resources/views')

    const vfs = {
      asList: () => ({
        'pages/home.edge': path.join(views, 'pages/home.edge'),
        'partials/nav.edge': path.join(views, 'partials/nav.edge'),
      }),
    }

    const buffer = { write: (line: string) => lines.push(line) }

    if (source && typeof source.as === 'function') {
      source.as(vfs as never, buffer as never, source, { toImportPath: (p) => p })
    }

    assert.include(lines.join('\n'), "'pages/home': import('./views/pages/home.js').Props")
    assert.notInclude(lines.join('\n'), 'partials/nav')
    const module = fs.readFileSync(path.join(root, '.adonisjs/server/views/pages/home.ts'), 'utf8')
    assert.include(module, 'export interface Props { title: string }')
  })
})

test.group('edge.js typing patch', () => {
  test('types render() by view, once, replacing the files instead of editing them', ({ assert }) => {
    const root = tmpApp({
      'package.json': '{}',
      'node_modules/edge.js/package.json': JSON.stringify({ name: 'edge.js', main: 'build/index.js' }),
      'node_modules/edge.js/build/index.js': '',
      'node_modules/edge.js/build/src/types.d.ts': 'export type Foo = 1;\n',
      'node_modules/edge.js/build/src/edge/renderer.d.ts': `export declare class EdgeRenderer {\n  ${RENDER}\n}\n`,
      'node_modules/edge.js/build/src/edge/main.d.ts': `export declare class Edge {\n  ${RENDER}\n}\n`,
    })

    const renderer = path.join(root, 'node_modules/edge.js/build/src/edge/renderer.d.ts')
    // pnpm hard-links node_modules to its global store: that copy must keep its original text
    const store = path.join(root, 'store-renderer.d.ts')
    fs.linkSync(renderer, store)
    const original = fs.readFileSync(store, 'utf8')
    assert.isTrue(patchEdgeTypes(root))
    const patched = fs.readFileSync(renderer, 'utf8')
    assert.include(patched, 'render<View extends string>(templatePath: View, ...state: ViewStateArgs<View>)')
    assert.equal(fs.readFileSync(store, 'utf8'), original)
    assert.include(
      fs.readFileSync(path.join(root, 'node_modules/edge.js/build/src/types.d.ts'), 'utf8'),
      'export interface EdgeViews',
    )
    patchEdgeTypes(root)
    assert.equal(fs.readFileSync(renderer, 'utf8'), patched)
  })

  test('reports a project without edge.js', ({ assert }) => {
    assert.isFalse(patchEdgeTypes(tmpApp({ 'package.json': '{}' })))
  })
})

test.group('configure', () => {
  test('moves edge-volar-adonis to devDependencies when installed in dependencies', async ({ assert }) => {
    const root = tmpApp({
      'package.json': JSON.stringify({ dependencies: { 'edge-volar-adonis': '^0.1.0' } }),
    })

    const installed: { name: string; isDevDependency: boolean }[] = []
    const hooks: [string, string][] = []

    await configure({
      app: { appRoot: pathToFileURL(root) },
      logger: { warning: () => {} },
      createCodemods: async () => ({
        installPackages: async (pkgs: { name: string; isDevDependency: boolean }[]) => {
          installed.push(...pkgs)
        },
        updateRcFile: async (cb: (rc: { addAssemblerHook: (k: string, v: string) => void }) => void) => {
          cb({ addAssemblerHook: (k, v) => hooks.push([k, v]) })
        },
      }),
    } as never)

    assert.deepEqual(installed, [{ name: 'edge-volar-adonis@^0.1.0', isDevDependency: true }])
    assert.deepEqual(hooks, [['init', 'edge-volar-adonis/index_views']])
    // moved before the install, version kept: yarn 1 does not move it on `add -D`, npm would take the latest
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    assert.deepEqual(pkg, { dependencies: {}, devDependencies: { 'edge-volar-adonis': '^0.1.0' } })
  })

  test('does not reinstall when edge-volar-adonis is already in devDependencies', async ({ assert }) => {
    const root = tmpApp({
      'package.json': JSON.stringify({ devDependencies: { 'edge-volar-adonis': '^0.1.0' } }),
    })

    let installCalls = 0

    await configure({
      app: { appRoot: pathToFileURL(root) },
      logger: { warning: () => {} },
      createCodemods: async () => ({
        installPackages: async () => {
          installCalls++
        },
        updateRcFile: async () => {},
      }),
    } as never)

    assert.equal(installCalls, 0)
  })
})

test.group('page state from controllers', () => {
  test('each render call is a case: literals kept, a local type written out, Livewire views left alone', ({
    assert,
  }) => {
    // inside the repository, so the app resolves the repository's typescript
    const root = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.app-'))

    try {
      const write = (rel: string, content: string) => {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
        fs.writeFileSync(path.join(root, rel), content)
      }

      write('package.json', JSON.stringify({ type: 'module' }))
      write(
        'tsconfig.json',
        JSON.stringify({ compilerOptions: { strict: true, module: 'NodeNext' }, include: ['app'] }),
      )
      write(
        'app/controllers/report_controller.ts',
        [
          'interface Row { id: number }',
          'declare const view: { render(name: string, locals?: object): Promise<string> }',
          'export default class ReportController {',
          '  show(found: boolean) {',
          "    if (!found) return view.render('pages/report', { screen: 'missing' })",
          '    const rows: Row[] = [{ id: 1 }]',
          "    return view.render('pages/report', { screen: 'ok', rows })",
          '  }',
          '}',
          'export class Counter {',
          '  declare view: { render(name: string, locals?: object): Promise<string> }',
          "  render() { return this.view.render('livewire/counter', { count: 1 }) }",
          '}',
          '',
        ].join('\n'),
      )

      const outDir = path.join(root, 'node_modules/.edge-lsp')
      const pages = pageScanner(root, outDir)?.scan() ?? new Map()
      assert.deepEqual([...pages.keys()], ['pages/report'])

      const typings = pageStateTypes(pages, outDir)
      assert.include(typings, '"rows"?: undefined')
      assert.include(typings, '"screen": "missing"')
      assert.include(
        typings,
        '// @source ../../app/controllers/report_controller.ts:7:56\n      "rows": { "id": number }[]',
      )
      assert.include(typings, '"screen": "ok"')
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
