import { test } from '@japa/runner'
import { compile, shadowMap, transformElements, type ElementSyntax } from '../index.ts'

const edgeTags: ElementSyntax = {
  prefix: 'x-',
  tag: 'component',
  name: 'view',
  disks: true,
  slot: 'x-slot',
  verbatim: ['wire:', 'x-', '@', 'v-', 'data-'],
}

const transformed = (source: string, views: string[] = []) =>
  shadowMap(source, transformElements(source, [edgeTags], new Set(views))).text

test.group('elements: transform', () => {
  test('turns elements into the Edge tags edge-tags would produce', ({ assert }) => {
    assert.equal(
      transformed('<x-button :tone="variant" label="Save" disabled />\n', ['components/button']),
      '@!component(\'components/button\', { tone: variant, label: "Save", disabled: true })\n',
    )
    assert.equal(transformed('<ui::menu.item icon="plus" />\n'), '@!component(\'ui::menu/item\', { icon: "plus" })\n')
    assert.equal(transformed('<x-card>\n  body\n</x-card>\n'), "@component('card', {})\n  body\n@end\n")
    assert.equal(
      transformed('<x-card><x-slot:footer>Ok</x-slot:footer></x-card>\n'),
      "@component('card', {})\n@slot('footer')\nOk\n@end~\n\n@end\n",
    )
  })

  test('keeps framework attributes, camelCases the others and interpolates mustaches', ({ assert }) => {
    assert.equal(
      transformed(`<x-input wire:model="title" tooltip:position="top" label="Hi {{ name }}!" />\n`),
      '@!component(\'input\', { \'wire:model\': "title", tooltipPosition: "top", label: `Hi ${name}!` })\n',
    )
  })

  test('a folder component resolves without /index, as for component tags', ({ assert }) => {
    assert.equal(
      transformed('<x-ui.menu />\n', ['components/ui/menu/index']),
      "@!component('components/ui/menu', {})\n",
    )
  })

  test('leaves unclosed elements and plain HTML alone', ({ assert }) => {
    const source = '<x-card>\n<div class="x">no closing tag</div>\n'
    assert.isUndefined(transformElements(source, [edgeTags], new Set()))
  })

  test('maps what the template wrote back to it', ({ assert }) => {
    const source = '<p>hi</p> <x-button :tone="variant" size="xl" />\n'
    const map = shadowMap(source, transformElements(source, [edgeTags], new Set()))
    const at = (needle: string) => map.point(map.text.indexOf(needle))
    assert.equal(at('variant'), source.indexOf('variant'))
    assert.equal(at('"xl"'), source.indexOf('"xl"'))
    assert.equal(at('size'), source.indexOf('size'))
    assert.isUndefined(at('@!component'))
  })
})

test.group('elements: compile', () => {
  test('element props reach the component call, expressions mapped in their scope', ({ assert }) => {
    const source = '@each(item in items)\n  <x-badge :label="item.name" />\n@end\n'
    const gen = compile(source, { elements: [edgeTags] })
    assert.include(gen.text, "__component('badge', { label: item.name })")
    const mapped = gen.mappings.find((m) => gen.text.slice(m.generatedOffsets[0]).startsWith('item.name'))
    assert.equal(mapped?.sourceOffsets[0], source.indexOf('item.name'))
  })

  test('a plug-in tag with a typed call checks its arguments', ({ assert }) => {
    const livewire: ElementSyntax = { prefix: 'livewire:', tag: 'livewire', name: 'name' }

    const gen = compile('<livewire:counter count="5" />\n', {
      elements: [livewire],
      tags: { livewire: { block: true, seekable: true, call: '__livewire' } },
    })

    assert.include(gen.text, '__livewire(\'counter\', { count: "5" });')
  })

  test('errors on a quoted name, key or interpolated value start on the template', ({ assert }) => {
    const livewire: ElementSyntax = { prefix: 'livewire:', tag: 'livewire', name: 'name', verbatim: ['wire:'] }
    const source = '<livewire:countr wire:key="k" label="Hi {{ who }}" />\n'

    const gen = compile(source, {
      elements: [livewire],
      tags: { livewire: { block: true, seekable: true, call: '__livewire' } },
    })

    const sourceOf = (generated: string) =>
      gen.mappings.find((m) => gen.text.slice(m.generatedOffsets[0]).startsWith(generated))?.sourceOffsets[0]

    assert.equal(sourceOf("'countr'"), source.indexOf('countr'))
    assert.equal(sourceOf("'wire:key'"), source.indexOf('wire:key'))
    assert.equal(sourceOf('`Hi '), source.indexOf('"Hi'))
  })

  test('the HTML view keeps the element as written', ({ assert }) => {
    const source = '<x-button label="Save" />\n'
    assert.equal(compile(source, { elements: [edgeTags] }).html, source)
  })
})
