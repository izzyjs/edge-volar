// Shared AST inspection helpers for Edge template state completion (used by both Standalone and Hybrid Mode).
import type ts from 'typescript'

type TS = typeof ts

export interface StateMember {
  name: string
  isMethod: boolean
  detail: string
}

export interface StateSlot {
  want: 'all' | 'methods' | 'properties'
  /** Matched directive key on a component argument (`'wire:click'`), when the cursor is in its value. */
  directiveKey?: string
  /** Quote character to wrap bare values (`'wire:click': inc|` -> `'increment'`). */
  quoted?: string
  /** Replacement span in the virtual TS file when wrapping bare values. */
  editSpan?: { start: number; length: number }
  /** Cursor is inside a component argument object key starting with a directive prefix (`'wire:|'`). */
  isDirectiveKey?: boolean
  keySpan?: { start: number; length: number }
  keyText?: string
}

// `import("/abs/path/node_modules/x", { with: ... }).Type` -> `Type`
export const shortType = (t: string) => t.replace(/import\("[^"]*"(?:, \{[^)]*\})?\)\./g, '')

/** Deepest AST node whose range contains `pos` (end-inclusive, so `co|` finds `co`). */
export function nodeAt(ts: TS, sf: ts.SourceFile, pos: number): ts.Node {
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

export function renderFunction(ts: TS, sf: ts.SourceFile): ts.FunctionDeclaration | undefined {
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name?.text === '__render') {
      return s
    }
  }

  return undefined
}

/** Names the generated code already declares in `__render` (TypeScript lists those itself). */
export function hoistedNames(ts: TS, fn: ts.FunctionDeclaration): Set<string> {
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

/** Extracts visible template state members from `__render(__state)` using the TypeScript checker. */
export function extractStateMembers(
  ts: TS,
  program: ts.Program,
  sf: ts.SourceFile,
  skipHoisted: boolean,
): StateMember[] {
  const fn = renderFunction(ts, sf)
  const param = fn?.parameters[0]

  if (!fn?.body || !param) {
    return []
  }

  const checker = program.getTypeChecker()
  const state = checker.getTypeAtLocation(param)
  const skip = skipHoisted ? hoistedNames(ts, fn) : new Set<string>()
  const out: StateMember[] = []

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

    // Only what the component declares (or a base class of the project), not framework Component internals
    if (decl.getSourceFile().fileName.includes('/node_modules/')) {
      continue
    }

    const type = checker.getTypeOfSymbolAtLocation(sym, param)

    const isMethod =
      ts.isMethodDeclaration(decl) ||
      ts.isMethodSignature(decl) ||
      (type.getCallSignatures().length > 0 && !ts.isPropertyDeclaration(decl))

    out.push({ name, isMethod, detail: shortType(checker.typeToString(type, param)) })
  }

  return out
}

/**
 * Inspects what kind of state/directive completion the cursor asks for inside `__render`.
 * Only treats a component-argument key as a directive when it matches one of `directivePrefixes` (e.g. `['wire:']`),
 * so ordinary props like `@ui.button({ label: co| })` still receive full state member completions.
 */
export function inspectStateSlot(
  ts: TS,
  sf: ts.SourceFile,
  offset: number,
  directivePrefixes: readonly string[],
): StateSlot | undefined {
  const fn = renderFunction(ts, sf)

  if (!fn?.body || offset < fn.body.getStart(sf) || offset > fn.body.end) {
    return undefined
  }

  let node = nodeAt(ts, sf, offset)

  // `'wire:model': |}`: missing value is zero-width before spaces, cursor lands on the object
  if (ts.isObjectLiteralExpression(node)) {
    const empty = node.properties.find((p) => {
      const valueMissing = ts.isPropertyAssignment(p) && p.initializer.getFullWidth() === 0

      return valueMissing && p.end <= offset && !sf.text.slice(p.end, offset).trim()
    })

    if (empty && ts.isPropertyAssignment(empty)) {
      node = empty.initializer
    }
  }

  const isKey = ts.isPropertyAssignment(node.parent) && node.parent.name === node

  if (ts.isStringLiteral(node) && isKey) {
    const matchesPrefix = directivePrefixes.some((p) => node.text.startsWith(p.slice(0, -1)))

    if (matchesPrefix) {
      return {
        want: 'all',
        isDirectiveKey: true,
        keySpan: { start: node.getStart(sf) + 1, length: offset - (node.getStart(sf) + 1) },
        keyText: node.text,
      }
    }

    return undefined
  }

  const matchesDirectiveKey = (p: ts.PropertyAssignment): string | undefined => {
    const key = ts.isStringLiteral(p.name) || ts.isIdentifier(p.name) ? p.name.text : ''

    return key && directivePrefixes.some((prefix) => key.startsWith(prefix)) ? key : undefined
  }

  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const p = node.parent

    if (!p || !ts.isPropertyAssignment(p) || p.initializer !== node) {
      return undefined
    }

    const key = matchesDirectiveKey(p)

    return key ? { want: 'all', directiveKey: key } : undefined
  }

  if (ts.isIdentifier(node)) {
    const p = node.parent

    if (ts.isPropertyAssignment(p) && p.initializer === node) {
      const key = matchesDirectiveKey(p)

      if (key) {
        const start = node.text ? node.getStart(sf) : offset

        return {
          want: 'all',
          directiveKey: key,
          quoted: p.name.getText(sf)[0],
          editSpan: { start, length: offset - start },
        }
      }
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

  // `{{ | }}`: nothing typed yet, cursor sits inside `__e( )`
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === '__e') {
    return { want: 'all' }
  }

  return undefined
}
