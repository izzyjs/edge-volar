// examples/plain_edge: edge.js + TypeScript, no AdonisJS. The core alone: @ts Props, @component checks, edge.js globals.
// Edits are sent in memory (didOpen); the templates on disk are never written.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { positionOf, startServer, targetOf, type Server } from '../helpers/lsp_client.ts'

const APP = fileURLToPath(new URL('../../../../examples/plain_edge', import.meta.url))
const views = path.join(APP, 'views')
const home = path.join(views, 'home.edge')
const card = path.join(views, 'components/greeting.edge')
const homeSrc = fs.readFileSync(home, 'utf8')
const cardSrc = fs.readFileSync(card, 'utf8')

test.group('example: plain edge.js', (group) => {
  let server: Server

  const messages = async (file: string, text?: string) => {
    const found = await server.diagnostics(server.open(file, text))

    return found.map((d) => d.message.replace(/\s+/g, ' '))
  }

  group.setup(async () => {
    server = await startServer(APP)

    return () => server.stop()
  })

  test('codegen goes to node_modules/.edge-lsp and no AdonisJS plug-in loads', ({ assert }) => {
    const typings = fs.readFileSync(path.join(APP, 'node_modules/.edge-lsp/views.d.ts'), 'utf8')
    assert.include(typings, "'components/greeting'")
    assert.isFalse(fs.existsSync(path.join(APP, '.adonisjs')))
    assert.isFalse(server.logs.some((l) => l.includes('adonis')))
  })

  test('the templates have no errors', async ({ assert }) => {
    const inHome = await messages(home)
    const inCard = await messages(card)
    assert.deepEqual(inHome, [])
    assert.deepEqual(inCard, [])
  })

  test('a name outside Props and misused edge.js globals are errors', async ({ assert }) => {
    const edited = homeSrc.replace(
      '{{ truncate(title, 20) }}',
      "{{ titel }} {{ truncat(title) }} {{ excerpt(title, 5) }} {{ excerpt(title, 'x') }}",
    )

    const found = await messages(home, edited)
    assert.isTrue(found.some((m) => /titel/.test(m)))
    assert.isTrue(found.some((m) => /truncat\b/.test(m)))
    const wrongArgument = found.filter((m) => /'string' is not assignable to parameter of type 'number'/.test(m))
    assert.lengthOf(wrongArgument, 1)
  })

  test('hover on an edge.js global shows its signature', async ({ assert }) => {
    const uri = server.open(home)
    const hover = await server.hover(uri, positionOf(homeSrc, 'truncate', 2))
    assert.match(JSON.stringify(hover), /length\?: number/)
  })

  test('component props are checked at the call site and inside the component', async ({ assert }) => {
    const wrongType = await messages(home, homeSrc.replace('{ name: user.name }', '{ name: 1 }'))
    assert.isTrue(wrongType.some((m) => /number/.test(m) && /string/.test(m)))
    const wrongName = await messages(home, homeSrc.replace('{ name: user.name }', '{ nme: user.name }'))
    assert.isTrue(wrongName.some((m) => /nme|name/.test(m)))
    const inside = await messages(card, cardSrc.replace('{{ name }}', '{{ name.toFixed() }}'))
    assert.isTrue(inside.some((m) => /toFixed/.test(m)))
  })

  test('go-to on a component tag opens its template', async ({ assert }) => {
    const uri = server.open(home)
    const found = await server.definitions(uri, positionOf(homeSrc, '@!greeting(', 3))
    assert.isTrue(found.some((d) => targetOf(d).endsWith('views/components/greeting.edge')))
  })
})
