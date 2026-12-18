// The TextMate grammar on real lines: Edge constructs get their scopes and embed TypeScript where Edge runs JS.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { test } from '@japa/runner'
import onig from 'vscode-oniguruma'
import vsctm from 'vscode-textmate'

const require = createRequire(import.meta.url)
const grammarFile = new URL('../syntaxes/edge.tmLanguage.json', import.meta.url)

async function tokenize(lines: string[]) {
  await onig.loadWASM(fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')).buffer)

  const registry = new vsctm.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns: string[]) => new onig.OnigScanner(patterns),
      createOnigString: (s: string) => new onig.OnigString(s),
    }),
    loadGrammar: async (scope: string) => {
      if (scope === 'text.html.edge') {
        return vsctm.parseRawGrammar(fs.readFileSync(grammarFile, 'utf8'), 'edge.json')
      }
      // stand-ins for the grammars VS Code ships (TypeScript, HTML)

      const stub = scope === 'source.ts' ? 'stub.ts' : 'stub.html'

      return scope === 'source.ts' || scope === 'text.html.basic'
        ? ({
            scopeName: scope,
            repository: {},
            patterns: [{ match: '[A-Za-z0-9_$]+', name: stub }],
          } as vsctm.IRawGrammar)
        : null
    },
  })

  const grammar = await registry.loadGrammar('text.html.edge')

  if (!grammar) {
    throw new Error('edge.tmLanguage.json did not load')
  }

  let stack = vsctm.INITIAL
  const rows: [text: string, scopes: string][] = []

  for (const line of lines) {
    const result = grammar.tokenizeLine(line, stack)
    stack = result.ruleStack

    for (const t of result.tokens) {
      rows.push([line.slice(t.startIndex, t.endIndex), t.scopes.slice(1).join(' ')])
    }
  }

  return (text: string, scope: RegExp) => rows.some(([t, s]) => t.includes(text) && scope.test(s))
}

test('Edge constructs get their scopes and embedded TypeScript', async ({ assert }) => {
  const has = await tokenize([
    '{{-- @ts',
    '  declare const $props: { a: 1 }',
    '--}}',
    '<p>{{ user.name }} and {{{ html }}} @{{ literal }}</p>',
    "@ui.button({ tone: 'brand' })",
    '  @if(a && b)',
    '@end',
    '{{-- normal comment --}}',
  ])

  assert.isTrue(has('@ts', /keyword\.control\.edge/) && has('declare', /source\.ts/), '{{-- @ts opens a TS block')
  assert.isTrue(has('user', /source\.ts/) && has('html', /source\.ts/), '{{ }} holds source.ts')
  assert.isFalse(has('literal', /source\.ts/), '@{{ literal }} is not an expression')
  assert.isTrue(has('@', /keyword\.control\.edge/) && has('tone', /source\.ts/), 'tag arguments are source.ts')
  assert.isTrue(has('normal comment', /comment\.block\.edge/), 'plain comment')
  assert.isTrue(has('@end', /keyword\.control\.edge/), '@end')
})
