// Formats Edge (Volar) diagnostics as clean Markdown with surrounding template code snippets,
// ready to paste into an AI coding agent.
import fs from 'node:fs'
import path from 'node:path'
import type { EdgeDiagnostic } from './protocol.ts'

export interface FormatMarkdownOptions {
  rootDir?: string | null
  workspaceName?: string | null
  contextLines?: number
}

function readCodeSnippet(
  rootDir: string | null | undefined,
  diagnostic: EdgeDiagnostic,
  contextLines: number,
): string | null {
  if (!rootDir) {
    return null
  }

  const absPath = path.isAbsolute(diagnostic.file) ? diagnostic.file : path.join(rootDir, diagnostic.file)

  let raw: string

  try {
    raw = fs.readFileSync(absPath, 'utf8')
  } catch {
    return null
  }

  const lines = raw.split(/\r?\n/)

  if (lines.length === 0) {
    return null
  }

  const startLine = Math.max(1, diagnostic.line - contextLines)
  const endLine = Math.min(lines.length, Math.max(diagnostic.endLine, diagnostic.line) + contextLines)
  const gutterWidth = String(endLine).length
  const formatted: string[] = []

  for (let lineNo = startLine; lineNo <= endLine; lineNo += 1) {
    const isHighlighted = lineNo >= diagnostic.line && lineNo <= Math.max(diagnostic.endLine, diagnostic.line)
    const marker = isHighlighted ? '>' : ' '
    const num = String(lineNo).padStart(gutterWidth, ' ')
    formatted.push(`${marker} ${num} | ${lines[lineNo - 1] ?? ''}`)
  }

  return formatted.join('\n')
}

function formatMeta(diagnostic: EdgeDiagnostic): string {
  const details = [diagnostic.source, diagnostic.code].filter(Boolean).join(' ')

  return details ? `${diagnostic.severity} (${details})` : diagnostic.severity
}

export function formatDiagnosticBlock(diagnostic: EdgeDiagnostic, options: FormatMarkdownOptions = {}): string {
  const contextLines = options.contextLines ?? 2

  const parts = [
    `- **File:** \`${diagnostic.file}:${diagnostic.line}:${diagnostic.column}\``,
    `- **Severity:** ${formatMeta(diagnostic)}`,
    `- **Message:** ${diagnostic.message}`,
  ]

  const snippet = readCodeSnippet(options.rootDir, diagnostic, contextLines)

  if (snippet) {
    parts.push('', '```edge', snippet, '```')
  }

  return parts.join('\n')
}

export function formatDiagnosticsMarkdown(
  diagnostics: readonly EdgeDiagnostic[],
  options: FormatMarkdownOptions = {},
): string {
  if (diagnostics.length === 0) {
    return 'No Edge (Volar) diagnostics to report.'
  }

  if (diagnostics.length === 1) {
    return ['Fix the following Edge (Volar) diagnostic:', '', formatDiagnosticBlock(diagnostics[0], options)].join('\n')
  }

  const scope = options.workspaceName ? ` in \`${options.workspaceName}\`` : ''

  const sections = diagnostics.map(
    (item, idx) =>
      `### ${idx + 1}. \`${item.file}:${item.line}:${item.column}\`\n\n${formatDiagnosticBlock(item, options)}`,
  )

  return [
    `Fix the following ${diagnostics.length} Edge (Volar) diagnostics${scope}:`,
    '',
    ...sections.flatMap((section, idx) => (idx === 0 ? [section] : ['', section])),
  ].join('\n')
}
