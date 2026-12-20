// Volar LanguageServicePlugin for Hybrid Mode: delegates TypeScript queries (diagnostics, hover, completions + resolve,
// go-to-definition, references, rename, signature help, document highlight, and state members) to VS Code's warm
// tsserver via edge-volar-ts-plugin (`_edge:*`).
import fs from 'node:fs'
import { URI } from 'vscode-uri'
import type {
  EdgeTsBaseArgs,
  EdgeTsCompletionDetailsResult,
  EdgeTsCompletionResult,
  EdgeTsDefinitionResult,
  EdgeTsDiagnosticItem,
  EdgeTsHighlightSpan,
  EdgeTsHoverResult,
  EdgeTsNeedText,
  EdgeTsReferenceLocation,
  EdgeTsRenameResult,
  EdgeTsSignatureHelpResult,
  EdgeTsStateMember,
} from './ts_plugin.ts'
import type {
  CancellationToken,
  CompletionItem,
  CompletionItemKind,
  DocumentHighlight,
  LanguageServicePlugin,
  Location,
  LocationLink,
  Position,
  TextEdit,
} from '@volar/language-service'
import type { DirectiveSet, DirectiveTarget } from 'edge-volar'
import type ts from 'typescript'

export type TsServerRequester = <T = unknown>(
  command: string,
  args: unknown,
  token?: CancellationToken,
) => Promise<T | null>

export interface HybridProjectInfo {
  root: string
  extraDts: string[]
  dtsVersion: number
  directives: DirectiveSet[]
}

interface HybridCompletionData {
  sourceUri: string
  version: number
  offset: number
  name: string
  source?: string
  data?: ts.CompletionEntryData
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

/** Converts TypeScript SymbolDisplayParts to Markdown, formatting `{@link ...}` parts cleanly. */
function partsToMarkdown(parts: ts.SymbolDisplayPart[] | undefined): string {
  if (!parts?.length) {
    return ''
  }

  let out = ''
  let i = 0

  while (i < parts.length) {
    const part = parts[i]

    if (part.kind === 'link') {
      // Collect linkName and optional linkText until closing link part (`}`)
      let target = ''
      let label = ''
      i += 1

      while (i < parts.length && parts[i].kind !== 'link') {
        if (parts[i].kind === 'linkName') {
          target += parts[i].text
        } else if (parts[i].kind === 'linkText') {
          label += parts[i].text
        }

        i += 1
      }

      const trimmedTarget = target.trim()
      const trimmedLabel = label.trim()

      if (/^https?:\/\//.test(trimmedTarget)) {
        out += `[${trimmedLabel || trimmedTarget}](${trimmedTarget})`
      } else if (trimmedTarget) {
        out += trimmedLabel ? `${trimmedLabel} (\`${trimmedTarget}\`)` : `\`${trimmedTarget}\``
      }
    } else {
      out += part.text
    }

    i += 1
  }

  return out
}

function formatTagMarkdown(tag: ts.JSDocTagInfo): string {
  const parts = tag.text ?? []

  if (tag.name === 'param' || tag.name === 'template') {
    const namePart = parts.find((p) => p.kind === 'parameterName' || p.kind === 'typeParameterName')

    const rest = partsToMarkdown(parts.filter((p) => p !== namePart))
      .replace(/^\s*[-—]?\s*/, '')
      .trim()

    if (namePart) {
      return rest ? `_@${tag.name}_ \`${namePart.text}\` — ${rest}` : `_@${tag.name}_ \`${namePart.text}\``
    }
  }

  const text = partsToMarkdown(parts).trim()

  if (tag.name === 'default' && text) {
    return `_@default_ \`${text}\``
  }

  return text ? `_@${tag.name}_ — ${text}` : `_@${tag.name}_`
}

function formatDocsMarkdown(
  displayParts: ts.SymbolDisplayPart[] | undefined,
  documentation: ts.SymbolDisplayPart[] | undefined,
  tags: ts.JSDocTagInfo[] | undefined,
  includeCodeBlock = true,
): string {
  const sections: string[] = []

  const display = (displayParts ?? [])
    .map((p) => p.text)
    .join('')
    .trim()

  if (includeCodeBlock && display) {
    sections.push(`\`\`\`typescript\n${display}\n\`\`\``)
  }

  const doc = partsToMarkdown(documentation).trim()

  if (doc) {
    sections.push(doc)
  }

  for (const tag of tags ?? []) {
    sections.push(formatTagMarkdown(tag))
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

export const VIRTUAL_TS_SUFFIX = '.__edge__.ts'

export const virtualTsPath = (edgeFsPath: string) => `${edgeFsPath.replaceAll('\\', '/')}${VIRTUAL_TS_SUFFIX}`

const isNeedText = (res: unknown): res is EdgeTsNeedText => {
  if (!res || typeof res !== 'object') {
    return false
  }

  return 'needText' in res && (res as EdgeTsNeedText).needText === true
}

export function edgeHybridTsPlugin(
  request: TsServerRequester,
  projectOf: (fileName: string) => HybridProjectInfo | undefined,
): LanguageServicePlugin {
  // Tracks the last virtual TS text sent per file so unchanged hover/completion calls skip resending full text.
  const syncedFiles = new Map<string, { version: number; text: string }>()

  return {
    name: 'edge-hybrid-ts',
    capabilities: {
      diagnosticProvider: { interFileDependencies: true, workspaceDiagnostics: false },
      hoverProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      renameProvider: { prepareProvider: true },
      signatureHelpProvider: { triggerCharacters: ['(', ',', '<'], retriggerCharacters: [')'] },
      documentHighlightProvider: true,
      completionProvider: {
        triggerCharacters: ['.', '"', "'", '`', '/', '@', '<', '#', ':'],
        resolveProvider: true,
      },
    },
    create(context) {
      const prepareArgs = (
        sourceUri: URI,
        tsText: string,
        forceText = false,
      ): { info: HybridProjectInfo; args: EdgeTsBaseArgs; fullText: string } | undefined => {
        if (!sourceUri.path.endsWith('.edge')) {
          return undefined
        }

        const info = projectOf(sourceUri.fsPath)

        if (!info) {
          return undefined
        }

        const file = virtualTsPath(sourceUri.fsPath)
        const prev = syncedFiles.get(file)
        let version: number
        let includeText: boolean

        if (!prev || prev.text !== tsText) {
          version = (prev?.version ?? 0) + 1
          syncedFiles.set(file, { version, text: tsText })
          includeText = true
        } else {
          version = prev.version
          includeText = forceText
        }

        return {
          info,
          fullText: tsText,
          args: {
            file,
            version,
            ...(includeText && { text: tsText }),
            projectRoot: info.root,
            extraDts: info.extraDts,
            dtsVersion: info.dtsVersion,
          },
        }
      }

      /** Sends a `_edge:*` request, automatically retrying once with full text if tsserver restarted. */
      const query = async <T>(opts: {
        command: string
        sourceUri: URI
        tsText: string
        extra?: Record<string, unknown>
        token?: CancellationToken
      }): Promise<{ info: HybridProjectInfo; args: EdgeTsBaseArgs; data: T | null } | undefined> => {
        const ctx = prepareArgs(opts.sourceUri, opts.tsText, false)

        if (!ctx) {
          return undefined
        }

        const extra = opts.extra ?? {}
        let res = await request<T | EdgeTsNeedText>(opts.command, { ...ctx.args, ...extra }, opts.token)

        if (isNeedText(res)) {
          const retryCtx = prepareArgs(opts.sourceUri, opts.tsText, true)

          if (!retryCtx) {
            return undefined
          }

          res = await request<T | EdgeTsNeedText>(opts.command, { ...retryCtx.args, ...extra }, opts.token)

          if (isNeedText(res)) {
            return { info: retryCtx.info, args: retryCtx.args, data: null }
          }

          return { info: retryCtx.info, args: retryCtx.args, data: res }
        }

        return { info: ctx.info, args: ctx.args, data: res }
      }

      const toLocation = (
        loc: EdgeTsReferenceLocation,
        virtualFile: string,
        document: { uri: string; positionAt: (offset: number) => Position },
      ): Location | undefined => {
        const norm = loc.fileName.replaceAll('\\', '/')

        if (norm === virtualFile) {
          return {
            uri: document.uri,
            range: loc.range ?? {
              start: document.positionAt(loc.start),
              end: document.positionAt(loc.start + loc.length),
            },
          }
        }

        // Another open `.edge` template in the same Shadow LS: map to its embedded TS URI so Volar maps back to `.edge` (M1)
        if (norm.endsWith(VIRTUAL_TS_SUFFIX)) {
          if (!loc.range) {
            return undefined
          }

          const edgePath = loc.fileName.slice(0, -VIRTUAL_TS_SUFFIX.length)
          const embeddedUri = context.encodeEmbeddedDocumentUri(URI.file(edgePath), 'ts').toString()

          return { uri: embeddedUri, range: loc.range }
        }

        // Prefer the plugin-computed range (reflects live unsaved TS buffers, fixing A1)
        if (loc.range) {
          return { uri: URI.file(loc.fileName).toString(), range: loc.range }
        }

        let targetText = ''

        try {
          targetText = fs.readFileSync(loc.fileName, 'utf8')
        } catch {
          return undefined
        }

        return {
          uri: URI.file(loc.fileName).toString(),
          range: {
            start: offsetToPosition(targetText, loc.start),
            end: offsetToPosition(targetText, loc.start + loc.length),
          },
        }
      }

      return {
        async provideDiagnostics(document, token) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const out = await query<{ items?: EdgeTsDiagnosticItem[] }>({
            command: '_edge:diagnostics',
            sourceUri: decoded[0],
            tsText: document.getText(),
            token,
          })

          return (out?.data?.items ?? []).map((d) => {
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

        async provideHover(document, position, token) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const out = await query<EdgeTsHoverResult>({
            command: '_edge:hover',
            sourceUri: decoded[0],
            tsText: document.getText(),
            extra: { offset: document.offsetAt(position) },
            token,
          })

          const res = out?.data

          if (!res) {
            return undefined
          }

          const value = formatDocsMarkdown(res.displayParts, res.documentation, res.tags, true)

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

        async provideCompletionItems(document, position, completionContext, token) {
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

            const out = await query<{ members?: EdgeTsStateMember[] }>({
              command: '_edge:stateMembers',
              sourceUri: decoded[0],
              tsText,
              extra: { want, skipHoisted: false },
              token,
            })

            return { isIncomplete: false, items: memberItems(out?.data?.members ?? [], want, active) }
          }

          if (document.languageId !== 'typescript') {
            return undefined
          }

          const offset = document.offsetAt(position)

          const out = await query<EdgeTsCompletionResult>({
            command: '_edge:completions',
            sourceUri: decoded[0],
            tsText: document.getText(),
            extra: {
              offset,
              triggerCharacter: completionContext.triggerCharacter,
              directivePrefixes: info.directives.map((d) => d.prefix),
            },
            token,
          })

          const res = out?.data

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

            const itemData: HybridCompletionData = {
              sourceUri: decoded[0].toString(),
              version: out.args.version,
              offset,
              name: e.name,
              ...(e.source && { source: e.source }),
              ...(e.data && { data: e.data }),
            }

            const item: CompletionItem = {
              label: e.name,
              kind: tsKindToLsp(e.kind),
              sortText: e.sortText,
              data: itemData,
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

        async resolveCompletionItem(item, token) {
          const data = item.data as HybridCompletionData | undefined

          if (!data?.sourceUri || !data.name) {
            return item
          }

          const sourceUri = URI.parse(data.sourceUri)
          const tsCode = context.language.scripts.get(sourceUri)?.generated?.embeddedCodes.get('ts')

          if (!tsCode) {
            return item
          }

          const tsText = tsCode.snapshot.getText(0, tsCode.snapshot.getLength())
          const synced = syncedFiles.get(virtualTsPath(sourceUri.fsPath))

          // Skip resolve if the template changed since completion was computed (B3)
          if (synced && (synced.version !== data.version || synced.text !== tsText)) {
            return item
          }

          const out = await query<EdgeTsCompletionDetailsResult>({
            command: '_edge:completionDetails',
            sourceUri,
            tsText,
            extra: {
              offset: data.offset,
              name: data.name,
              ...(data.source && { source: data.source }),
              ...(data.data && { data: data.data }),
            },
            token,
          })

          const details = out?.data

          if (!details) {
            return item
          }

          const detail = (details.displayParts ?? [])
            .map((p) => p.text)
            .join('')
            .trim()

          const docs = formatDocsMarkdown(undefined, details.documentation, details.tags, false)

          return {
            ...item,
            ...(detail && { detail }),
            ...(docs && { documentation: { kind: 'markdown', value: docs } }),
          }
        },

        async provideDefinition(document, position, token) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const out = await query<EdgeTsDefinitionResult>({
            command: '_edge:definition',
            sourceUri: decoded[0],
            tsText: document.getText(),
            extra: { offset: document.offsetAt(position) },
            token,
          })

          const res = out?.data

          if (!out || !res?.definitions.length) {
            return undefined
          }

          const originSelectionRange = {
            start: document.positionAt(res.textSpan.start),
            end: document.positionAt(res.textSpan.start + res.textSpan.length),
          }

          const links: LocationLink[] = []

          for (const def of res.definitions) {
            const normDef = def.fileName.replaceAll('\\', '/')

            if (normDef === out.args.file) {
              const range = def.range ?? {
                start: document.positionAt(def.start),
                end: document.positionAt(def.start + def.length),
              }

              links.push({
                originSelectionRange,
                targetUri: document.uri,
                targetRange: range,
                targetSelectionRange: range,
              })
              continue
            }

            if (normDef.endsWith(VIRTUAL_TS_SUFFIX)) {
              if (!def.range) {
                continue
              }

              const edgePath = def.fileName.slice(0, -VIRTUAL_TS_SUFFIX.length)
              const embeddedUri = context.encodeEmbeddedDocumentUri(URI.file(edgePath), 'ts').toString()

              links.push({
                originSelectionRange,
                targetUri: embeddedUri,
                targetRange: def.contextRange ?? def.range,
                targetSelectionRange: def.range,
              })
              continue
            }

            // Prefer plugin-computed ranges (reflect live unsaved TS buffers, fixing A1)
            if (def.range) {
              links.push({
                originSelectionRange,
                targetUri: URI.file(def.fileName).toString(),
                targetRange: def.contextRange ?? def.range,
                targetSelectionRange: def.range,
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

        async provideReferences(document, position, _referenceContext, token) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const out = await query<{ locations?: EdgeTsReferenceLocation[] }>({
            command: '_edge:references',
            sourceUri: decoded[0],
            tsText: document.getText(),
            extra: { offset: document.offsetAt(position) },
            token,
          })

          if (!out?.data?.locations?.length) {
            return undefined
          }

          const results: Location[] = []

          for (const loc of out.data.locations) {
            const mapped = toLocation(loc, out.args.file, document)

            if (mapped) {
              results.push(mapped)
            }
          }

          return results
        },

        async provideRenameRange(document, position, token) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const out = await query<EdgeTsRenameResult>({
            command: '_edge:rename',
            sourceUri: decoded[0],
            tsText: document.getText(),
            extra: { offset: document.offsetAt(position), prepareOnly: true },
            token,
          })

          const res = out?.data

          if (!res?.canRename || !res.triggerSpan) {
            return undefined
          }

          return {
            start: document.positionAt(res.triggerSpan.start),
            end: document.positionAt(res.triggerSpan.start + res.triggerSpan.length),
          }
        },

        async provideRenameEdits(document, position, newName, token) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const out = await query<EdgeTsRenameResult>({
            command: '_edge:rename',
            sourceUri: decoded[0],
            tsText: document.getText(),
            extra: { offset: document.offsetAt(position), prepareOnly: false },
            token,
          })

          const res = out?.data

          if (!out || !res?.canRename || !res.locations?.length) {
            return undefined
          }

          const changes: Record<string, TextEdit[]> = {}

          for (const loc of res.locations) {
            const mapped = toLocation(loc, out.args.file, document)

            if (!mapped) {
              continue
            }

            const list = changes[mapped.uri] ?? []
            list.push({ range: mapped.range, newText: newName })
            changes[mapped.uri] = list
          }

          return { changes }
        },

        async provideSignatureHelp(document, position, _signatureContext, token) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const out = await query<EdgeTsSignatureHelpResult>({
            command: '_edge:signatureHelp',
            sourceUri: decoded[0],
            tsText: document.getText(),
            extra: { offset: document.offsetAt(position) },
            token,
          })

          const res = out?.data

          if (!res?.items.length) {
            return undefined
          }

          return {
            activeSignature: res.selectedItemIndex,
            activeParameter: res.argumentIndex,
            signatures: res.items.map((item) => {
              const prefix = item.prefixDisplayParts.map((p) => p.text).join('')
              const sep = item.separatorDisplayParts.map((p) => p.text).join('')
              const suffix = item.suffixDisplayParts.map((p) => p.text).join('')
              const params = item.parameters.map((p) => p.displayParts.map((d) => d.text).join(''))
              const label = `${prefix}${params.join(sep)}${suffix}`
              const docs = formatDocsMarkdown(undefined, item.documentation, item.tags, false)

              return {
                label,
                ...(docs && { documentation: { kind: 'markdown' as const, value: docs } }),
                parameters: item.parameters.map((p, idx) => {
                  const pDoc = partsToMarkdown(p.documentation).trim()

                  return {
                    label: params[idx],
                    ...(pDoc && { documentation: { kind: 'markdown' as const, value: pDoc } }),
                  }
                }),
              }
            }),
          }
        },

        async provideDocumentHighlights(document, position, token) {
          if (document.languageId !== 'typescript') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded) {
            return undefined
          }

          const out = await query<{ spans?: EdgeTsHighlightSpan[] }>({
            command: '_edge:documentHighlight',
            sourceUri: decoded[0],
            tsText: document.getText(),
            extra: { offset: document.offsetAt(position) },
            token,
          })

          const spans = out?.data?.spans

          if (!spans?.length) {
            return undefined
          }

          return spans.map<DocumentHighlight>((s) => ({
            range: {
              start: document.positionAt(s.start),
              end: document.positionAt(s.start + s.length),
            },
            kind: s.isWrite ? 3 : 2,
          }))
        },
      }
    },
  }
}
