import { Component } from 'adonisjs-livewire'

export default class Counter extends Component {
  count = 0

  step = 1
  
  items: { name: string; qty: number }[] = [
    { name: 'Café', qty: 2 },
    { name: 'Pão', qty: 5 },
  ]

  increment() {
    this.count += this.step
  }

  decrement() {
    this.count -= this.step
  }

  async render() {
    return this.view.render('livewire/counter', { total: this.count * this.step })
  }
}
