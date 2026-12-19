import { forEachEmbeddedCode } from '@volar/language-core'
import ts from 'typescript'
import { compile } from './compiler.ts'
import type { CompileContext, EdgeDiagnostic } from './types.ts'
import type { CodeInformation, IScriptSnapshot, LanguagePlugin, VirtualCode } from '@volar/language-core'
import type {} from '@volar/typescript'
import type { URI } from 'vscode-uri'

export interface EdgeVirtualCode extends VirtualCode {
  readonly diagnostics: EdgeDiagnostic[]
}

const whole = (length: number, data: CodeInformation) => [
  { sourceOffsets: [0], generatedOffsets: [0], lengths: [length], data },
]

/** Volar language plug-in for .edge files: a TypeScript code and an HTML code embedded in each template. */
export function edgeLanguagePlugin(getCtx: (fileName: string) => CompileContext): LanguagePlugin<URI> {
  const build = (uri: URI, snapshot: IScriptSnapshot): EdgeVirtualCode => {
    const source = snapshot.getText(0, snapshot.getLength())
    const gen = compile(source, getCtx(uri.fsPath ?? uri.path))

    return {
      id: 'root',
      languageId: 'edge',
      snapshot,
      diagnostics: gen.diagnostics,
      mappings: whole(source.length, {
        verification: true,
        completion: true,
        semantic: false,
        navigation: true,
        structure: false,
        format: false,
      }),
      embeddedCodes: [
        {
          id: 'ts',
          languageId: 'typescript',
          snapshot: ts.ScriptSnapshot.fromString(gen.text),
          mappings: gen.mappings,
          embeddedCodes: [],
        },
        {
          id: 'html',
          languageId: 'html',
          snapshot: ts.ScriptSnapshot.fromString(gen.html),
          mappings: whole(source.length, {
            verification: false,
            completion: true,
            semantic: true,
            navigation: true,
            structure: true,
            format: false,
          }),
          embeddedCodes: [],
        },
      ],
    }
  }

  return {
    getLanguageId: (uri) => (uri.path.endsWith('.edge') ? 'edge' : undefined),
    createVirtualCode: (uri, languageId, snapshot) => (languageId === 'edge' ? build(uri, snapshot) : undefined),
    updateVirtualCode: (uri, _code, snapshot) => build(uri, snapshot),
    typescript: {
      extraFileExtensions: [{ extension: 'edge', isMixedContent: true, scriptKind: ts.ScriptKind.Deferred }],
      getServiceScript(root) {
        for (const code of forEachEmbeddedCode(root)) {
          if (code.id === 'ts') {
            return { code, extension: '.ts', scriptKind: ts.ScriptKind.TS }
          }
        }

        return undefined
      },
    },
  }
}
