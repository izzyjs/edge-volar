// edge-runtime.d.ts (ambient, shipped by the core package)
type __EachItem<T> = T extends readonly (infer U)[]
  ? [U, number]
  : T extends Map<infer K, infer V>
    ? [V, K]
    : T extends Record<string, infer V>
      ? [V, string]
      : [any, any]

declare function __e(value: unknown): void
declare function __each<T>(value: T): Iterable<__EachItem<T>>
declare function __loose(state: any): any
declare function __slot(...args: any[]): void
declare function __include(name: string, state?: any): void
declare function __tag(name: string, ...args: any[]): void

interface EdgeComponents {}

declare function __component<K extends string>(
  name: K,
  props?: K extends keyof EdgeComponents ? EdgeComponents[K] : Record<string, any>,
): void
type __PropsNotState<P, S> = [keyof P & keyof S] extends [never] ? true : `already component state, remove from Props: ${keyof P & keyof S & string}`
