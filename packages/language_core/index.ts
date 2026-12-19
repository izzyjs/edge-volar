export { compile, tokenize, blankHtml, directivePattern, CORE_TAGS } from './src/compiler.ts'

export { edgeLanguagePlugin, type EdgeVirtualCode } from './src/language_plugin.ts'

export { transformElements, shadowMap, viewPath, type ShadowPiece } from './src/elements.ts'

export { listComponentTags } from './src/components.ts'

export { RUNTIME_DTS, EDGE_GLOBALS, GLOBAL_TYPES } from './src/runtime_dts.ts'

export { propsBlock, viewTypes, listViews } from './src/views_codegen.ts'

export {
  OUT_DIR,
  discoverPluginEntries,
  loadPlugins,
  sync,
  contextFor,
  configPlugin,
  viewsDirs,
  viewsPlugin,
} from './src/plugins.ts'

export { definePlugin, API_VERSION, SUPPORTED_APIS } from './src/define_plugin.ts'

export type * from './src/types.ts'
