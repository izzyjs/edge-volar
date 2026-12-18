// Go-to-definition for what TypeScript cannot see: component tags and template paths.
//   @ui.button(...)            -> <views>/components/ui/button.edge
//   @component('components/ui/button') / @include('partials/nav') / @includeIf(...) -> that .edge file
import fs from 'node:fs'
import path from 'node:path'
import { viewPath, type ElementSyntax } from 'edge-volar'
import { URI } from 'vscode-uri'
import type { LanguageServicePlugin, LocationLink, Range } from '@volar/language-service'

/** What navigation needs to know about the project a template belongs to. */
export interface NavigationProject {
  views: string[]
  componentTags: Record<string, string>
  viewNames?: ReadonlySet<string>
  /** HTML-like component elements the plug-ins declare (`<x-button>`) */
  elements?: ElementSyntax[]
}

const START = { line: 0, character: 0 }

function target(file: string, origin: Range): LocationLink {
  return {
    originSelectionRange: origin,
    targetUri: URI.file(file).toString(),
    targetRange: { start: START, end: START },
    targetSelectionRange: { start: START, end: START },
  }
}

export function edgeNavigationPlugin(
  projectOf: (fileName: string) => NavigationProject | undefined,
): LanguageServicePlugin {
  return {
    name: 'edge-navigation',
    capabilities: { definitionProvider: true },
    create(context) {
      return {
        provideDefinition(document, position) {
          if (document.languageId !== 'edge') {
            return undefined
          }

          const decoded = context.decodeEmbeddedDocumentUri(URI.parse(document.uri))
          const project = projectOf((decoded ? decoded[0] : URI.parse(document.uri)).fsPath)

          if (!project) {
            return undefined
          }

          const text = document.getText()
          const offset = document.offsetAt(position)
          const lineStart = text.lastIndexOf('\n', offset - 1) + 1
          const newline = text.indexOf('\n', offset)
          const line = text.slice(lineStart, newline < 0 ? text.length : newline)
          const col = offset - lineStart

          const range = (a: number, b: number) => ({
            start: document.positionAt(lineStart + a),
            end: document.positionAt(lineStart + b),
          })

          const view = (name: string) => {
            for (const views of project.views) {
              for (const candidate of [name, name.replace(/\./g, '/')]) {
                const ext = candidate.endsWith('.edge') ? '' : '.edge'
                const file = path.join(views, candidate.replace(/^[^:]+::/, '') + ext)

                if (fs.existsSync(file)) {
                  return file
                }
              }
            }

            return undefined
          }

          // <x-button / <ui::card: the view the element renders
          for (const syntax of project.elements ?? []) {
            if (syntax.name !== 'view') {
              continue
            }

            const prefix = syntax.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

            const pattern = syntax.disks
              ? new RegExp(`<(?:${prefix}(?:([\\w-]+)::)?|([\\w-]+)::)([\\w.-]+)`, 'g')
              : new RegExp(`<${prefix}()()([\\w.-]+)`, 'g')

            for (const m of line.matchAll(pattern)) {
              const a = m.index + m[0].length - m[3].length
              const b = m.index + m[0].length

              if (col < a || col > b) {
                continue
              }

              const v = viewPath(m[3], m[1] ?? m[2], project.viewNames ?? new Set())
              const file = view(`${v.before}${v.path}${v.after}`)

              if (file) {
                return [target(file, range(a, b))]
              }
            }
          }

          // @tag.name(
          for (const m of line.matchAll(/@!?([A-Za-z_][\w.]*)(?=\()/g)) {
            const a = m.index + m[0].indexOf(m[1])
            const b = a + m[1].length
            const component = project.componentTags[m[1]]
            const file = col >= a && col <= b && component ? view(component) : undefined

            if (file) {
              return [target(file, range(a, b))]
            }
          }

          // @component('x') / @include('x') / @includeIf(cond, 'x'): the quoted string under the cursor
          if (/@!?(component|include|includeIf)\b/.test(line)) {
            for (const m of line.matchAll(/(['"])([^'"\n]+)\1/g)) {
              const a = m.index + 1
              const b = a + m[2].length
              const file = col >= a && col <= b ? view(m[2]) : undefined

              if (file) {
                return [target(file, range(a, b))]
              }
            }
          }

          return undefined
        },
      }
    },
  }
}
