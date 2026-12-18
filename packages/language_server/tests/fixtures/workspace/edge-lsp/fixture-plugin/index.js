// A project-local plug-in: the state of counter.edge is the Counter class, as a Livewire-like library would declare it.
export default {
  name: 'fixture',
  api: 2,
  activate() {
    return {
      views: ['resources/views'],
      emit: () => [
        {
          path: 'fixture.d.ts',
          content: "type CounterState = InstanceType<typeof import('../../app/counter.js').default>\n",
        },
      ],
      stateFor: (rel) => (rel.endsWith('counter.edge') ? { type: 'CounterState', strict: true } : undefined),
    }
  },
}
