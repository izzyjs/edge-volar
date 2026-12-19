// examples/adonis_livewire: AdonisJS + adonisjs-livewire + @izzyjs/edge-tags + Izzy UI, with the plug-ins those
// packages publish (edgeLsp fields). Needs `npm run setup:examples` (Livewire codegen). Edits stay in memory.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from '@japa/runner'
import { at, positionOf, startServer, targetOf, type Server } from '../helpers/lsp_client.ts'

const APP = fileURLToPath(new URL('../../../../examples/adonis_livewire', import.meta.url))
const views = path.join(APP, 'resources/views')
const counter = path.join(views, 'livewire/counter.edge')
const home = path.join(views, 'pages/home.edge')
const counterSrc = fs.readFileSync(counter, 'utf8')
const homeSrc = fs.readFileSync(home, 'utf8')

test.group('example: AdonisJS + Livewire + edge-tags + Izzy UI', (group) => {
  let server: Server

  const messages = async (file: string, text?: string) => {
    const found = await server.diagnostics(server.open(file, text))

    return found.map((d) => ({ at: at(d.range.start), message: d.message.replace(/\s+/g, ' ') }))
  }

  group.setup(async () => {
    if (!fs.existsSync(path.join(APP, '.adonisjs/livewire/components.json'))) {
      throw new Error('examples/adonis_livewire has no Livewire codegen: run `npm run setup:examples` first')
    }

    server = await startServer(APP)

    return () => server.stop()
  })

  test('loads the plug-ins the installed packages publish', ({ assert }) => {
    const project = server.logs.find((l) => l.includes('project .')) ?? ''

    for (const name of ['livewire', 'edge-tags', 'izzy-ui', 'adonis']) {
      assert.include(project, name)
    }
  })

  test('the Livewire templates have no errors', async ({ assert }) => {
    for (const rel of ['livewire/counter.edge', 'livewire/posts.edge']) {
      const found = await messages(path.join(views, rel))
      assert.deepEqual(found, [], rel)
    }
  })

  test('a component template is typed by its class', async ({ assert }) => {
    const edited = counterSrc
      .replace('Somar {{ step }}', 'Somar {{ stpe }}')
      .replace("'wire:click': 'decrement'", "'wire:click': 'decremnt'")

    const found = await messages(counter, edited)
    assert.isTrue(found.some((d) => d.at === at(positionOf(edited, 'stpe')) && /Counter/.test(d.message)))
    assert.isTrue(found.some((d) => d.at === at(positionOf(edited, 'decremnt')) && /decrement/.test(d.message)))

    const uri = server.open(counter, counterSrc)
    const hover = await server.hover(uri, positionOf(counterSrc, '{{ count', 4))
    assert.match(JSON.stringify(hover), /number/)
    const toClass = await server.definitions(uri, positionOf(counterSrc, '{{ count', 4))
    assert.isTrue(toClass.some((d) => targetOf(d).endsWith('app/livewire/counter.ts')))
    const actions = await server.completions(uri, positionOf(counterSrc, "'wire:click': 'increment'", 16))
    assert.includeMembers(actions, ['increment', 'decrement', '$refresh'])
    assert.notInclude(actions, 'count')
  })

  test('<livewire:...> checks the component and the types of its props', async ({ assert }) => {
    const edited = homeSrc.replace(
      '</body>',
      '<livewire:counter count="5" class="mt-2" />\n<livewire:counter :count="5" />\n<livewire:countr />\n</body>',
    )

    const found = await messages(home, edited)
    assert.isTrue(found.some((d) => d.at === at(positionOf(edited, 'count="5"')) && /number/.test(d.message)))
    assert.isTrue(found.some((d) => d.at === at(positionOf(edited, 'countr')) && /countr/.test(d.message)))
    assert.lengthOf(found, 2, found.map((d) => d.message).join(' | '))
  })

  test('edge-tags elements are typed in their scope and open their component', async ({ assert }) => {
    const edited = counterSrc.replace('<ul>', '<x-ui.button :tone="stpe" title="Hi {{ step }}" />\n  <ul>')
    const found = await messages(counter, edited)
    assert.isTrue(found.some((d) => d.at === at(positionOf(edited, 'stpe')) && /Counter/.test(d.message)))
    assert.lengthOf(found, 1, found.map((d) => d.message).join(' | '))

    const uri = server.open(counter, edited)
    const toComponent = await server.definitions(uri, positionOf(edited, '<x-ui.button', 5))
    assert.isTrue(toComponent.some((d) => targetOf(d).endsWith('components/ui/button.edge')))
  })

  test('Izzy UI checks component props and completes their values', async ({ assert }) => {
    const edited = counterSrc
      .replace("size: 'md'", "size: 'xl'")
      .replace("appearance: 'outline'", "apperance: 'outline'")
      .replace(
        '<ul>',
        '<x-ui.button tone="roxo" aria-label="Save" />\n  <x-ui.menu trigger="Actions" bogus="1" />\n  <ul>',
      )

    const found = await messages(counter, edited)
    assert.isTrue(found.some((d) => d.at === at(positionOf(edited, "size: 'xl'")) && /xl/.test(d.message)))
    assert.isTrue(
      found.some((d) => d.at === at(positionOf(edited, "apperance: 'outline'")) && /apperance/.test(d.message)),
    )
    assert.isTrue(found.some((d) => d.at === at(positionOf(edited, 'tone="roxo"')) && /roxo/.test(d.message)))
    assert.isTrue(found.some((d) => d.at === at(positionOf(edited, 'bogus="1"')) && /bogus/.test(d.message)))
    assert.lengthOf(found, 4, found.map((d) => d.message).join(' | '))

    const uri = server.open(counter, counterSrc)
    const tones = await server.completions(uri, positionOf(counterSrc, "tone: 'brand'", 7))
    assert.includeMembers(tones, ['brand', 'neutral', 'danger', 'success', 'warning', 'info'])
  })

  test('render() data reaches the template state, typed', async ({ assert }) => {
    const edited = counterSrc.replace('Total: {{ total }}', 'Total: {{ totl }}')
    const found = await messages(counter, edited)
    assert.isTrue(found.some((d) => d.at === at(positionOf(edited, 'totl')) && /total/.test(d.message)))

    const uri = server.open(counter, counterSrc)
    const hover = await server.hover(uri, positionOf(counterSrc, '{{ total', 4))
    assert.match(JSON.stringify(hover), /number/)
  })

  test('Izzy declares svg() and types the forwarded and folder components', async ({ assert }) => {
    const additions = [
      "{{ svg('lucide:plus') }}",
      "@svg('lucide:minus')",
      '{{ svg(1) }}',
      "@!ui.dialog.trigger({ appearance: 'outlin' })",
      "@!ui.inputGroup({ lable: 'Search' })",
    ].join('\n  ')

    const edited = counterSrc.replace('<ul>', `${additions}\n  <ul>`)
    const found = await messages(counter, edited)
    const on = (needle: string) => found.filter((d) => d.at === at(positionOf(edited, needle)))

    // svg() is a global with a signature: a name passes, a number does not
    assert.lengthOf(on("svg('lucide:plus')"), 0)
    assert.lengthOf(on("'lucide:minus'"), 0)
    assert.lengthOf(on('1) }}'), 1)
    // dialog.trigger takes the button's props; input-group is typed (its docs heading reads `input-group props`)
    assert.isTrue(found.some((d) => /outlin/.test(d.message)))
    assert.isTrue(found.some((d) => /lable/.test(d.message)))
    assert.lengthOf(found, 3, found.map((d) => d.message).join(' | '))
  })
})
