// Completion for what the generated code cannot offer by itself.
// The virtual TS only declares the state members the template already uses (`const { count } = __state`),
// so typing a new name would never list the rest of the component. This plug-in reads the type of
// `__state` with the checker and offers its members:
//   {{ inc| }}                      -> properties and methods of the state
// and, for the directives plug-ins declare (Livewire's wire:*, see DirectiveSet):
//   'wire:click': 'inc|'            -> methods
//   'wire:model': 'co|'             -> properties
//   <button wire:click="inc|">      -> same, in plain HTML attributes
//   'wire:|' / <input wire:|>       -> the directive names themselves
import { URI } from 'vscode-uri'
import { extractStateMembers, inspectStateSlot } from './state_slot.ts'
import type { CompletionItem, LanguageServicePlugin, Position } from '@volar/language-service'
import type { DirectiveSet, DirectiveTarget } from 'edge-volar'
import type ts from 'typescript'
import type { Provide } from 'volar-service-typescript'

type TS = typeof ts

type Want = 'all' | DirectiveTarget

const KIND = { method: 2, field: 5, value: 12 } as const

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A set's directive names: as an object key (`'wire:|'`) or as an HTML attribute (`<input wire:|`) */
function directiveItems(set: DirectiveSet, start: Position, end: Position, html: boolean): CompletionItem[] {
  return set.directives.map(([name, doc], i) => {
    // a directive that names a member: open the quotes and list the members right away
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

/** @param directivesFor the directive sets the plug-ins declare for a template */
export function edgeCompletionPlugin(
  ts: TS,
  directivesFor: (fileName: string) => DirectiveSet[] = () => [],
): LanguageServicePlugin {
  return {
    name: 'edge-state-completion',
    capabilities: { completionProvider: { triggerCharacters: ["'", '"', ':'] } },
    create(context) {
      return {
        // Volar keeps only the first non-additional provider that answers; TypeScript answers first,
        // so these items are added on top of its list instead of competing with it
        isAdditionalCompletion: true,
        provideCompletionItems(document, position) {
          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))

          if (!decoded || !decoded[0].path.endsWith('.edge')) {
            return undefined
          }

          const sets = directivesFor(decoded[0].fsPath)
          let want: Want | undefined
          let active: DirectiveSet | undefined
          let quote: string | undefined
          let edit: { start: Position; end: Position } | undefined

          if (document.languageId === 'html') {
            // the HTML view keeps attributes as typed: read the directive from the text before the cursor
            const before = document.getText({ start: { line: position.line, character: 0 }, end: position })
            const insideTag = before.lastIndexOf('<') > before.lastIndexOf('>')

            for (const set of sets) {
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
          } else if (document.languageId !== 'typescript') {
            return undefined
          }

          const ls = context.inject<Provide, 'typescript/languageService'>('typescript/languageService')

          const tsUri =
            document.languageId === 'html'
              ? context.encodeEmbeddedDocumentUri(decoded[0], 'ts')
              : URI.parse(document.uri)

          const fileName = context.inject<Provide, 'typescript/documentFileName'>('typescript/documentFileName', tsUri)
          const program = ls?.getProgram()
          const sf = fileName ? program?.getSourceFile(fileName) : undefined

          if (!program || !sf) {
            return undefined
          }

          if (!want) {
            const offset = document.offsetAt(position)
            const prefixes = sets.map((s) => s.prefix)
            const found = inspectStateSlot(ts, sf, offset, prefixes)

            if (!found) {
              return undefined
            }

            if (found.isDirectiveKey && found.keySpan && found.keyText !== undefined) {
              const keySet = sets.find((d) => found.keyText?.startsWith(d.prefix.slice(0, -1)))

              if (keySet) {
                const start = document.positionAt(found.keySpan.start)

                return { isIncomplete: false, items: directiveItems(keySet, start, position, false) }
              }

              return undefined
            }

            if (found.directiveKey) {
              const key = found.directiveKey
              active = sets.find((d) => key.startsWith(d.prefix))
              want = active ? active.target(key.slice(active.prefix.length)) : undefined

              if (!want) {
                return undefined
              }
            } else {
              want = found.want
            }

            quote = found.quoted

            if (quote && found.editSpan) {
              edit = {
                start: document.positionAt(found.editSpan.start),
                end: document.positionAt(found.editSpan.start + found.editSpan.length),
              }
            }
          }

          const members = extractStateMembers(ts, program, sf, want === 'all')
          const items: CompletionItem[] = []

          for (const m of members) {
            const callable = m.isMethod && !active?.isHiddenMethod?.(m.name)
            const fitsDirective = want === 'methods' ? callable : want === 'all' || !m.isMethod

            if (!fitsDirective) {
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

          if (quote && edit) {
            for (const it of items) {
              it.textEdit = { range: edit, newText: quote + it.label + quote }
            }
          }

          return { isIncomplete: false, items }
        },
      }
    },
  }
}
