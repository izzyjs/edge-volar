// examples/adonis_hypermedia: the AdonisJS Hypermedia starter kit with edge-volar-adonis.
// Needs `npm run setup:examples` (env, codegen). Edits are sent in memory, except the one that saves a component.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { positionOf, startServer, type Server } from '../helpers/lsp_client.ts'

const APP = fileURLToPath(new URL('../../../../examples/adonis_hypermedia', import.meta.url))
const views = path.join(APP, 'resources/views')
const postsPage = path.join(views, 'pages/posts/index.edge')
const card = path.join(views, 'components/post_card.edge')
const postsSrc = fs.readFileSync(postsPage, 'utf8')
const cardSrc = fs.readFileSync(card, 'utf8')

test.group('example: AdonisJS Hypermedia', (group) => {
  let server: Server

  const messages = async (file: string, text?: string) => {
    const found = await server.diagnostics(server.open(file, text))

    return found.map((d) => `${d.range.start.line + 1}: ${d.message.replace(/\s+/g, ' ')}`)
  }

  group.setup(async () => {
    if (!fs.existsSync(path.join(APP, '.adonisjs/server/routes.d.ts'))) {
      throw new Error('examples/adonis_hypermedia has no codegen: run `npm run setup:examples` first')
    }

    server = await startServer(APP)

    return () => server.stop()
  })

  test('every template of the kit is free of errors', async ({ assert }) => {
    const all = fs.readdirSync(views, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.edge'))
    const noisy: string[] = []

    for (const rel of all) {
      const found = await messages(path.join(views, rel))

      if (found.length) {
        noisy.push(`${rel} ${found[0]}`)
      }
    }

    assert.deepEqual(noisy, [])
  })

  test('AdonisJS globals are typed: auth, urlFor (route names), csrfField', async ({ assert }) => {
    const page = path.join(views, 'pages/dashboard.edge')
    const src = `${fs.readFileSync(page, 'utf8')}\n{{ auth. }}\n@if(auth.isAuthenticatd)\n@end\n{{ urlFor('dashbord') }}\n{{ csrfField() }}\n`
    const found = await messages(page, src)
    assert.isTrue(found.some((m) => /isAuthenticatd/.test(m) && /isAuthenticated/.test(m)))
    assert.isTrue(found.some((m) => /dashbord/.test(m)))
    assert.isFalse(found.some((m) => /csrfField/.test(m)))
    const labels = await server.completions(server.open(page, src), positionOf(src, '{{ auth.', 8))
    assert.includeMembers(labels, ['isAuthenticated', 'user', 'check'])
  })

  test('a page typed by the locals its controller passes, a component by its @ts Props', async ({ assert }) => {
    const page = await messages(
      postsPage,
      postsSrc.replace('<h1>Posts</h1>', '<h1>{{ postss }} {{ posts[0].titel }}</h1>'),
    )

    assert.isTrue(page.some((m) => /postss/.test(m)))
    assert.isTrue(page.some((m) => /titel/.test(m)))

    // go-to on a page local opens its key in the controller
    const uri = server.open(postsPage)
    const [def] = await server.definitions(uri, positionOf(postsSrc, 'in posts', 4))
    assert.match(def?.uri ?? def?.targetUri ?? '', /app\/controllers\/posts_controller\.ts$/)
    assert.equal((def?.range ?? def?.targetSelectionRange)?.start.line, 15)

    const component = await messages(
      card,
      cardSrc.replace('{{ post.title }}', '{{ post.titel }}').replace('<small>', "{{ $props.get('compactt') }}<small>"),
    )

    assert.isTrue(component.some((m) => /titel/.test(m)))
    assert.isTrue(component.some((m) => /compactt/.test(m)))
  })

  test('@!component checks the props it passes', async ({ assert }) => {
    const unknown = await messages(postsPage, postsSrc.replace('{ post }', '{ post, compactt: true }'))
    assert.isTrue(unknown.some((m) => /compactt/.test(m)))
    const wrongType = await messages(postsPage, postsSrc.replace('{ post }', '{ post: 1 }'))
    assert.isTrue(wrongType.some((m) => /number/.test(m) && /Post/.test(m)))
  })

  test('a saved change to a component Props reaches its callers', async ({ assert }) => {
    const generated = path.join(APP, '.adonisjs/server/views/components/post_card.ts')

    const waitFor = async (done: () => boolean) => {
      for (let i = 0; i < 60 && !done(); i++) {
        await new Promise((r) => setTimeout(r, 250))
      }
    }

    try {
      fs.writeFileSync(card, cardSrc.replace('compact?: boolean', 'compact?: boolean\n    featured: boolean'))
      await server.saved([card])
      await waitFor(() => fs.readFileSync(generated, 'utf8').includes('featured'))
      await server.saved([generated])
      const found = await messages(postsPage, postsSrc)
      assert.isTrue(found.some((m) => /featured/.test(m)))
    } finally {
      fs.writeFileSync(card, cardSrc)
      await server.saved([card])
      await waitFor(() => !fs.readFileSync(generated, 'utf8').includes('featured'))
    }
  })
})
