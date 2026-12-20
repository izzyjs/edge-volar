// Builds HTML custom data providers for volar-service-html from Edge plug-ins:
//   - DirectiveSet (e.g. Livewire wire:*) -> globalAttributes with hover docs and references
//   - componentDocs x ElementSyntax        -> HTML tags (e.g. <x-ui.button>) with Markdown docs and references
//   - raw htmlData                         -> extra custom tags and global attributes
import { findComponentDoc, formatComponentMarkdown } from './docs.ts'
import type { ComponentDoc, DirectiveSet, ElementSyntax, HtmlCustomData } from 'edge-volar'
import type { IAttributeData, IHTMLDataProvider, ITagData, IValueData } from 'vscode-html-languageservice'

export interface HtmlDataSource {
  directives: DirectiveSet[]
  elements: ElementSyntax[]
  componentTags: Record<string, string>
  componentDocs: Record<string, ComponentDoc>
  htmlData: HtmlCustomData[]
}

const markdown = (value: string) => ({ kind: 'markdown' as const, value })

function componentElementNames(view: string, syntax: ElementSyntax, componentTags: Record<string, string>): string[] {
  const diskMatch = /^([^:]+)::(.+)$/.exec(view)
  const disk = diskMatch?.[1]
  const rest = diskMatch ? diskMatch[2] : view

  if (disk && !syntax.disks) {
    return []
  }

  const normalized = rest.replace(/\.edge$/, '').replace(/\/index$/, '')
  const stripped = normalized.startsWith('components/') ? normalized.slice('components/'.length) : normalized

  if (!stripped) {
    return []
  }

  const dotted = stripped.split('/').join('.')
  const names = new Set<string>([disk ? `${syntax.prefix}${disk}::${dotted}` : `${syntax.prefix}${dotted}`])

  if (disk && syntax.disks) {
    names.add(`${disk}::${dotted}`)
  }

  // Also match camelCase tag aliases discovered on disk (`ui.emptyState` -> `x-ui.emptyState`)
  for (const [tag, targetView] of Object.entries(componentTags)) {
    const targetNorm = targetView.replace(/\/index$/, '')

    if (targetNorm === normalized || targetNorm === `components/${stripped}`) {
      names.add(`${syntax.prefix}${tag}`)
    }
  }

  return [...names]
}

export function createHtmlDataProviders(sources: () => HtmlDataSource[]): IHTMLDataProvider[] {
  const build = () => {
    const tagsByName = new Map<string, ITagData>()
    const attrsByName = new Map<string, IAttributeData>()

    for (const source of sources()) {
      for (const set of source.directives) {
        for (const [name, doc] of set.directives) {
          if (!attrsByName.has(name)) {
            attrsByName.set(name, {
              name,
              description: markdown(`**${set.label}**\n\n${doc}`),
              ...(set.references?.length && { references: set.references }),
            })
          }
        }
      }

      for (const syntax of source.elements) {
        if (syntax.name !== 'view') {
          continue
        }

        for (const [view, doc] of Object.entries(source.componentDocs)) {
          const resolved = findComponentDoc(source.componentDocs, view) ?? doc
          const description = markdown(formatComponentMarkdown(resolved, false))

          for (const tagName of componentElementNames(view, syntax, source.componentTags)) {
            const key = tagName.toLowerCase()

            if (!tagsByName.has(key)) {
              tagsByName.set(key, {
                name: tagName,
                description,
                attributes: [],
                ...(resolved.references?.length && { references: resolved.references }),
              })
            }
          }
        }
      }

      for (const data of source.htmlData) {
        for (const tag of data.tags ?? []) {
          const key = tag.name.toLowerCase()

          if (!tagsByName.has(key)) {
            tagsByName.set(key, {
              name: tag.name,
              ...(tag.description && { description: markdown(tag.description) }),
              attributes: (tag.attributes ?? []).map((a) => ({
                name: a.name,
                ...(a.description && { description: markdown(a.description) }),
                ...(a.values && {
                  values: a.values.map((v) => ({
                    name: v.name,
                    ...(v.description && { description: markdown(v.description) }),
                  })),
                }),
                ...(a.references?.length && { references: a.references }),
              })),
              ...(tag.references?.length && { references: tag.references }),
              ...(tag.void !== undefined && { void: tag.void }),
            })
          }
        }

        for (const attr of data.globalAttributes ?? []) {
          if (!attrsByName.has(attr.name)) {
            attrsByName.set(attr.name, {
              name: attr.name,
              ...(attr.description && { description: markdown(attr.description) }),
              ...(attr.values && {
                values: attr.values.map((v) => ({
                  name: v.name,
                  ...(v.description && { description: markdown(v.description) }),
                })),
              }),
              ...(attr.references?.length && { references: attr.references }),
            })
          }
        }
      }
    }

    return { tags: [...tagsByName.values()], tagsByName, attrs: [...attrsByName.values()], attrsByName }
  }

  let cached: ReturnType<typeof build> | undefined
  const data = () => (cached ??= build())

  const provider: IHTMLDataProvider = {
    getId: () => 'edge-volar-plugins',
    isApplicable: (languageId) => languageId === 'html',
    provideTags: () => data().tags,
    provideAttributes: (tag) => {
      const current = data()
      const specific = current.tagsByName.get(tag.toLowerCase())?.attributes ?? []

      return [...specific, ...current.attrs]
    },
    provideValues: (tag, attribute): IValueData[] => {
      const current = data()
      const tagAttr = current.tagsByName.get(tag.toLowerCase())?.attributes.find((a) => a.name === attribute)

      return tagAttr?.values ?? current.attrsByName.get(attribute)?.values ?? []
    },
  }

  return [provider]
}
