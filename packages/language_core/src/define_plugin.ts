import type { EdgePlugin } from './types.ts'

/** Latest version of the plug-in contract. 3 adds `directives`. */
export const API_VERSION = 3

/** Versions this server loads; a plug-in with another `api` is skipped. */
export const SUPPORTED_APIS: readonly number[] = [2, 3]

/** Identity helper that types a plug-in. See docs/plugins.md for the contract. */
export function definePlugin(plugin: EdgePlugin): EdgePlugin {
  return plugin
}
