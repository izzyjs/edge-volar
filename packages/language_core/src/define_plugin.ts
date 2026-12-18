import type { EdgePlugin } from './types.ts'

/** Version of the plug-in contract this server speaks. A plug-in with another `api` is skipped. */
export const API_VERSION = 2

/** Identity helper that types a plug-in. See docs/plugins.md for the contract. */
export function definePlugin(plugin: EdgePlugin): EdgePlugin {
  return plugin
}
