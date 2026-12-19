// Completions for Edge syntax on the .edge root document:
//   @ / @!                         -> built-in Edge tags, plug-in tags and component tags
//   @include('...') / @component() -> view names from the project's template folders
//   <x-...>                        -> HTML-like component elements declared by plug-ins
import { CORE_TAGS, type ElementSyntax, type TagDefinitions } from 'edge-volar'
import { URI } from 'vscode-uri'
import type { CompletionItem, LanguageServicePlugin, Position } from '@volar/language-service'

export interface EdgeCompletionProject {
  tags: TagDefinitions
  componentTags: Record<string, string>
  viewNames: ReadonlySet<string>
  elements: ElementSyntax[]
}

const KIND = { function: 3, keyword: 14, snippet: 15, file: 17 } as const
const SNIPPET = 2
const PLAIN = 1
const MARKDOWN = 'markdown' as const
const TRIGGER_SUGGEST = { title: 'suggest', command: 'editor.action.triggerSuggest' }

interface BuiltinTagSpec {
  name: string
  detail: string
  doc: string
  insert: string
  selfCloseInsert?: string
  triggerSuggest?: boolean
}

const BUILTIN_TAGS: BuiltinTagSpec[] = [
  {
    name: 'if',
    detail: 'Edge conditional',
    doc: 'Insert an `@if` block.\n\nhttps://edgejs.dev/docs/conditionals',
    insert: 'if($1)\n\t$0\n@end',
  },
  {
    name: 'elseif',
    detail: 'Edge conditional',
    doc: 'Insert an `@elseif` branch.\n\nhttps://edgejs.dev/docs/conditionals',
    insert: 'elseif($1)\n\t$0',
  },
  {
    name: 'else',
    detail: 'Edge conditional',
    doc: 'Insert an `@else` branch.\n\nhttps://edgejs.dev/docs/conditionals',
    insert: 'else\n\t$0',
  },
  {
    name: 'unless',
    detail: 'Inverse of @if',
    doc: 'Insert an `@unless` block.\n\nhttps://edgejs.dev/docs/conditionals#the-unless-tag',
    insert: 'unless($1)\n\t$0\n@end',
  },
  {
    name: 'each',
    detail: 'Edge loop',
    doc: 'Iterate over an array or object.\n\nhttps://edgejs.dev/docs/loops',
    insert: 'each(${1:item} in ${2:collection})\n\t$0\n@end',
  },
  {
    name: 'component',
    detail: 'Render a component',
    doc: 'Render an Edge component.\n\nhttps://edgejs.dev/docs/components/introduction',
    insert: "component('${1}', { $2 })\n\t$0\n@end",
    selfCloseInsert: "component('${1}', { $2 })",
  },
  {
    name: 'slot',
    detail: 'Define a component slot',
    doc: 'Define a named slot inside a component.\n\nhttps://edgejs.dev/docs/components/slots',
    insert: "slot('${1:name}')\n\t$0\n@end",
  },
  {
    name: 'include',
    detail: 'Include a partial',
    doc: 'Include another Edge template.\n\nhttps://edgejs.dev/docs/partials',
    insert: "include('${1}')",
    triggerSuggest: true,
  },
  {
    name: 'includeIf',
    detail: 'Conditionally include a partial',
    doc: 'Include a partial when a condition is truthy.\n\nhttps://edgejs.dev/docs/partials#include-conditionally',
    insert: "includeIf(${1:condition}, '${2}')",
  },
  {
    name: 'let',
    detail: 'Declare a local variable',
    doc: 'Declare a variable scoped to the current block.\n\nhttps://edgejs.dev/docs/templates_state#inline-variables',
    insert: 'let(${1:name} = ${2:value})',
  },
  {
    name: 'assign',
    detail: 'Reassign a local variable',
    doc: 'Reassign an existing variable.\n\nhttps://edgejs.dev/docs/templates_state#inline-variables',
    insert: 'assign(${1:name} = ${2:value})',
  },
  {
    name: 'eval',
    detail: 'Evaluate an expression',
    doc: 'Evaluate a JavaScript expression without writing output.',
    insert: 'eval($1)',
  },
  {
    name: 'inject',
    detail: 'Share state with child components',
    doc: 'Provide values to nested components via `$context`.\n\nhttps://edgejs.dev/docs/components/provide_inject',
    insert: 'inject($1)',
  },
  {
    name: 'stack',
    detail: 'Render a stack',
    doc: 'Output items pushed into a named stack.\n\nhttps://edgejs.dev/docs/stacks',
    insert: "stack('${1:name}')",
  },
  {
    name: 'pushTo',
    detail: 'Push to a stack',
    doc: 'Push markup into a named stack.\n\nhttps://edgejs.dev/docs/stacks',
    insert: "pushTo('${1:name}')\n\t$0\n@end",
  },
  {
    name: 'pushOnceTo',
    detail: 'Push once to a stack',
    doc: 'Push markup into a named stack at most once.\n\nhttps://edgejs.dev/docs/stacks',
    insert: "pushOnceTo('${1:name}')\n\t$0\n@end",
  },
  {
    name: 'debugger',
    detail: 'Debugger breakpoint',
    doc: 'Insert a JavaScript `debugger` statement.',
    insert: 'debugger',
  },
  {
    name: 'newError',
    detail: 'Throw a template error',
    doc: 'Throw an error pointing to the template caller location.',
    insert: "newError('${1:message}', \\$caller.filename, \\$caller.line, \\$caller.col)",
  },
  {
    name: 'end',
    detail: 'Close a block tag',
    doc: 'Close the nearest open Edge block tag.',
    insert: 'end',
  },
]

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function tagCompletions(
  project: EdgeCompletionProject,
  start: Position,
  end: Position,
  selfClosing: boolean,
): CompletionItem[] {
  const range = { start, end }
  const items: CompletionItem[] = []

  for (const [i, spec] of BUILTIN_TAGS.entries()) {
    const newText = selfClosing ? spec.selfCloseInsert : spec.insert

    if (!newText) {
      continue
    }

    items.push({
      label: spec.name,
      kind: KIND.keyword,
      detail: spec.detail,
      documentation: { kind: MARKDOWN, value: spec.doc },
      filterText: spec.name,
      sortText: `0${String(i).padStart(2, '0')}`,
      insertTextFormat: newText.includes('$') ? SNIPPET : PLAIN,
      textEdit: { range, newText },
      ...(spec.triggerSuggest && { command: TRIGGER_SUGGEST }),
    })
  }

  for (const [name, def] of Object.entries(project.tags)) {
    if (name in CORE_TAGS || name in project.componentTags) {
      continue
    }

    if (selfClosing && !def.block) {
      continue
    }

    const args = def.seekable ? '($1)' : ''
    const newText = def.block && !selfClosing ? `${name}${args}\n\t$0\n@end` : `${name}${args}`

    items.push({
      label: name,
      kind: KIND.keyword,
      detail: 'Edge plug-in tag',
      filterText: name,
      sortText: `1${name}`,
      insertTextFormat: newText.includes('$') ? SNIPPET : PLAIN,
      textEdit: { range, newText },
    })
  }

  for (const [tag, view] of Object.entries(project.componentTags)) {
    const newText = selfClosing ? `${tag}($1)` : `${tag}($1)\n\t$0\n@end`

    items.push({
      label: tag,
      kind: KIND.function,
      detail: view,
      filterText: tag,
      sortText: `2${tag}`,
      insertTextFormat: SNIPPET,
      textEdit: { range, newText },
    })
  }

  return items
}

function viewCompletions(
  viewNames: ReadonlySet<string>,
  start: Position,
  end: Position,
  preferComponents: boolean,
): CompletionItem[] {
  const range = { start, end }
  const items: CompletionItem[] = []

  for (const name of viewNames) {
    const isComp = name.startsWith('components/') || name.includes('::components/')

    items.push({
      label: name,
      kind: KIND.file,
      detail: isComp ? 'Edge component' : 'Edge template',
      filterText: name,
      sortText: `${preferComponents && isComp ? '0' : '1'}${name}`,
      textEdit: { range, newText: name },
    })
  }

  return items
}

function elementNameFromView(view: string, syntax: ElementSyntax): string | undefined {
  const diskMatch = /^([^:]+)::(.+)$/.exec(view)
  const disk = diskMatch?.[1]
  const rest = diskMatch ? diskMatch[2] : view

  if (disk && !syntax.disks) {
    return undefined
  }

  if (!rest.startsWith('components/')) {
    return undefined
  }

  const parts = rest
    .slice('components/'.length)
    .split('/')
    .filter((segment, i) => i === 0 || segment !== 'index')

  if (!parts.length) {
    return undefined
  }

  const dotted = parts.join('.')

  return disk ? `${syntax.prefix}${disk}::${dotted}` : `${syntax.prefix}${dotted}`
}

export function edgeTagCompletionPlugin(
  projectOf: (fileName: string) => EdgeCompletionProject | undefined,
): LanguageServicePlugin {
  return {
    name: 'edge-tag-completion',
    capabilities: { completionProvider: { triggerCharacters: ['@', '!', '.', "'", '"', '<', '/'] } },
    create(context) {
      return {
        provideCompletionItems(document, position) {
          const uri = URI.parse(document.uri)
          const decoded = context.decodeEmbeddedDocumentUri(uri)
          const sourceUri = decoded ? decoded[0] : uri

          if (!sourceUri.path.endsWith('.edge')) {
            return undefined
          }

          const project = projectOf(sourceUri.fsPath)

          if (!project) {
            return undefined
          }

          const before = document.getText({ start: { line: position.line, character: 0 }, end: position })

          // View names inside __include('...') / __include(cond, '...') / __component('...') on the TS virtual doc
          // Skip calls generated from HTML-like elements (`<x-button>`) by checking the original source line.
          if (document.languageId === 'typescript') {
            const viewMatch =
              /__(include|component)\(\s*(['"])([^'"]*)$/.exec(before) ??
              /__(include)\([^,{}()]*,\s*(['"])([^'"]*)$/.exec(before)

            if (!viewMatch) {
              return undefined
            }

            const script = context.language.scripts.get(sourceUri)
            const sourceText = script?.snapshot.getText(0, script.snapshot.getLength()) ?? ''
            const embedded = script?.generated?.embeddedCodes.get('ts')
            const map = script && embedded ? context.language.maps.get(embedded, script) : undefined
            const tsOffset = document.offsetAt(position)
            const sourceOffset = map ? [...map.toSourceLocation(tsOffset)][0]?.[0] : undefined

            if (sourceOffset !== undefined) {
              const lineStart = sourceText.lastIndexOf('\n', sourceOffset - 1) + 1
              const srcBefore = sourceText.slice(lineStart, sourceOffset)

              if (!/@!?(?:include|includeIf|component)\b/.test(srcBefore)) {
                return undefined
              }
            }

            const typed = viewMatch[3]
            const start = { line: position.line, character: position.character - typed.length }

            return {
              isIncomplete: false,
              items: viewCompletions(project.viewNames, start, position, viewMatch[1] === 'component'),
            }
          }

          // <x-...> / <ui::...> custom elements declared by plug-ins on the HTML virtual doc
          if (document.languageId === 'html') {
            for (const syntax of project.elements) {
              if (syntax.name !== 'view') {
                continue
              }

              const prefix = escapeRegExp(syntax.prefix)
              const match = new RegExp(`<(${prefix}[\\w.:-]*)$`).exec(before)

              if (!match) {
                continue
              }

              const typed = match[1]
              const start = { line: position.line, character: position.character - typed.length }
              const range = { start, end: position }
              const items: CompletionItem[] = []

              for (const view of project.viewNames) {
                const name = elementNameFromView(view, syntax)

                if (name) {
                  items.push({
                    label: name,
                    kind: KIND.function,
                    detail: view,
                    filterText: name,
                    textEdit: { range, newText: name },
                  })
                }
              }

              if (items.length) {
                return { isIncomplete: false, items }
              }
            }

            return undefined
          }

          if (document.languageId !== 'edge') {
            return undefined
          }

          // Fallback for view names if the tag wasn't mapped to TS (e.g. unclosed quotes)
          const viewMatch =
            /@!?(?:include|component)\s*\(\s*(['"])([^'"]*)$/.exec(before) ??
            /@includeIf\s*\([^,{}()]*,\s*(['"])([^'"]*)$/.exec(before)

          if (viewMatch) {
            const typed = viewMatch[2]
            const start = { line: position.line, character: position.character - typed.length }
            const preferComponents = /@!?component\b/.test(viewMatch[0])

            return { isIncomplete: false, items: viewCompletions(project.viewNames, start, position, preferComponents) }
          }

          // @tag / @!tag (ignore @@ escaped tags and word@email)
          const tagMatch = /(?:^|[^@\w])@(!?)([\w.]*)$/.exec(before)

          if (tagMatch) {
            const selfClosing = tagMatch[1] === '!'
            const typed = tagMatch[2]
            const start = { line: position.line, character: position.character - typed.length }

            return { isIncomplete: false, items: tagCompletions(project, start, position, selfClosing) }
          }

          return undefined
        },
      }
    },
  }
}
