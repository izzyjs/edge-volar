// Hover documentation for Edge tags (@if, @each, @livewire...) and component tags (@ui.button, @!ui.input...).
import { URI } from 'vscode-uri'
import {
  BUILTIN_TAGS_MAP,
  findComponentDoc,
  formatBuiltinTagMarkdown,
  formatComponentMarkdown,
  formatPluginTagMarkdown,
} from './docs.ts'
import type { LanguageServicePlugin } from '@volar/language-service'
import type { ComponentDoc, TagDefinitions } from 'edge-volar'

export interface EdgeHoverProject {
  tags: TagDefinitions
  componentTags: Record<string, string>
  componentDocs: Record<string, ComponentDoc>
}

export function edgeHoverPlugin(projectOf: (fileName: string) => EdgeHoverProject | undefined): LanguageServicePlugin {
  return {
    name: 'edge-hover',
    capabilities: { hoverProvider: true },
    create(context) {
      return {
        provideHover(document, position) {
          if (document.languageId !== 'edge') {
            return undefined
          }

          const uri = URI.parse(document.uri)
          const decoded = context.decodeEmbeddedDocumentUri(uri)
          const project = projectOf((decoded ? decoded[0] : uri).fsPath)

          if (!project) {
            return undefined
          }

          const text = document.getText()
          const offset = document.offsetAt(position)

          // Ignore Edge comments (`{{-- ... --}}`)
          const lastCommentOpen = text.lastIndexOf('{{--', offset)

          if (lastCommentOpen >= 0 && text.lastIndexOf('--}}', offset) < lastCommentOpen) {
            return undefined
          }

          const lineStart = text.lastIndexOf('\n', offset - 1) + 1
          const newline = text.indexOf('\n', offset)
          const line = text.slice(lineStart, newline < 0 ? text.length : newline)
          const col = offset - lineStart

          const rangeOf = (a: number, b: number) => ({
            start: document.positionAt(lineStart + a),
            end: document.positionAt(lineStart + b),
          })

          // @tag / @!tag (ignore @@ escaped tags and emails like a@b)
          for (const m of line.matchAll(/(^|[^@\w])(@!?([A-Za-z_][\w.]*))/g)) {
            const fullStart = m.index + m[1].length
            const fullEnd = fullStart + m[2].length

            if (col < fullStart || col > fullEnd) {
              continue
            }

            // Skip `@tag` inside HTML attribute values like `<div title="@if">`
            const before = line.slice(0, fullStart)
            const insideHtmlTag = before.lastIndexOf('<') > before.lastIndexOf('>')

            if (insideHtmlTag && /=\s*(?:"[^"]*|'[^']*)$/.test(before)) {
              continue
            }

            const name = m[3]
            const view = project.componentTags[name]

            if (view) {
              const doc = findComponentDoc(project.componentDocs, view, name)

              if (doc) {
                return {
                  contents: { kind: 'markdown', value: formatComponentMarkdown(doc) },
                  range: rangeOf(fullStart, fullEnd),
                }
              }
            }

            const pluginTag = project.tags[name]

            if (pluginTag) {
              const md = formatPluginTagMarkdown(name, pluginTag)

              if (md) {
                return { contents: { kind: 'markdown', value: md }, range: rangeOf(fullStart, fullEnd) }
              }
            }

            const builtin = BUILTIN_TAGS_MAP.get(name)

            if (builtin) {
              return {
                contents: { kind: 'markdown', value: formatBuiltinTagMarkdown(builtin) },
                range: rangeOf(fullStart, fullEnd),
              }
            }
          }

          // @component('components/ui/button') / @include('...') when componentDocs knows that view
          if (/@!?(component|include|includeIf)\b/.test(line)) {
            for (const m of line.matchAll(/(['"])([^'"\n]+)\1/g)) {
              const a = m.index + 1
              const b = a + m[2].length

              if (col < a || col > b) {
                continue
              }

              const doc = findComponentDoc(project.componentDocs, m[2])

              if (doc) {
                return {
                  contents: { kind: 'markdown', value: formatComponentMarkdown(doc) },
                  range: rangeOf(a, b),
                }
              }
            }
          }

          return undefined
        },
      }
    },
  }
}
