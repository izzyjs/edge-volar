import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import { formatDiagnosticsMarkdown } from './markdown.ts'
import type { EdgeDiagnostic } from './protocol.ts'

test('formats a single diagnostic with surrounding Edge template code snippet', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-edge-md-'))

  try {
    const file = path.join(root, 'views/card.edge')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, ['<div>', '  <h1>{{ post.title }}</h1>', '  <p>{{ post.titel }}</p>', '</div>'].join('\n'))

    const diag: EdgeDiagnostic = {
      id: 'd1',
      file: 'views/card.edge',
      line: 3,
      column: 14,
      endLine: 3,
      endColumn: 19,
      severity: 'error',
      message: "Property 'titel' does not exist on type 'Post'.",
      code: '2339',
      source: 'ts',
    }

    const md = formatDiagnosticsMarkdown([diag], { rootDir: root })

    assert.ok(md.includes('Fix the following Edge (Volar) diagnostic:'))
    assert.ok(md.includes('`views/card.edge:3:14`'))
    assert.ok(md.includes('error (ts 2339)'))
    assert.ok(md.includes("Property 'titel' does not exist on type 'Post'."))
    assert.ok(md.includes('```edge'))
    assert.ok(md.includes('> 3 |   <p>{{ post.titel }}</p>'))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('formats multiple diagnostics with numbered headings and workspace name', () => {
  const items: EdgeDiagnostic[] = [
    {
      id: 'd1',
      file: 'views/a.edge',
      line: 1,
      column: 2,
      endLine: 1,
      endColumn: 5,
      severity: 'error',
      message: 'First error',
      code: '2304',
      source: 'ts',
    },
    {
      id: 'd2',
      file: 'views/b.edge',
      line: 4,
      column: 1,
      endLine: 4,
      endColumn: 6,
      severity: 'warning',
      message: 'Second warning',
      code: null,
      source: 'edge',
    },
  ]

  const md = formatDiagnosticsMarkdown(items, { workspaceName: 'demo-app' })

  assert.ok(md.includes('Fix the following 2 Edge (Volar) diagnostics in `demo-app`:'))
  assert.ok(md.includes('### 1. `views/a.edge:1:2`'))
  assert.ok(md.includes('### 2. `views/b.edge:4:1`'))
})
