// A page's state is the locals its controllers pass: `view.render('pages/posts/index', { posts, user })`.
// The app's own TypeScript (the version in its node_modules) reads every such call under app/ and the plug-in types
// the page with them, so a page template declares nothing. Each call is one member of a union, with literal string
// and boolean values kept (`screen: 'ok'`), so a template narrows on them. `// @source` above each key sends the
// editor's go-to to that key in the controller. Livewire components (`this.view.render`) are left to their own plug-in.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import type ts from 'typescript'

/** One local of one render call: its type as text, and where its key is written (1-based) */
interface Local {
  type: string
  file: string
  line: number
  column: number
}

/** view name ('pages/posts/index') -> one record of locals per render call */
export type PageLocals = Map<string, Record<string, Local>[]>

const FLAGS = (t: typeof ts) =>
  t.NodeBuilderFlags.NoTruncation | t.NodeBuilderFlags.UseFullyQualifiedType | t.NodeBuilderFlags.IgnoreErrors

// a non-exported type is written out member by member, this many levels deep; past that it is `any`
const MAX_DEPTH = 3

/**
 * Reads the render calls of an AdonisJS app. `scan()` builds on the previous program, so a scan after a save only
 * re-checks what changed.
 */
export function pageScanner(root: string, outDir: string) {
  let t: typeof ts

  try {
    t = createRequire(path.join(root, 'package.json'))('typescript') as typeof ts
  } catch {
    return undefined // no TypeScript in the app: pages stay untyped
  }

  let program: ts.Program | undefined

  const configFile = path.join(root, 'tsconfig.json')

  /** The app's tsconfig: every file it includes, so `declare module` augmentations (auth, config) count too */
  const config = () => {
    const parsed = fs.existsSync(configFile)
      ? t.getParsedCommandLineOfConfigFile(configFile, {}, { ...t.sys, onUnRecoverableConfigFileDiagnostic() {} })
      : undefined

    return {
      files: parsed?.fileNames ?? [],
      options: parsed?.options ?? { module: t.ModuleKind.NodeNext, moduleResolution: t.ModuleResolutionKind.NodeNext },
    }
  }

  return {
    scan(): PageLocals {
      const { files, options } = config()
      const appDir = path.join(root, 'app') + path.sep
      const typesDir = path.join(root, 'types') + path.sep
      const renderCallRe = /\.\s*render(?:Sync)?\s*\(/
      const livewireRenderRe = /\bthis\s*\.\s*view\s*\.\s*render(?:Sync)?\s*\(/g
      const ambientRe = /\bdeclare\s+(?:module|global)\b|\/\/\/\s*<reference/
      const renderCandidates: string[] = []
      const ambientFiles: string[] = []

      for (const file of files) {
        if (file.endsWith('.d.ts') || file.startsWith(typesDir)) {
          ambientFiles.push(file)
          continue
        }

        let content = ''

        try {
          content = fs.readFileSync(file, 'utf8')
        } catch {
          continue
        }

        if (file.startsWith(appDir) && renderCallRe.test(content.replace(livewireRenderRe, ''))) {
          renderCandidates.push(file)
        } else if (ambientRe.test(content)) {
          ambientFiles.push(file)
        }
      }

      if (!renderCandidates.length) {
        return new Map()
      }

      const current = t.createProgram([...renderCandidates, ...ambientFiles], options, undefined, program)
      program = current
      const checker = current.getTypeChecker()
      const pages: PageLocals = new Map()

      const serialize = (type: ts.Type, at: ts.Node, depth: number): string => {
        if (type.flags & (t.TypeFlags.Any | t.TypeFlags.Unknown)) {
          return 'any'
        }

        const node = checker.typeToTypeNode(type, undefined, FLAGS(t))

        return node ? portable(node, at.getSourceFile(), depth) : 'any'
      }

      /** `import("./rel.js").Name` from outDir for a type its module exports */
      const imported = (file: string, name: string) => {
        const rel = path
          .relative(outDir, file.replace(/(\.d)?\.[cm]?tsx?$/, ''))
          .split(path.sep)
          .join('/')

        return `import(${JSON.stringify(rel.startsWith('.') ? `${rel}.js` : `./${rel}.js`)}).${name}`
      }

      const exportedFrom = (source: ts.SourceFile, name: string) => {
        const module = checker.getSymbolAtLocation(source)

        return !!module && checker.getExportsOfModule(module).some((s) => s.name === name)
      }

      /**
       * A type printed by TypeScript, made to resolve from outDir: `import("/abs").Name` becomes relative, and a name
       * of the app (`Row`, declared in the controller) an import when exported, else written out. Globals stay.
       */
      const portable = (node: ts.TypeNode, from: ts.SourceFile, depth: number): string => {
        const replaced = (text: string) => t.factory.createTypeReferenceNode(t.factory.createIdentifier(text))

        const result = t.transform(node, [
          (context) => {
            const visit = (child: ts.Node): ts.Node => {
              if (t.isImportTypeNode(child) && child.qualifier && t.isIdentifier(child.qualifier)) {
                const literal = t.isLiteralTypeNode(child.argument) ? child.argument.literal : undefined
                const file = literal && t.isStringLiteral(literal) ? literal.text : ''

                const source = ['.ts', '.d.ts', '.mts', '.d.mts']
                  .map((ext) => current.getSourceFile(file + ext))
                  .find(Boolean)

                return replaced(source ? reference(source, child.qualifier.text, depth) : 'any')
              }

              if (t.isTypeReferenceNode(child) && t.isIdentifier(child.typeName)) {
                const symbol = checker
                  .getSymbolsInScope(from, t.SymbolFlags.Type)
                  .find((s) => s.name === (child.typeName as ts.Identifier).text)

                const source = symbol?.declarations?.[0]?.getSourceFile()

                // a global (Array, Date, Record) or a type parameter: as printed
                if (
                  source &&
                  !current.isSourceFileDefaultLibrary(source) &&
                  !source.fileName.includes('/typescript/lib/')
                ) {
                  const args = child.typeArguments?.map((a) => portable(a, from, depth))
                  const name = reference(source, child.typeName.text, depth)

                  return replaced(args?.length && !name.startsWith('{') ? `${name}<${args.join(', ')}>` : name)
                }
              }

              return t.visitEachChild(child, visit, context)
            }

            return (root) => t.visitNode(root, visit) as ts.TypeNode
          },
        ])

        try {
          return t.createPrinter().printNode(t.EmitHint.Unspecified, result.transformed[0], from)
        } finally {
          result.dispose()
        }
      }

      /** A named type of the app: an import when its module exports it, else written out (a few levels deep) */
      const reference = (source: ts.SourceFile, name: string, depth: number): string => {
        if (exportedFrom(source, name)) {
          return imported(source.fileName, name)
        }

        return depth < MAX_DEPTH ? writtenOut(source, name, depth + 1) : 'any'
      }

      /** A type declared but not exported (an interface inside a controller): its members, as a type literal */
      const writtenOut = (source: ts.SourceFile, name: string, depth: number) => {
        const symbol = checker
          .getSymbolsInScope(source, t.SymbolFlags.Type)
          .find((s) => s.name === name && s.declarations?.some((d) => d.getSourceFile() === source))

        if (!symbol) {
          return 'any'
        }

        const declared = checker.getDeclaredTypeOfSymbol(symbol)

        const members = checker.getPropertiesOfType(declared).map((p) => {
          const optional = p.flags & t.SymbolFlags.Optional ? '?' : ''

          return `${JSON.stringify(p.name)}${optional}: ${serialize(checker.getTypeOfSymbolAtLocation(p, source), source, depth)}`
        })

        return members.length ? `{ ${members.join('; ')} }` : 'any'
      }

      /** `screen: 'ok'`, `failed: true`, `row: null`: the literal type, which the checker widens (discriminants) */
      const literal = (declaration: ts.Declaration | undefined) => {
        if (!declaration || !t.isPropertyAssignment(declaration)) {
          return undefined
        }

        const value = declaration.initializer

        if (t.isStringLiteral(value) || t.isNoSubstitutionTemplateLiteral(value)) {
          return JSON.stringify(value.text)
        }

        if ([t.SyntaxKind.TrueKeyword, t.SyntaxKind.FalseKeyword, t.SyntaxKind.NullKeyword].includes(value.kind)) {
          return value.getText()
        }

        return undefined
      }

      const record = (call: ts.CallExpression, view: string) => {
        const locals: Record<string, Local> = {}
        const argument = call.arguments[1]

        if (argument) {
          const type = checker.getTypeAtLocation(argument)

          for (const prop of checker.getPropertiesOfType(type)) {
            const declaration = prop.valueDeclaration ?? prop.declarations?.[0]
            const where = declaration ?? argument
            const source = where.getSourceFile()
            const position = source.getLineAndCharacterOfPosition(where.getStart(source))

            locals[prop.name] = {
              type: literal(declaration) ?? serialize(checker.getTypeOfSymbolAtLocation(prop, argument), argument, 0),
              file: source.fileName,
              line: position.line + 1,
              column: position.character + 1,
            }
          }
        }

        pages.set(view, [...(pages.get(view) ?? []), locals])
      }

      for (const source of current.getSourceFiles()) {
        if (!source.fileName.startsWith(appDir) || source.isDeclarationFile) {
          continue
        }

        const visit = (node: ts.Node) => {
          if (t.isCallExpression(node) && t.isPropertyAccessExpression(node.expression)) {
            const callee = node.expression
            const [name] = node.arguments
            // `this.view.render(...)` is a Livewire component's own view: its plug-in types it

            const livewire =
              t.isPropertyAccessExpression(callee.expression) &&
              callee.expression.expression.kind === t.SyntaxKind.ThisKeyword &&
              callee.expression.name.text === 'view'

            const fixedName = name && (t.isStringLiteral(name) || t.isNoSubstitutionTemplateLiteral(name))
            const pageRender = /^render(Sync)?$/.test(callee.name.text) && /view$/i.test(callee.expression.getText())

            if (pageRender && fixedName && !livewire) {
              record(node, name.text.replace(/\.edge$/, ''))
            }
          }

          t.forEachChild(node, visit)
        }

        visit(source)
      }

      return pages
    },
  }
}

/**
 * `interface EdgePageState { 'pages/posts/index': ... }`: per page, the union of its render calls. A key only some
 * calls pass is optional (`?: undefined`) in the others.
 */
export function pageStateTypes(pages: PageLocals, outDir: string): string {
  const entries = [...pages].sort(([a], [b]) => a.localeCompare(b))

  const lines = entries.map(([view, calls]) => {
    const names = [...new Set(calls.flatMap((call) => Object.keys(call)))].sort()

    const members = calls.map((call) => {
      const fields = names.map((name) => {
        const local = call[name]

        if (!local) {
          return `      ${JSON.stringify(name)}?: undefined`
        }

        const file = path.relative(outDir, local.file).split(path.sep).join('/')

        return `      // @source ${file}:${local.line}:${local.column}\n      ${JSON.stringify(name)}: ${local.type}`
      })

      return `{\n${fields.join('\n')}\n    }`
    })

    return `  ${JSON.stringify(view)}:\n    | ${[...new Set(members)].join('\n    | ')}`
  })

  return `// generated by edge-volar-adonis from the view.render() calls under app/\ninterface EdgePageState {\n${lines.join('\n')}\n}\n`
}
