// Volar LanguageServicePlugin for Hybrid Mode: delegates TypeScript queries (diagnostics, hover, completions,
// go-to-definition, and state members) to VS Code's warm tsserver via edge-volar-ts-plugin (`_edge:*`).
import fs from 'node:fs'
import { URI } from 'vscode-uri'
import type {
  EdgeTsBaseArgs,
  EdgeTsCompletionResult,
  EdgeTsDiagnosticItem,
  EdgeTsHoverResult,
  EdgeTsStateMember,
  EdgeTsDefinitionResult,
} from './ts_plugin.ts'
import type {
  CompletionItem,
  CompletionItemKind,
  LanguageServicePlugin,
  LocationLink,
  Position,
} from '@volar/language-service'
import type { DirectiveSet, DirectiveTarget } from 'edge-volar'
import type ts from 'typescript'

export type TsServerRequester = <T = unknown>(command: string, args: unknown) => Promise<T | null>

export interface HybridProjectInfo {
  root: string
  extraDts: string[]
  dtsVersion: number
  directives: DirectiveSet[]
}

const KIND = { method: 2, field: 5, value: 12 } as const

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Maps TypeScript's ScriptElementKind string to LSP CompletionItemKind
function tsKindToLsp(kind: string): CompletionItemKind {
  switch (kind) {
    case 'method':
    case 'member function':
      return 2
    case 'function':
    case 'local function':
      return 3
    case 'constructor':
      return 4
    case 'property':
    case 'getter':
    case 'setter':
    case 'JSX attribute':
      return 5
    case 'var':
    case 'local var':
    case 'let':
    case 'const':
    case 'parameter':
      return 6
    case 'class':
    case 'local class':
      return 7
    case 'interface':
      return 8
    case 'module':
    case 'external module name':
      return 9
    case 'enum':
      return 13
    case 'keyword':
      return 14
    case 'enum member':
      return 20
    case 'type parameter':
      return 25
    default:
      return 1
  }
}

// TypeScript DiagnosticCategory (0=Warning, 1=Error, 2=Suggestion, 3=Message) -> LSP DiagnosticSeverity
function tsCategoryToSeverity(category: number): 1 | 2 | 3 | 4 {
  if (category === 1) {
    return 1
  }

  if (category === 0) {
    return 2
  }

  if (category === 3) {
    return 3
  }

  return 4
}

function partsToString(parts: ts.SymbolDisplayPart[] | undefined): string {
  return (parts ?? []).map((p) => p.text).join('')
}

function formatHoverMarkdown(hover: EdgeTsHoverResult): string {
  const sections: string[] = []
  const display = partsToString(hover.displayParts).trim()

  if (display) {
    sections.push(`\`\`\`typescript\n${display}\n\`\`\``)
  }

  const doc = partsToString(hover.documentation).trim()

  if (doc) {
    sections.push(doc)
  }

  for (const tag of hover.tags ?? []) {
    const text = partsToString(tag.text).trim()
    sections.push(text ? `*@${tag.name}* — ${text}` : `*@${tag.name}*`)
  }

  return sections.join('\n\n')
}

function offsetToPosition(text: string, offset: number): Position {
  const clamped = Math.min(Math.max(offset, 0), text.length)
  let line = 0
  let lineStart = 0

  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line += 1
      lineStart = i + 1
    }
  }

  return { line, character: clamped - lineStart }
}

function directiveItems(set: DirectiveSet, start: Position, end: Position, html: boolean): CompletionItem[] {
  return set.directives.map(([name, doc], i) => {
    const value = html && set.target(name.slice(set.prefix.length))

    return {
      label: name,
      kind: KIND.value,
      detail: set.label,
      documentation: doc,
      filterText: name,
      sortText: String(i).padStart(2, '0'),
      textEdit: { range: { start, end }, newText: value ? `${name}="$1"` : name },
      insertTextFormat: value ? 2 : 1,
      ...(value && { command: { title: 'suggest', command: 'editor.action.triggerSuggest' } }),
    }
  })
}

function memberItems(
  members: EdgeTsStateMember[],
  want: 'all' | DirectiveTarget,
  active?: DirectiveSet,
): CompletionItem[] {
  const items: CompletionItem[] = []

  for (const m of members) {
    const callable = m.isMethod && !active?.isHiddenMethod?.(m.name)
    const fits = want === 'methods' ? callable : want === 'all' || !m.isMethod

    if (!fits) {
      continue
    }

    items.push({
      label: m.name,
      kind: m.isMethod ? KIND.method : KIND.field,
      detail: m.detail,
      sortText: `0${m.name}`,
    })
  }

  if (want === 'methods') {
    for (const [name, doc] of active?.extraMethods ?? []) {
      items.push({
        label: name,
        kind: KIND.method,
        detail: active?.label,
        documentation: doc,
        sortText: `1${name}`,
      })
    }
  }

  return items
}

export const virtualTsPath = (edgeFsPath: string) => `${edgeFsPath.replaceAll('\\', '/')}.__edge__.ts`

export function edgeHybridTsPlugin(
  request: TsServerRequester,
  projectOf: (fileName: string) => HybridProjectInfo | undefined,
): LanguageServicePlugin {
  return {
    name: 'edge-hybrid-ts',
    capabilities: {
      diagnosticProvider: { interFileDependencies: true, workspaceDiagnostics: false },
      hoverProvider: true,
      definitionProvider: true,
      completionProvider: { triggerCharacters: ['.', '"', "'", '`', '/', '@', '<', '#', ':'] },
    },
    create(context) {
      const baseArgsFor = (
        sourceUri: URI,
        tsText: string,
      ): { info: HybridProjectInfo; args: EdgeTsBaseArgs } | undefined => {
        if (!sourceUri.path.endsWith('.edge')) {
          return undefined
        }

        const info = projectOf(sourceUri.fsPath)

        if (!info) {
          return undefined
        }

        return {
          info,
          args: {
            file: virtualTsPath(sourceUri.fsPath),
            text: tsText,
            projectRoot: info.root,
            extraDts: info.extraDts,
            dtsVersion: info.dtsVersion,
          },
        }
      }

      return {
        async provideDiagnostics(document) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const ctx = baseArgsFor(decoded[0], document.getText())

          if (!ctx) {
            return undefined
          }

          const res = await request<{ items?: EdgeTsDiagnosticItem[] }>('_edge:diagnostics', ctx.args)

          return (res?.items ?? []).map((d) => {
            const tags: (1 | 2)[] = []

            if (d.unnecessary) {
              tags.push(1)
            }

            if (d.deprecated) {
              tags.push(2)
            }

            return {
              range: {
                start: document.positionAt(d.start),
                end: document.positionAt(d.start + d.length),
              },
              severity: tsCategoryToSeverity(d.category),
              source: 'ts',
              code: d.code,
              message: d.message,
              ...(tags.length && { tags }),
            }
          })
        },

        async provideHover(document, position) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const ctx = baseArgsFor(decoded[0], document.getText())

          if (!ctx) {
            return undefined
          }

          const res = await request<EdgeTsHoverResult>('_edge:hover', {
            ...ctx.args,
            offset: document.offsetAt(position),
          })

          if (!res) {
            return undefined
          }

          const value = formatHoverMarkdown(res)

          if (!value) {
            return undefined
          }

          return {
            contents: { kind: 'markdown', value },
            range: {
              start: document.positionAt(res.start),
              end: document.positionAt(res.start + res.length),
            },
          }
        },

        async provideCompletionItems(document, position, completionContext) {
          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded || !decoded[0].path.endsWith('.edge')) {
            return undefined
          }

          const info = projectOf(decoded[0].fsPath)

          if (!info) {
            return undefined
          }

          // HTML attribute directives (`<input wire:|>` and `<button wire:click="inc|">`)
          if (document.languageId === 'html') {
            const before = document.getText({ start: { line: position.line, character: 0 }, end: position })
            const insideTag = before.lastIndexOf('<') > before.lastIndexOf('>')
            let want: DirectiveTarget | undefined
            let active: DirectiveSet | undefined

            for (const set of info.directives) {
              const prefix = escapeRegExp(set.prefix)
              const typing = new RegExp(`\\s(${prefix}[\\w.:-]*)$`).exec(before)?.[1]

              if (typing && insideTag) {
                const start = { line: position.line, character: position.character - typing.length }

                return { isIncomplete: false, items: directiveItems(set, start, position, true) }
              }

              const directive = new RegExp(`(?<![\\w-])${prefix}([a-z][\\w.-]*)\\s*=\\s*["'][^"']*$`).exec(before)?.[1]
              want = directive ? set.target(directive) : undefined

              if (want) {
                active = set
                break
              }
            }

            if (!want) {
              return undefined
            }

            const tsCode = context.language.scripts.get(decoded[0])?.generated?.embeddedCodes.get('ts')

            if (!tsCode) {
              return undefined
            }

            const tsText = tsCode.snapshot.getText(0, tsCode.snapshot.getLength())
            const ctx = baseArgsFor(decoded[0], tsText)

            if (!ctx) {
              return undefined
            }

            const res = await request<{ members?: EdgeTsStateMember[] }>('_edge:stateMembers', {
              ...ctx.args,
              want,
              skipHoisted: false,
            })

            return { isIncomplete: false, items: memberItems(res?.members ?? [], want, active) }
          }

          if (document.languageId !== 'typescript') {
            return undefined
          }

          const ctx = baseArgsFor(decoded[0], document.getText())

          if (!ctx) {
            return undefined
          }

          const res = await request<EdgeTsCompletionResult>('_edge:completions', {
            ...ctx.args,
            offset: document.offsetAt(position),
            triggerCharacter: completionContext.triggerCharacter,
          })

          if (!res) {
            return undefined
          }

          // `'wire:|'` as a component argument object key
          if (res.stateSlot?.isDirectiveKey && res.stateSlot.keySpan && res.stateSlot.keyText !== undefined) {
            const keyText = res.stateSlot.keyText
            const keySet = info.directives.find((d) => keyText.startsWith(d.prefix.slice(0, -1)))

            if (keySet) {
              const start = document.positionAt(res.stateSlot.keySpan.start)

              return { isIncomplete: false, items: directiveItems(keySet, start, position, false) }
            }
          }

          const items: CompletionItem[] = []
          const seen = new Set<string>()

          // State members (template expressions or component-arg directive values)
          if (res.stateSlot && res.stateMembers) {
            let want: 'all' | DirectiveTarget | undefined = res.stateSlot.want
            let active: DirectiveSet | undefined

            if (res.stateSlot.directiveKey) {
              const key = res.stateSlot.directiveKey
              active = info.directives.find((d) => key.startsWith(d.prefix))
              want = active ? active.target(key.slice(active.prefix.length)) : undefined
            }

            if (want) {
              const memberList = memberItems(res.stateMembers, want, active)
              const quote = res.stateSlot.quoted
              const span = res.stateSlot.editSpan

              for (const item of memberList) {
                if (quote && span) {
                  item.textEdit = {
                    range: {
                      start: document.positionAt(span.start),
                      end: document.positionAt(span.start + span.length),
                    },
                    newText: quote + item.label + quote,
                  }
                }

                seen.add(item.label)
                items.push(item)
              }

              // Inside a directive string value, return only matching members (no random TS keywords)
              if (res.stateSlot.directiveKey) {
                return { isIncomplete: false, items }
              }
            }
          }

          for (const e of res.entries) {
            if (e.source || e.name.startsWith('__') || seen.has(e.name)) {
              continue
            }

            seen.add(e.name)

            const item: CompletionItem = {
              label: e.name,
              kind: tsKindToLsp(e.kind),
              sortText: e.sortText,
            }

            if (e.insertText !== undefined) {
              if (e.replacementSpan) {
                item.textEdit = {
                  range: {
                    start: document.positionAt(e.replacementSpan.start),
                    end: document.positionAt(e.replacementSpan.start + e.replacementSpan.length),
                  },
                  newText: e.insertText,
                }
              } else {
                item.insertText = e.insertText
              }

              if (e.isSnippet) {
                item.insertTextFormat = 2
              }
            }

            items.push(item)
          }

          return { isIncomplete: false, items }
        },

        async provideDefinition(document, position) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const ctx = baseArgsFor(decoded[0], document.getText())

          if (!ctx) {
            return undefined
          }

          const res = await request<EdgeTsDefinitionResult>('_edge:definition', {
            ...ctx.args,
            offset: document.offsetAt(position),
          })

          if (!res?.definitions.length) {
            return undefined
          }

          const originSelectionRange = {
            start: document.positionAt(res.textSpan.start),
            end: document.positionAt(res.textSpan.start + res.textSpan.length),
          }

          const links: LocationLink[] = []

          for (const def of res.definitions) {
            const normDef = def.fileName.replaceAll('\\', '/')

            if (normDef === ctx.args.file) {
              const start = document.positionAt(def.start)
              const end = document.positionAt(def.start + def.length)
              links.push({
                originSelectionRange,
                targetUri: document.uri,
                targetRange: { start, end },
                targetSelectionRange: { start, end },
              })
              continue
            }

            let targetText = ''

            try {
              targetText = fs.readFileSync(def.fileName, 'utf8')
            } catch {
              continue
            }

            const targetSelectionRange = {
              start: offsetToPosition(targetText, def.start),
              end: offsetToPosition(targetText, def.start + def.length),
            }

            const targetRange =
              def.contextStart !== undefined && def.contextLength !== undefined
                ? {
                    start: offsetToPosition(targetText, def.contextStart),
                    end: offsetToPosition(targetText, def.contextStart + def.contextLength),
                  }
                : targetSelectionRange

            links.push({
              originSelectionRange,
              targetUri: URI.file(def.fileName).toString(),
              targetRange,
              targetSelectionRange,
            })
          }

          return links
        },
      }
    },
  }
}
