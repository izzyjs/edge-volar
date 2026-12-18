// A project-local plug-in: the state of counter.edge is the Counter class, as a Livewire-like library would declare it.
export default {
  name: 'fixture',
  api: 3,
  activate() {
    return {
      views: ['resources/views'],
      emit: () => [
        {
          path: 'fixture.d.ts',
          content: "type CounterState = InstanceType<typeof import('../../app/counter.js').default>\n",
        },
      ],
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
        },
      ],
      stateFor: (rel) => (rel.endsWith('counter.edge') ? { type: 'CounterState', strict: true } : undefined),
    }
  },
}
