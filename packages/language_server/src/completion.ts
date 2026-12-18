import { URI } from 'vscode-uri'
import type { CompletionItem, LanguageServicePlugin, Position } from '@volar/language-service'
import type { DirectiveSet, DirectiveTarget } from 'edge-volar'
// Completion for what the generated code cannot offer by itself.
// The virtual TS only declares the state members the template already uses (`const { count } = __state`),
// so typing a new name would never list the rest of the component. This plug-in reads the type of
// `__state` with the checker and offers its members:
//   {{ inc| }}                      -> properties and methods of the state
// and, for the directives plug-ins declare (Livewire's wire:*, see DirectiveSet):
//   'wire:click': 'inc|'            -> methods
//   'wire:model': 'co|'             -> properties
//   <button wire:click="inc|">      -> same, in plain HTML attributes
//   'wire:|' / <input wire:|>      -> the directive names themselves
import type ts from 'typescript'
import type { Provide } from 'volar-service-typescript'

type TS = typeof ts

type Want = 'all' | DirectiveTarget

const KIND = { method: 2, field: 5, value: 12 } as const

// `import("/abs/path/node_modules/x", { with: ... }).Type` -> `Type`
const shortType = (t: string) => t.replace(/import\("[^"]*"(?:, \{[^)]*\})?\)\./g, '')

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

/** deepest node whose range contains pos (end inclusive, so `co|` finds `co`) */
function nodeAt(ts: TS, sf: ts.SourceFile, pos: number) {
  let found: ts.Node = sf

  const visit = (n: ts.Node) => {
    if (n.getFullStart() <= pos && pos <= n.end) {
      found = n
      ts.forEachChild(n, visit)
    }
  }

  ts.forEachChild(sf, visit)

  return found
}

function renderFunction(ts: TS, sf: ts.SourceFile) {
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name?.text === '__render') {
      return s
    }
  }

  return undefined
}

/** names the generated code already declares in __render (TypeScript lists those itself) */
function hoisted(ts: TS, fn: ts.FunctionDeclaration) {
  const names = new Set<string>()

  for (const s of fn.body?.statements ?? []) {
    if (!ts.isVariableStatement(s)) {
      continue
    }

    for (const d of s.declarationList.declarations) {
      if (ts.isObjectBindingPattern(d.name)) {
        for (const e of d.name.elements) {
          if (ts.isIdentifier(e.name)) {
            names.add(e.name.text)
          }
        }
      }
    }
  }

  return names
}

/** The directive set and target of a component-argument key like `'wire:click'` */
function directiveKey(ts: TS, sets: DirectiveSet[], p: ts.PropertyAssignment) {
  const key = ts.isStringLiteral(p.name) || ts.isIdentifier(p.name) ? p.name.text : ''
  const set = sets.find((d) => key.startsWith(d.prefix))
  const target = set?.target(key.slice(set.prefix.length))

  return set && target ? { set, target } : undefined
}

interface Slot {
  want: Want
  set?: DirectiveSet
  /** the cursor is on the bare value of a directive key (`'wire:click': de|`), so names go in quotes */
  quoted?: string
}

/** what kind of completion the cursor asks for, or undefined when state members do not belong there */
function slot(ts: TS, sets: DirectiveSet[], node: ts.Node): Slot | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const p = node.parent

    if (!p || !ts.isPropertyAssignment(p) || p.initializer !== node) {
      return
    }

    const found = directiveKey(ts, sets, p)

    return found ? { want: found.target, set: found.set } : undefined
  }

  if (ts.isIdentifier(node)) {
    const p = node.parent
    const key = ts.isPropertyAssignment(p) && p.initializer === node ? directiveKey(ts, sets, p) : undefined

    if (key && ts.isPropertyAssignment(p)) {
      return { want: key.target, set: key.set, quoted: p.name.getText()[0] }
    }

    if (ts.isPropertyAccessExpression(p) && p.name === node) {
      return undefined
    }

    const isName =
      (ts.isPropertyAssignment(p) || ts.isBindingElement(p) || ts.isVariableDeclaration(p) || ts.isParameter(p)) &&
      p.name === node

    if (isName || ts.isArrayBindingPattern(p) || ts.isObjectBindingPattern(p)) {
      return undefined
    }

    return { want: 'all' }
  }

  // `{{ | }}`: nothing typed yet, the cursor sits inside `__e( )`
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === '__e') {
    return { want: 'all' }
  }

  return undefined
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

          const fn = renderFunction(ts, sf)
          const param = fn?.parameters[0]

          if (!fn?.body || !param) {
            return undefined
          }

          if (!want) {
            const offset = document.offsetAt(position)

            if (offset < fn.body.getStart(sf) || offset > fn.body.end) {
              return undefined
            }

            let node = nodeAt(ts, sf, offset)

            // `'wire:model': |}`: the missing value is a zero-width node before the spaces, so the cursor lands on the object
            if (ts.isObjectLiteralExpression(node)) {
              const empty = (node as ts.ObjectLiteralExpression).properties.find((p) => {
                const valueMissing = ts.isPropertyAssignment(p) && p.initializer.getFullWidth() === 0

                return valueMissing && p.end <= offset && !sf.text.slice(p.end, offset).trim()
              })

              if (empty && ts.isPropertyAssignment(empty)) {
                node = empty.initializer
              }
            }

            // `'wire:|'` as the key of a component argument: complete the directive names
            const isKey = ts.isPropertyAssignment(node.parent) && node.parent.name === node

            const keySet =
              ts.isStringLiteral(node) && isKey && sets.find((d) => node.text.startsWith(d.prefix.slice(0, -1)))

            if (keySet) {
              const start = document.positionAt(node.getStart(sf) + 1)

              return { isIncomplete: false, items: directiveItems(keySet, start, position, false) }
            }

            const found = slot(ts, sets, node)

            if (!found) {
              return undefined
            }

            want = found.want
            active = found.set
            quote = found.quoted

            if (quote) {
              edit = {
                start: ts.isIdentifier(node) && node.text ? document.positionAt(node.getStart(sf)) : position,
                end: position,
              }
            }
          }

          const checker = program.getTypeChecker()
          const state = checker.getTypeAtLocation(param)
          const skip = want === 'all' ? hoisted(ts, fn) : new Set()
          const items: CompletionItem[] = []

          for (const sym of checker.getPropertiesOfType(state)) {
            const name = sym.getName()
            const decl = sym.valueDeclaration ?? sym.declarations?.[0]

            const isPrivateName = name.startsWith('_') || name.startsWith('#')

            if (!decl || skip.has(name) || isPrivateName) {
              continue
            }

            const flags = ts.getCombinedModifierFlags(decl)

            if (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) {
              continue
            }

            const type = checker.getTypeOfSymbolAtLocation(sym, param)

            const isMethod =
              ts.isMethodDeclaration(decl) ||
              ts.isMethodSignature(decl) ||
              (type.getCallSignatures().length > 0 && !ts.isPropertyDeclaration(decl))

            // a directive that calls a method never lists hidden ones (lifecycle hooks); one that binds, no method
            const callable = isMethod && !active?.isHiddenMethod?.(name)
            const fitsDirective = want === 'methods' ? callable : want === 'all' || !isMethod

            if (!fitsDirective) {
              continue
            }

            // only what the component declares (or a base class of the project): the framework's Component
            // members (ctx, app, dispatch, addError, ...) are not something a template names
            if (decl.getSourceFile().fileName.includes('/node_modules/')) {
              continue
            }

            items.push({
              label: name,
              kind: isMethod ? KIND.method : KIND.field,
              detail: shortType(checker.typeToString(type, param)),
              sortText: '0' + name,
            })
          }

          if (want === 'methods') {
            for (const [name, doc] of active?.extraMethods ?? []) {
              items.push({
                label: name,
                kind: KIND.method,
                detail: active?.label,
                documentation: doc,
                sortText: '1' + name,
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
