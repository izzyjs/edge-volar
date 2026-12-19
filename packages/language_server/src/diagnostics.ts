// Reports Edge syntax errors collected during tokenization (unclosed block tags, missing parens/braces...).
import { URI } from 'vscode-uri'
import type { LanguageServicePlugin } from '@volar/language-service'
import type { EdgeVirtualCode } from 'edge-volar'

const SEVERITY_ERROR = 1

export function edgeDiagnosticsPlugin(): LanguageServicePlugin {
  return {
    name: 'edge-diagnostics',
    capabilities: { diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false } },
    create(context) {
      return {
        provideDiagnostics(document) {
          if (document.languageId !== 'edge') {
            return undefined
          }

          const uri = URI.parse(document.uri)
          const decoded = context.decodeEmbeddedDocumentUri(uri)
          const sourceUri = decoded ? decoded[0] : uri
          const root = context.language.scripts.get(sourceUri)?.generated?.root as EdgeVirtualCode | undefined

          if (!root?.diagnostics?.length) {
            return []
          }

          return root.diagnostics.map((d) => ({
            range: { start: document.positionAt(d.start), end: document.positionAt(d.end) },
            severity: SEVERITY_ERROR,
            source: 'edge',
            code: d.code,
            message: d.message,
          }))
        },
      }
    },
  }
}
