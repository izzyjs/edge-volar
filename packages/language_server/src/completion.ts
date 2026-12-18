import { wireKind } from 'edge-volar'
import { URI } from 'vscode-uri'
import type { CompletionItem, LanguageServicePlugin, Position } from '@volar/language-service'
// Completion for what the generated code cannot offer by itself.
// The virtual TS only declares the state members the template already uses (`const { count } = __state`),
// so typing a new name would never list the rest of the component. This plug-in reads the type of
// `__state` with the checker and offers its members:
//   {{ inc| }}                      -> properties and methods of the state
//   'wire:click': 'inc|'            -> methods (wire:submit, wire:keydown.enter, ...)
//   'wire:model': 'co|'             -> properties
//   <button wire:click="inc|">      -> same, in plain HTML attributes
//   'wire:|' / <input wire:|>      -> the directive names themselves
import type ts from 'typescript'
import type { Provide } from 'volar-service-typescript'

type TS = typeof ts

type Want = 'all' | 'methods' | 'properties'

const KIND = { method: 2, field: 5, value: 12 } as const

// Livewire refuses to call lifecycle hooks from the browser, so they never belong in wire:click
const LIFECYCLE = /^(render|mount|boot|booted|hydrate|dehydrate|rendering|rendered|exception|updating|updated)/

// `import("/abs/path/node_modules/x", { with: ... }).Type` -> `Type`
const shortType = (t: string) => t.replace(/import\("[^"]*"(?:, \{[^)]*\})?\)\./g, '')

// Livewire 3 directives: [name, what it does]
const DIRECTIVES: [name: string, doc: string][] = [
  ['wire:model', 'Two-way binding to a property, synced on the next request'],
  ['wire:model.live', 'Binding synced on every input (debounced 150ms)'],
  ['wire:model.blur', 'Binding synced when the field loses focus'],
  ['wire:model.change', 'Binding synced on the change event'],
  ['wire:model.live.debounce.500ms', 'Live binding with a custom debounce'],
  ['wire:model.number', 'Binding cast to a number'],
  ['wire:model.boolean', 'Binding cast to a boolean'],
  ['wire:model.fill', 'Take the initial value from the HTML value attribute'],
  ['wire:click', 'Call a component method on click'],
  ['wire:click.prevent', 'Call a method on click, preventing the default action'],
  ['wire:submit', 'Call a method when the form is submitted (default prevented)'],
  ['wire:keydown', 'Call a method on keydown'],
  ['wire:keydown.enter', 'Call a method when Enter is pressed'],
  ['wire:keyup', 'Call a method on keyup'],
  ['wire:change', 'Call a method on change'],
  ['wire:blur', 'Call a method on blur'],
  ['wire:focus', 'Call a method on focus'],
  ['wire:input', 'Call a method on input'],
  ['wire:init', 'Call a method right after the component renders'],
  ['wire:poll', 'Refresh the component every 2.5s (or call a method)'],
  ['wire:poll.5s', 'Refresh the component every 5 seconds'],
  ['wire:loading', 'Show this element while a request is in flight'],
  ['wire:loading.remove', 'Hide this element while a request is in flight'],
  ['wire:loading.attr', 'Add an attribute while loading (e.g. disabled)'],
  ['wire:loading.class', 'Add classes while loading'],
  ['wire:target', 'Scope wire:loading/wire:dirty to an action or property'],
  ['wire:dirty', 'Show while a bound property differs from the server value'],
  ['wire:offline', 'Show while the browser is offline'],
  ['wire:key', 'Stable key for an element in a loop'],
  ['wire:ignore', 'Never morph this element or its children'],
  ['wire:ignore.self', 'Never morph this element, but update its children'],
  ['wire:navigate', 'SPA-style navigation for this link'],
  ['wire:navigate.hover', 'SPA navigation, prefetched on hover'],
  ['wire:confirm', 'Ask for confirmation before running the action'],
  ['wire:transition', 'Animate the element when it is shown or hidden'],
  ['wire:stream', 'Target for streamed content from $this->stream()'],
  ['wire:replace', 'Replace the element instead of morphing it'],
  ['wire:show', 'Show or hide the element from an expression'],
  ['wire:text', 'Set the element text from an expression'],
  ['wire:cloak', 'Hide the element until Livewire has initialized'],
  ['wire:current', 'Add classes when the link matches the current URL'],
  ['wire:ref', 'Name this element so the component can target it'],
]

// Livewire's magic actions, valid wherever a wire:click-like directive names a method
const MAGIC: [name: string, doc: string][] = [
  ['$refresh', 'Re-render the component without calling a method'],
  ['$set', "Set a property: $set('count', 0)"],
  ['$toggle', "Flip a boolean property: $toggle('open')"],
  ['$dispatch', "Dispatch an event: $dispatch('saved')"],
  ['$parent', 'Call a method on the parent component: $parent.save()'],
]

/** `wire:` directive names: as an object key (`'wire:|'`) or as an HTML attribute (`<input wire:|`) */
function directiveItems(start: Position, end: Position, html: boolean): CompletionItem[] {
  return DIRECTIVES.map(([name, doc], i) => {
    const value = html && wireKind(name.slice(5)) // methods/properties: open the quotes and list them right away

    return {
      label: name,
      kind: KIND.value,
      detail: 'Livewire',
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

const wireKey = (ts: TS, p: ts.PropertyAssignment) => {
  const key = ts.isStringLiteral(p.name) || ts.isIdentifier(p.name) ? p.name.text : ''
  const directive = /^wire:(.+)$/.exec(key)?.[1]

  return directive && wireKind(directive)
}

/** what kind of completion the cursor asks for, or undefined when state members do not belong there.
 *  `quoted`: the cursor is on the bare value of a wire:* key (`'wire:click': de|`), so names go in quotes */
function slot(ts: TS, node: ts.Node): { want: Want; quoted?: string } | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const p = node.parent

    if (!p || !ts.isPropertyAssignment(p) || p.initializer !== node) {
      return
    }

    const want = wireKey(ts, p)

    return want ? { want } : undefined
  }

  if (ts.isIdentifier(node)) {
    const p = node.parent
    const key = ts.isPropertyAssignment(p) && p.initializer === node ? wireKey(ts, p) : undefined

    if (key && ts.isPropertyAssignment(p)) {
      return { want: key, quoted: p.name.getText()[0] }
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

export function edgeCompletionPlugin(ts: TS): LanguageServicePlugin {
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

          let want: Want | undefined
          let quote: string | undefined
          let edit: { start: Position; end: Position } | undefined

          if (document.languageId === 'html') {
            // the HTML view keeps attributes as typed: read the directive from the text before the cursor
            const before = document.getText({ start: { line: position.line, character: 0 }, end: position })
            const typing = /\s(wire:[\w.:-]*)$/.exec(before)?.[1]

            if (typing && before.lastIndexOf('<') > before.lastIndexOf('>')) {
              return {
                isIncomplete: false,
                items: directiveItems(
                  { line: position.line, character: position.character - typing.length },
                  position,
                  true,
                ),
              }
            }

            const directive = /\bwire:([a-z][\w.-]*)\s*=\s*["'][^"']*$/.exec(before)?.[1]
            want = directive ? wireKind(directive) : undefined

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

            // `'wire:|'` as the key of a component argument: complete the directive name
            const isKey = ts.isPropertyAssignment(node.parent) && node.parent.name === node

            if (ts.isStringLiteral(node) && isKey && /^wire/.test(node.text)) {
              return {
                isIncomplete: false,
                items: directiveItems(document.positionAt(node.getStart(sf) + 1), position, false),
              }
            }

            const found = slot(ts, node)

            if (!found) {
              return undefined
            }

            want = found.want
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

            // wire:click & co. never call lifecycle hooks; wire:model never binds a method
            const fitsDirective = want === 'methods' ? isMethod && !LIFECYCLE.test(name) : want === 'all' || !isMethod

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
            for (const [name, doc] of MAGIC) {
              items.push({
                label: name,
                kind: KIND.method,
                detail: 'Livewire',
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
