// Shared documentation metadata and Markdown formatters for Edge hover, completions, and HTML custom data.
import type { ComponentDoc, DocReference, TagDefinition } from 'edge-volar'

export interface BuiltinTagSpec {
  name: string
  detail: string
  doc: string
  insert: string
  selfCloseInsert?: string
  triggerSuggest?: boolean
  reference?: DocReference
}

export const BUILTIN_TAGS: BuiltinTagSpec[] = [
  {
    name: 'if',
    detail: 'Edge conditional',
    doc: 'Insert an `@if` block.',
    insert: 'if($1)\n\t$0\n@end',
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/conditionals' },
  },
  {
    name: 'elseif',
    detail: 'Edge conditional',
    doc: 'Insert an `@elseif` branch.',
    insert: 'elseif($1)\n\t$0',
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/conditionals' },
  },
  {
    name: 'else',
    detail: 'Edge conditional',
    doc: 'Insert an `@else` branch.',
    insert: 'else\n\t$0',
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/conditionals' },
  },
  {
    name: 'unless',
    detail: 'Inverse of @if',
    doc: 'Insert an `@unless` block.',
    insert: 'unless($1)\n\t$0\n@end',
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/conditionals#the-unless-tag' },
  },
  {
    name: 'each',
    detail: 'Edge loop',
    doc: 'Iterate over an array or object.',
    insert: 'each(${1:item} in ${2:collection})\n\t$0\n@end',
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/loops' },
  },
  {
    name: 'component',
    detail: 'Render a component',
    doc: 'Render an Edge component.',
    insert: "component('${1}', { $2 })\n\t$0\n@end",
    selfCloseInsert: "component('${1}', { $2 })",
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/components/introduction' },
  },
  {
    name: 'slot',
    detail: 'Define a component slot',
    doc: 'Define a named slot inside a component.',
    insert: "slot('${1:name}')\n\t$0\n@end",
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/components/slots' },
  },
  {
    name: 'include',
    detail: 'Include a partial',
    doc: 'Include another Edge template.',
    insert: "include('${1}')",
    triggerSuggest: true,
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/partials' },
  },
  {
    name: 'includeIf',
    detail: 'Conditionally include a partial',
    doc: 'Include a partial when a condition is truthy.',
    insert: "includeIf(${1:condition}, '${2}')",
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/partials#include-conditionally' },
  },
  {
    name: 'let',
    detail: 'Declare a local variable',
    doc: 'Declare a variable scoped to the current block.',
    insert: 'let(${1:name} = ${2:value})',
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/templates_state#inline-variables' },
  },
  {
    name: 'assign',
    detail: 'Reassign a local variable',
    doc: 'Reassign an existing variable.',
    insert: 'assign(${1:name} = ${2:value})',
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/templates_state#inline-variables' },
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
    doc: 'Provide values to nested components via `$context`.',
    insert: 'inject($1)',
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/components/provide_inject' },
  },
  {
    name: 'stack',
    detail: 'Render a stack',
    doc: 'Output items pushed into a named stack.',
    insert: "stack('${1:name}')",
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/stacks' },
  },
  {
    name: 'pushTo',
    detail: 'Push to a stack',
    doc: 'Push markup into a named stack.',
    insert: "pushTo('${1:name}')\n\t$0\n@end",
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/stacks' },
  },
  {
    name: 'pushOnceTo',
    detail: 'Push once to a stack',
    doc: 'Push markup into a named stack at most once.',
    insert: "pushOnceTo('${1:name}')\n\t$0\n@end",
    reference: { name: 'Edge Docs', url: 'https://edgejs.dev/docs/stacks' },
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

export const BUILTIN_TAGS_MAP = new Map(BUILTIN_TAGS.map((spec) => [spec.name, spec]))

/** Looks up a component's documentation by view path (`components/ui/button`, `ui/button`) or tag name (`ui.button`). */
export function findComponentDoc(
  docs: Record<string, ComponentDoc> | undefined,
  view: string,
  tag?: string,
): ComponentDoc | undefined {
  if (!docs) {
    return undefined
  }

  const normalized = view.replace(/^[^:]+::/, '').replace(/\.edge$/, '')
  const noIndex = normalized.replace(/\/index$/, '')
  const withoutComponents = noIndex.replace(/^components\//, '')

  return (
    docs[view] ??
    docs[normalized] ??
    docs[noIndex] ??
    docs[withoutComponents] ??
    docs[`components/${withoutComponents}`] ??
    (tag ? docs[tag] : undefined)
  )
}

function formatReferences(references?: DocReference[]): string | undefined {
  if (!references?.length) {
    return undefined
  }

  return references.map((r) => `[${r.name}](${r.url})`).join(' · ')
}

export function formatComponentMarkdown(doc: ComponentDoc, includeReferences = true): string {
  const parts: string[] = []

  if (doc.title) {
    parts.push(doc.source ? `**${doc.title}** *(${doc.source})*` : `**${doc.title}**`)
  }

  parts.push(doc.description)

  if (doc.slots?.length) {
    const slots = doc.slots.map((s) => `\`${s.name}\` (${s.description})`).join(', ')
    parts.push(`**Slots:** ${slots}`)
  }

  if (includeReferences) {
    const refs = formatReferences(doc.references)

    if (refs) {
      parts.push(refs)
    }
  }

  return parts.join('\n\n')
}

export function formatBuiltinTagMarkdown(spec: BuiltinTagSpec): string {
  const parts = [`\`@${spec.name}\` — ${spec.detail}`, spec.doc]

  if (spec.reference) {
    parts.push(`[${spec.reference.name}](${spec.reference.url})`)
  }

  return parts.join('\n\n')
}

export function formatPluginTagMarkdown(name: string, def: TagDefinition): string | undefined {
  if (!def.description && !def.references?.length) {
    return undefined
  }

  const parts: string[] = [`\`@${name}\``]

  if (def.description) {
    parts.push(def.description)
  }

  const refs = formatReferences(def.references)

  if (refs) {
    parts.push(refs)
  }

  return parts.join('\n\n')
}
