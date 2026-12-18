// what plug-ins would contribute (Izzy: ButtonProps; Livewire: component state)
interface ButtonProps {
  tone?: 'primary' | 'danger' | 'neutral'
  size?: 'sm' | 'md'
  class?: string
}

interface EdgeComponents {
  'ui/button': ButtonProps
}

interface CounterView {
  count: number
  maybe: string | null
  items: { id: number; name: string }[]
  increment(): void
}
