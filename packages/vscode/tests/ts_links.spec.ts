import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from '@japa/runner'
import { findProjectRoot, findTemplateLinks, viewRootsFor } from '../src/ts_links.ts'

test.group('ts template links', (group) => {
  let root: string

  group.setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-vscode-links-'))
    fs.writeFileSync(path.join(root, 'tsconfig.json'), '{}')
    fs.mkdirSync(path.join(root, 'resources/views/pages'), { recursive: true })
    fs.mkdirSync(path.join(root, 'resources/views/livewire/auth'), { recursive: true })
    fs.mkdirSync(path.join(root, 'app/controllers'), { recursive: true })
    fs.writeFileSync(path.join(root, 'resources/views/pages/home.edge'), '<h1>Home</h1>\n')
    fs.writeFileSync(path.join(root, 'resources/views/livewire/auth/login.edge'), '<form></form>\n')

    return () => fs.rmSync(root, { recursive: true, force: true })
  })

  test('resolves view.render, edge.renderSync and router.livewire links to .edge files', ({ assert }) => {
    const controller = path.join(root, 'app/controllers/home.ts')
    assert.equal(findProjectRoot(controller), root)

    const roots = viewRootsFor(root)

    const source = [
      "return view.render('pages/home')",
      "return edge.renderSync('pages.home')",
      "router.livewire('/login', 'auth.login')",
      "return view.render('missing/view')",
    ].join('\n')

    const links = findTemplateLinks(source, roots)
    assert.lengthOf(links, 3)
    assert.equal(source.slice(links[0].start, links[0].end), 'pages/home')
    assert.isTrue(links[0].target.endsWith('resources/views/pages/home.edge'))
    assert.equal(source.slice(links[1].start, links[1].end), 'pages.home')
    assert.isTrue(links[1].target.endsWith('resources/views/pages/home.edge'))
    assert.equal(source.slice(links[2].start, links[2].end), 'auth.login')
    assert.isTrue(links[2].target.endsWith('resources/views/livewire/auth/login.edge'))
  })

  test('snippets/edge.json is valid JSON with prefix and body on every entry', ({ assert }) => {
    const raw = fs.readFileSync(new URL('../snippets/edge.json', import.meta.url), 'utf8')
    const parsed = JSON.parse(raw) as Record<string, { prefix: string[]; body: string[]; description: string }>
    assert.isAbove(Object.keys(parsed).length, 10)

    for (const [name, entry] of Object.entries(parsed)) {
      assert.isArray(entry.prefix, name)
      assert.isArray(entry.body, name)
      assert.isString(entry.description, name)
    }
  })
})
