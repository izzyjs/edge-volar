export default class Counter {
  count = 0
  items: { id: number; name: string }[] = []

  increment() {
    this.count++
  }
}
