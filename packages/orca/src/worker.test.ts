import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { setClipboardWriterForTest } from './clipboard.ts'
import { fakeServer, waitDead } from './server.fake.ts'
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

function makeWorkspace(files: string[] = ['resources/views/home.edge']): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-edge-volar-'))

  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), '')
  }

  return root
}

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

  const root = makeWorkspace()

  const fakeSession = createFakeSession(root, {
    'resources/views/home.edge': [fakeDiag],
  })

  main.setSessionFactoryForTest(async (_rootDir, options) => {
    options.signal.addEventListener('abort', () => (fakeSession.stopped = true))

    return fakeSession
  })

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
              path: root,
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

  const root = makeWorkspace()

  const fakeSession = createFakeSession(root, {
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
              path: root,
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

const workspaceResults = (root: string) => ({
  'workspace.readContext': { workspaceId: 'ws-demo', branch: 'main', displayName: 'demo', terminals: [] },
  'workspace.list': {
    workspaces: [{ id: 'ws-demo', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId: 'local' }],
    truncated: false,
  },
  'statusBar.update': { ok: true },
})

test('a workspace without .edge files never starts a session and stays untouched', async () => {
  const root = makeWorkspace(['package.json', 'app/main.ts', 'node_modules/pkg/view.edge'])
  const tree = () => fs.readdirSync(root, { recursive: true }).sort()
  const before = tree()
  let started = 0

  main.setSessionFactoryForTest(async () => {
    started += 1

    return createFakeSession(root, {})
  })

  try {
    const host = mockHost({
      capabilities: [...ALL_CAPABILITIES],
      settings: { blockSaveOnError: true },
      results: workspaceResults(root),
    })

    const worker = await mountWorker(main, {
      host,
      commands: ['edgeLsp.checkWorkspace', 'edgeLsp.restart'],
      events: ['workspace.changed'],
      hooks: [{ event: 'editor.save.before', onError: 'pass' }],
    })

    await worker.emit('workspace.changed', { context: workspaceResults(root)['workspace.readContext'] })

    const none = 'Edge (Volar): no .edge templates found in this workspace.'
    const checked = await worker.command('edgeLsp.checkWorkspace')
    assert.equal(checked, none)

    const restarted = await worker.command('edgeLsp.restart')
    assert.equal(restarted, none)

    await worker.hooks.fire('editor.save.before', {
      workspaceId: 'ws-demo',
      path: 'views/new.edge',
      languageId: 'edge',
      text: '',
    })

    const snap = await worker.request('diagnostics.get')
    assert.equal(snap.status, 'ready')
    assert.equal(snap.filesChecked, 0)
    assert.equal(started, 0)
    assert.deepEqual(tree(), before)

    await worker.deactivate()
  } finally {
    main.setSessionFactoryForTest(null)
  }
})

test('only the boolean true trusts the workspace', async () => {
  const root = makeWorkspace()

  try {
    for (const value of [undefined, 'true', 1, true]) {
      const seen: boolean[] = []

      main.setSessionFactoryForTest(async (rootDir, options) => {
        seen.push(options.trusted)

        return createFakeSession(rootDir, {})
      })

      const host = mockHost({
        capabilities: [...ALL_CAPABILITIES],
        settings: value === undefined ? {} : { trustedWorkspaces: value },
        results: workspaceResults(root),
      })

      const worker = await mountWorker(main, { host, commands: ['edgeLsp.checkWorkspace', 'edgeLsp.restart'] })

      await worker.command('edgeLsp.checkWorkspace')
      assert.deepEqual(seen, [value === true], `trustedWorkspaces = ${String(value)}`)
      await worker.deactivate()
    }
  } finally {
    main.setSessionFactoryForTest(null)
  }
})

test('trust revoked while a save or a session start is pending never leaves a trusted session', async () => {
  const rootA = makeWorkspace()
  const rootB = makeWorkspace()
  const started: { root: string; session: ReturnType<typeof createFakeSession>; trusted: boolean }[] = []
  let trusted = true
  let revokeOn: 'list' | 'start' | null = null

  const revoke = (point: 'list' | 'start') => {
    if (revokeOn === point) {
      trusted = false
      revokeOn = null
    }
  }

  main.setSessionFactoryForTest(async (rootDir, options) => {
    const session = createFakeSession(rootDir, {})
    started.push({ root: rootDir, session, trusted: options.trusted })
    options.signal.addEventListener('abort', () => (session.stopped = true))

    if (rootDir === rootB) {
      revoke('start')
    }

    return session
  })

  try {
    const host = mockHost({
      capabilities: [...ALL_CAPABILITIES],
      results: {
        ...workspaceResults(rootA),
        'settings.get': () => ({ settings: { blockSaveOnError: true, trustedWorkspaces: trusted } }),
        'workspace.list': () => {
          revoke('list')

          return {
            workspaces: [
              { id: 'ws-demo', kind: 'folder', name: 'a', path: rootA, branch: 'main', hostId: 'local' },
              { id: 'ws-b', kind: 'folder', name: 'b', path: rootB, branch: 'main', hostId: 'local' },
            ],
            truncated: false,
          }
        },
      },
    })

    const worker = await mountWorker(main, {
      host,
      events: [],
      hooks: [{ event: 'editor.save.before', onError: 'pass' }],
    })

    const save = () =>
      worker.hooks.fire('editor.save.before', {
        workspaceId: 'ws-b',
        path: 'resources/views/home.edge',
        languageId: 'edge',
        text: '',
      })

    const inB = () => started.filter((item) => item.root === rootB)
    const live = () => inB().flatMap((item) => (item.session.stopped ? [] : [[item.root, item.trusted]]))

    // Revoked while the save waits for workspace.list: the new session is born untrusted
    revokeOn = 'list'
    await save()
    assert.deepEqual(live(), [[rootB, false]])

    // A cached session with the old trust is replaced, not reused
    trusted = true
    await save()
    assert.deepEqual(live(), [[rootB, true]])
    revokeOn = 'list'
    await save()
    assert.deepEqual(live(), [[rootB, false]])

    // Revoked while the session is starting: it is stopped
    await worker.deactivate()
    started.length = 0
    trusted = true

    const again = await mountWorker(main, {
      host,
      events: [],
      hooks: [{ event: 'editor.save.before', onError: 'pass' }],
    })

    revokeOn = 'start'
    await again.hooks.fire('editor.save.before', {
      workspaceId: 'ws-b',
      path: 'resources/views/home.edge',
      languageId: 'edge',
      text: '',
    })
    assert.deepEqual(
      inB().map((item) => [item.trusted, item.session.stopped]),
      [
        [true, true],
        [false, false],
      ],
    )
    await again.deactivate()
  } finally {
    main.setSessionFactoryForTest(null)
  }
})

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {}

  const promise = new Promise<void>((done) => {
    resolve = done
  })

  return { promise, resolve }
}

async function withFakeServer(run: (server: ReturnType<typeof fakeServer>) => Promise<void>): Promise<void> {
  const server = fakeServer()
  const saved = process.env.EDGE_VOLAR_SERVER
  process.env.EDGE_VOLAR_SERVER = server.serverPath

  try {
    await run(server)
  } finally {
    await main.deactivate()
    server.cleanup()

    if (saved === undefined) {
      delete process.env.EDGE_VOLAR_SERVER
    } else {
      process.env.EDGE_VOLAR_SERVER = saved
    }
  }
}

for (const key of ['trustedWorkspaces', 'enable'] as const) {
  test(`turning ${key} off during initialize kills the trusted server at once`, async () => {
    await withFakeServer(async (server) => {
      const settings = { enable: true, trustedWorkspaces: true }
      const listeners: ((change: { key: string }) => void)[] = []

      const host = mockHost({
        capabilities: [...ALL_CAPABILITIES],
        results: { ...workspaceResults(server.root), 'settings.get': () => ({ settings: { ...settings } }) },
      })

      // The mock host cannot change settings from outside a panel, so keep the worker's listener
      const worker = await mountWorker(
        {
          default: (orca) => {
            const onDidChange = (listener: (change: { key: string }) => void) => {
              listeners.push(listener)

              return { dispose: () => {} }
            }

            main.default(Object.assign({}, orca, { settings: Object.assign({}, orca.settings, { onDidChange }) }))
          },
          deactivate: main.deactivate,
        },
        { host, commands: ['edgeLsp.checkWorkspace', 'edgeLsp.restart'] },
      )

      const pending = worker.command('edgeLsp.checkWorkspace')
      const [first] = await server.started(1)

      settings[key] = false
      listeners.forEach((listener) => listener({ key }))
      await waitDead([first])
      await pending

      if (key === 'trustedWorkspaces') {
        await server.started(2)
      } else {
        await new Promise((resolve) => setTimeout(resolve, 300))
      }

      // An untrusted server runs from its own directory, a trusted one from the workspace
      const after = server.entries().slice(1)
      assert.deepEqual(
        after.map((entry) => entry.cwd),
        key === 'trustedWorkspaces' ? [server.serverDir] : [],
      )

      await worker.deactivate()
      await waitDead(server.pids())
    })
  })
}

test('deactivate while settings.get or workspace.list is pending never starts a server', async () => {
  await withFakeServer(async (server) => {
    // The second `settings.get` is the one right before the spawn
    for (const [method, nth] of [
      ['settings.get', 1],
      ['settings.get', 2],
      ['workspace.list', 1],
    ] as const) {
      const gate = deferred()
      const reached = deferred()
      let calls = 0

      const results: Record<string, unknown> = {
        ...workspaceResults(server.root),
        'settings.get': { settings: { trustedWorkspaces: true } },
      }

      const answer = results[method]
      results[method] = async () => {
        calls += 1

        if (calls === nth) {
          reached.resolve()
          await gate.promise
        }

        return answer
      }

      const host = mockHost({ capabilities: [...ALL_CAPABILITIES], results })
      const worker = await mountWorker(main, { host, commands: ['edgeLsp.checkWorkspace', 'edgeLsp.restart'] })
      const pending = worker.command('edgeLsp.checkWorkspace')

      await reached.promise
      // The test worker's own `deactivate` waits for the pending command, so call the plugin's
      await main.deactivate()
      gate.resolve()
      await pending
      await new Promise((resolve) => setTimeout(resolve, 300))
      assert.deepEqual(server.pids(), [], `${method} #${nth}`)
      await worker.deactivate()
    }
  })
})
