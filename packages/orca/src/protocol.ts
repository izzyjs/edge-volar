// Shared types and panel <-> worker contract for the Edge (Volar) Orca plugin.

export type DiagnosticSeverity = 'error' | 'warning' | 'info' | 'hint'

export interface EdgeDiagnostic {
  id: string
  /** Path relative to the workspace root (POSIX separators, matching `editor.open`). */
  file: string
  /** 1-based start line. */
  line: number
  /** 1-based start column. */
  column: number
  /** 1-based end line. */
  endLine: number
  /** 1-based end column. */
  endColumn: number
  severity: DiagnosticSeverity
  message: string
  code: string | null
  source: string | null
}

export type DiagnosticsStatus = 'idle' | 'checking' | 'ready' | 'disabled' | 'no-workspace' | 'error'

export interface DiagnosticsSnapshot {
  status: DiagnosticsStatus
  workspaceId: string | null
  workspaceName: string | null
  workspacePath: string | null
  filesChecked: number
  errorCount: number
  warningCount: number
  diagnostics: EdgeDiagnostic[]
  checkedAt: number | null
  errorMessage: string | null
}

declare module 'orca' {
  interface PluginRequests {
    /** Reads the latest Edge (Volar) diagnostics snapshot for the focused workspace. */
    'diagnostics.get': { output: DiagnosticsSnapshot }
    /** Runs a fresh diagnostics pass across `.edge` files in the focused workspace. */
    'diagnostics.check': { input: { forceRestart?: boolean }; output: DiagnosticsSnapshot }
    /** Opens a workspace-relative `.edge` file in Orca's editor. */
    'diagnostics.openFile': { input: { file: string }; output: { opened: boolean } }
    /** Formats one or more diagnostics as Markdown (with code context) and copies to clipboard. */
    'diagnostics.copyMarkdown': {
      input: { diagnostics: EdgeDiagnostic[] }
      output: { copied: boolean; markdown: string }
    }
    /** Restarts the Edge (Volar) language server and re-checks the focused workspace. */
    'server.restart': { output: DiagnosticsSnapshot }
  }

  interface PluginPanelEvents {
    /** Broadcast to open panels whenever diagnostics or status change. */
    'diagnostics.updated': DiagnosticsSnapshot
  }
}
