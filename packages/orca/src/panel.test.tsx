import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel.tsx'
import type { DiagnosticsSnapshot } from './protocol.ts'

const sampleWithIssues: DiagnosticsSnapshot = {
  status: 'ready',
  workspaceId: 'ws-1',
  workspaceName: 'my-app',
  workspacePath: '/tmp/my-app',
  filesChecked: 3,
  errorCount: 1,
  warningCount: 1,
  diagnostics: [
    {
      id: 'd-1',
      file: 'resources/views/home.edge',
      line: 4,
      column: 9,
      endLine: 4,
      endColumn: 14,
      severity: 'error',
      message: "Property 'titel' does not exist on type 'Post'.",
      code: '2339',
      source: 'ts',
    },
    {
      id: 'd-2',
      file: 'resources/views/about.edge',
      line: 2,
      column: 3,
      endLine: 2,
      endColumn: 9,
      severity: 'warning',
      message: 'Unused variable in template.',
      code: '6133',
      source: 'ts',
    },
  ],
  checkedAt: 1_760_000_000_000,
  errorMessage: null,
}

test('renders diagnostics, filters by query and severity, and opens files on click', async () => {
  const opened: string[] = []
  const copiedBatches: number[] = []
  let checkCount = 0

  const host = mockHost({
    requests: {
      'diagnostics.get': () => sampleWithIssues,
      'diagnostics.check': () => {
        checkCount += 1

        return { ...sampleWithIssues, errorCount: 0, warningCount: 0, diagnostics: [] }
      },
      'diagnostics.openFile': ({ file }) => {
        opened.push(file)

        return { opened: true }
      },
      'diagnostics.copyMarkdown': ({ diagnostics }) => {
        copiedBatches.push(diagnostics.length)

        return { copied: true, markdown: 'copied-md' }
      },
      'server.restart': () => sampleWithIssues,
    },
  })

  const view = await mount(panel, { host })

  assert.equal(view.find({ role: 'status' })?.text, '1 error')
  assert.ok(view.find({ label: 'resources/views/home.edge:4:9' }))
  assert.ok(view.find({ label: 'resources/views/about.edge:2:3' }))

  // Clicking Open opens that file in Orca's editor
  await view.press({ testId: 'open-d-1' })
  assert.deepEqual(opened, ['resources/views/home.edge'])

  // Copying a single diagnostic and copying all visible diagnostics as Markdown
  await view.press({ testId: 'copy-d-1' })
  assert.equal(view.find({ testId: 'copy-d-1' })?.text, 'Copied')
  await view.press({ label: 'Copy all as Markdown' })
  assert.deepEqual(copiedBatches, [1, 2])

  // Filtering by severity hides warnings
  await view.select({ label: 'Severity' }, 'error')
  assert.ok(view.find({ label: 'resources/views/home.edge:4:9' }))
  assert.equal(view.find({ label: 'resources/views/about.edge:2:3' }), null)

  // Reset severity and filter by text query
  await view.select({ label: 'Severity' }, 'all')
  await view.type({ label: 'Filter diagnostics' }, 'about.edge')
  assert.equal(view.find({ label: 'resources/views/home.edge:4:9' }), null)
  assert.ok(view.find({ label: 'resources/views/about.edge:2:3' }))

  // Refreshing calls diagnostics.check and transitions to clean state
  await view.press({ label: 'Check workspace' })
  assert.equal(checkCount, 1)
  assert.equal(view.find({ role: 'status' })?.text, 'OK')
  assert.ok(view.find({ label: 'No Edge issues' }))

  // Worker push updates the panel immediately
  await view.post('diagnostics.updated', sampleWithIssues)
  assert.equal(view.find({ role: 'status' })?.text, '1 error')

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
