// A project-local plug-in: the state of counter.edge is the Counter class, as a Livewire-like library would declare it.
import fs from 'node:fs'
import path from 'node:path'

export default {
  name: 'fixture',
  api: 3,
  activate({ root }) {
    return {
      views: ['resources/views'],
      // fixture.json stands in for a library's manifest: its version ends up in what the plug-in emits
      watch: ['fixture.json'],
      emit: () => {
        const manifest = path.join(root, 'fixture.json')
        const version = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')).version : 0
        // `total` is copied from app/counter.ts (like Livewire's render() data): `// @source` points back at it
        const state = [
          "type CounterState = InstanceType<typeof import('../../app/counter.js').default> & {",
          '  // @source ../../app/counter.ts:2:3',
          '  total: number',
          '}',
        ].join('\n')
        return [{ path: 'fixture.d.ts', content: `// manifest ${version}\n${state}\n` }]
      },
      // Livewire-like attributes: wire:click names a method, wire:model a property, wire:key nothing
      directives: [
        {
          prefix: 'wire:',
          label: 'Fixture',
          directives: [
            ['wire:click', 'Call a method on click'],
            ['wire:model', 'Bind a property'],
            ['wire:key', 'Stable key'],
          ],
          target: (d) => (d.startsWith('model') ? 'properties' : d === 'key' ? undefined : 'methods'),
          extraMethods: [['$refresh', 'Re-render']],
          isHiddenMethod: (name) => name === 'mount',
          references: [{ name: 'Fixture Docs', url: 'https://example.com/wire' }],
        },
      ],
      componentDocs: {
        'components/ui/button': {
          title: 'Button',
          source: 'fixture-ui',
          description: 'Pill-shaped button with tones and sizes.',
          slots: [{ name: 'main', description: 'The label.' }],
          references: [{ name: 'Fixture UI Docs', url: 'https://example.com/ui/button' }],
        },
      },
      // edge-tags-like elements: <x-ui.button size="sm" /> is the component components/ui/button
      elements: [{ prefix: 'x-', tag: 'component', name: 'view', disks: true, slot: 'x-slot', verbatim: ['wire:'] }],
      // like Livewire's components.json: fixture.json may list the typed views (default: counter.edge)
      stateFor: (rel) => {
        const manifest = path.join(root, 'fixture.json')
        const typed = fs.existsSync(manifest) ? (JSON.parse(fs.readFileSync(manifest, 'utf8')).typed ?? ['counter.edge']) : ['counter.edge']
        return typed.some((view) => rel.endsWith(view)) ? { type: 'CounterState', strict: true } : undefined
      },
    }
  },
}
