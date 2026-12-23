// `orca plugin check` renders each scenario on a fresh mock host so we verify every panel state.
import { defineCheck } from 'orca/testing'

const cleanSnapshot = {
  status: 'ready',
  workspaceId: 'ws-1',
  workspaceName: 'adonis-app',
  workspacePath: '/workspace/adonis-app',
  filesChecked: 14,
  errorCount: 0,
  warningCount: 0,
  diagnostics: [],
  checkedAt: 1_760_000_000_000,
  errorMessage: null,
}

const errorsSnapshot = {
  status: 'ready',
  workspaceId: 'ws-1',
  workspaceName: 'adonis-app',
  workspacePath: '/workspace/adonis-app',
  filesChecked: 14,
  errorCount: 2,
  warningCount: 1,
  diagnostics: [
    {
      id: 'resources/views/posts/show.edge:8:12:0',
      file: 'resources/views/posts/show.edge',
      line: 8,
      column: 12,
      endLine: 8,
      endColumn: 17,
      severity: 'error',
      message: "Property 'titel' does not exist on type 'Post'.",
      code: '2339',
      source: 'ts',
    },
    {
      id: 'resources/views/components/button.edge:4:1:1',
      file: 'resources/views/components/button.edge',
      line: 4,
      column: 1,
      endLine: 4,
      endColumn: 10,
      severity: 'error',
      message: "Unclosed block tag '@if' — missing '@end'.",
      code: 'edge-unclosed-tag',
      source: 'edge',
    },
    {
      id: 'resources/views/home.edge:3:5:2',
      file: 'resources/views/home.edge',
      line: 3,
      column: 5,
      endLine: 3,
      endColumn: 11,
      severity: 'warning',
      message: "'unused' is declared but its value is never read.",
      code: '6133',
      source: 'ts',
    },
  ],
  checkedAt: 1_760_000_000_000,
  errorMessage: null,
}

export default defineCheck({
  noWorkspace: {},
  clean: {
    storage: { lastSnapshot: cleanSnapshot },
  },
  withErrors: {
    storage: { lastSnapshot: errorsSnapshot },
  },
  disabled: {
    settings: { enable: false },
  },
})
