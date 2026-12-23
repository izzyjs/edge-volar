import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { setClipboardWriterForTest } from './clipboard.ts'
import * as main from './worker.ts'
import type { EdgeLspSession } from './lsp_client.ts'
import type { EdgeDiagnostic } from './protocol.ts'

const ALL_CAPABILITIES = [
  'workspace:read',
  'workspace:write',
  'settings:own',
  'storage:own',
  'notifications:show',
] as const

function createFakeSession(
  rootDir: string,
  diagnosticsByFile: Record<string, EdgeDiagnostic[]>,
): EdgeLspSession & { savedNotifications: string[]; stopped: boolean } {
  const savedNotifications: string[] = []

  const session = {
    rootDir,
    savedNotifications,
    stopped: false,
    async checkFile(filePath: string) {
      return diagnosticsByFile[filePath] ?? []
    },
    async checkWorkspace() {
      const files = Object.keys(diagnosticsByFile)

      return {
        filesChecked: files.length,
        diagnostics: Object.values(diagnosticsByFile).flat(),
      }
    },
    notifyFileSaved(filePath: string) {
      savedNotifications.push(filePath)
    },
    async stop() {
      session.stopped = true
    },
  }

  return session
}

test('checks workspace templates, updates status bar, and opens files in editor', async () => {
  const fakeDiag: EdgeDiagnostic = {
    id: 'resources/views/home.edge:3:5:0',
    file: 'resources/views/home.edge',
    line: 3,
    column: 5,
    endLine: 3,
    endColumn: 10,
    severity: 'error',
    message: "Property 'titel' does not exist on type 'Post'.",
    code: '2339',
    source: 'ts',
  }

  const fakeSession = createFakeSession('/workspace/demo', {
    'resources/views/home.edge': [fakeDiag],
  })

  main.setSessionFactoryForTest(async () => fakeSession)

  try {
    const host = mockHost({
      capabilities: [...ALL_CAPABILITIES],
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-demo',
          branch: 'main',
          displayName: 'demo',
          terminals: [],
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-demo',
              kind: 'folder',
              name: 'demo',
              path: '/workspace/demo',
              branch: 'main',
              hostId: 'local',
            },
          ],
          truncated: false,
        },
        'statusBar.update': { ok: true },
        'editor.open': { opened: true },
      },
    })

    const worker = await mountWorker(main, {
      host,
      commands: ['edgeLsp.checkWorkspace', 'edgeLsp.restart'],
      events: ['workspace.changed', 'workspace.removed'],
      hooks: [{ event: 'editor.save.before', onError: 'pass' }],
    })

    const snap = await worker.request('diagnostics.get')
    assert.equal(snap.status, 'ready')
    assert.equal(snap.filesChecked, 1)
    assert.equal(snap.errorCount, 1)
    assert.equal(snap.diagnostics[0]?.file, 'resources/views/home.edge')

    const openResult = await worker.request('diagnostics.openFile', {
      file: 'resources/views/home.edge',
    })

    assert.deepEqual(openResult, { opened: true })
    assert.deepEqual(host.callsOf('editor.open')[0], {
      workspaceId: 'ws-demo',
      path: 'resources/views/home.edge',
    })

    const copiedTexts: string[] = []
    setClipboardWriterForTest(async (text) => {
      copiedTexts.push(text)

      return true
    })

    const copyResult = await worker.request('diagnostics.copyMarkdown', {
      diagnostics: [fakeDiag],
    })

    assert.equal(copyResult.copied, true)
    assert.equal(copiedTexts.length, 1)
    assert.ok(copyResult.markdown.includes('`resources/views/home.edge:3:5`'))
    assert.ok(copyResult.markdown.includes("Property 'titel' does not exist on type 'Post'."))

    const cmdSummary = await worker.command('edgeLsp.checkWorkspace')
    assert.equal(cmdSummary, 'Edge (Volar): checked 1 template(s) — 1 error(s), 0 warning(s).')

    const statusCalls = host.callsOf('statusBar.update')
    assert.ok(statusCalls.length > 0)
    assert.deepEqual(statusCalls.at(-1), {
      id: 'edge-status',
      text: 'Edge: 1 error',
      tone: 'danger',
      tooltip: 'Edge (Volar): checked 1 template(s) — 1 error(s), 0 warning(s).',
    })

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
    assert.equal(fakeSession.stopped, true)
  } finally {
    main.setSessionFactoryForTest(null)
    setClipboardWriterForTest(null)
  }
})

test('editor.save.before denies save only when blockSaveOnError is enabled', async () => {
  const errDiag: EdgeDiagnostic = {
    id: 'views/bad.edge:1:4:0',
    file: 'views/bad.edge',
    line: 1,
    column: 4,
    endLine: 1,
    endColumn: 8,
    severity: 'error',
    message: "Cannot find name 'nope'.",
    code: '2304',
    source: 'ts',
  }

  const fakeSession = createFakeSession('/workspace/demo', {
    'views/bad.edge': [errDiag],
  })

  main.setSessionFactoryForTest(async () => fakeSession)

  try {
    const host = mockHost({
      capabilities: [...ALL_CAPABILITIES],
      settings: { enable: true, checkOnSave: true, blockSaveOnError: true },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-demo',
          branch: 'main',
          displayName: 'demo',
          terminals: [],
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-demo',
              kind: 'folder',
              name: 'demo',
              path: '/workspace/demo',
              branch: 'main',
              hostId: 'local',
            },
          ],
          truncated: false,
        },
        'statusBar.update': { ok: true },
      },
    })

    const worker = await mountWorker(main, {
      host,
      hooks: [{ event: 'editor.save.before', onError: 'pass' }],
    })

    const blocked = await worker.hooks.fire('editor.save.before', {
      workspaceId: 'ws-demo',
      path: 'views/bad.edge',
      languageId: 'edge',
      text: '{{ nope }}',
    })

    assert.equal(blocked.kind, 'deny')

    const clean = await worker.hooks.fire('editor.save.before', {
      workspaceId: 'ws-demo',
      path: 'views/good.edge',
      languageId: 'edge',
      text: '<p>ok</p>',
    })

    assert.equal(clean.kind, 'continue')

    await worker.deactivate()
  } finally {
    main.setSessionFactoryForTest(null)
  }
})
