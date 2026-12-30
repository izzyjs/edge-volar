// Out-of-process Orca worker: manages Edge (Volar) LSP sessions per workspace, updates the status
// bar, checks `.edge` files on save, and serves live diagnostics to the sidebar panel.
import fs from 'node:fs'
import path from 'node:path'
import { copyToClipboard } from './clipboard.ts'
import { findEdgeFiles, startEdgeLspSession, type EdgeLspSession, type StartSessionOptions } from './lsp_client.ts'
import { formatDiagnosticsMarkdown } from './markdown.ts'
import type { DiagnosticsSnapshot, EdgeDiagnostic } from './protocol.ts'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'

const SNAPSHOT_KEY = 'lastSnapshot'
const STATUS_BAR_ID = 'edge-status'
const HOOK_CHECK_TIMEOUT_MS = 1_500

type SessionFactory = (rootDir: string, options: StartSessionOptions) => Promise<EdgeLspSession>

interface PluginSettings {
  enable: boolean
  checkOnSave: boolean
  blockSaveOnError: boolean
  trustedWorkspaces: boolean
}

interface ResolvedWorkspace {
  id: string
  name: string
  path: string
  hostId: string | null
}

let activeDeactivate: (() => Promise<void>) | null = null
let sessionFactoryOverride: SessionFactory | null = null

/** Test helper: lets unit tests substitute an in-memory LSP session without spawning Node. */
export function setSessionFactoryForTest(factory: SessionFactory | null): void {
  sessionFactoryOverride = factory
}

function emptySnapshot(
  status: DiagnosticsSnapshot['status'],
  overrides: Partial<DiagnosticsSnapshot> = {},
): DiagnosticsSnapshot {
  return {
    status,
    workspaceId: null,
    workspaceName: null,
    workspacePath: null,
    filesChecked: 0,
    errorCount: 0,
    warningCount: 0,
    diagnostics: [],
    checkedAt: null,
    errorMessage: null,
    ...overrides,
  }
}

function countSeverities(diagnostics: EdgeDiagnostic[]): {
  errorCount: number
  warningCount: number
} {
  let errorCount = 0
  let warningCount = 0

  for (const item of diagnostics) {
    if (item.severity === 'error') {
      errorCount += 1
    } else if (item.severity === 'warning') {
      warningCount += 1
    }
  }

  return { errorCount, warningCount }
}

function serializeSnapshot(snapshot: DiagnosticsSnapshot): JsonValue {
  return {
    status: snapshot.status,
    workspaceId: snapshot.workspaceId,
    workspaceName: snapshot.workspaceName,
    workspacePath: snapshot.workspacePath,
    filesChecked: snapshot.filesChecked,
    errorCount: snapshot.errorCount,
    warningCount: snapshot.warningCount,
    checkedAt: snapshot.checkedAt,
    errorMessage: snapshot.errorMessage,
    diagnostics: snapshot.diagnostics.map((item) => ({
      id: item.id,
      file: item.file,
      line: item.line,
      column: item.column,
      endLine: item.endLine,
      endColumn: item.endColumn,
      severity: item.severity,
      message: item.message,
      code: item.code,
      source: item.source,
    })),
  }
}

function isSnapshot(value: unknown): value is DiagnosticsSnapshot {
  if (!value || typeof value !== 'object') {
    return false
  }

  const candidate = value as Record<string, unknown>

  return (
    typeof candidate.status === 'string' &&
    typeof candidate.filesChecked === 'number' &&
    Array.isArray(candidate.diagnostics)
  )
}

function formatSummary(snapshot: DiagnosticsSnapshot): string {
  if (snapshot.status === 'disabled') {
    return 'Edge (Volar) is disabled in plugin settings.'
  }

  if (snapshot.status === 'no-workspace') {
    return 'Edge (Volar): no active workspace.'
  }

  if (snapshot.status === 'error') {
    return `Edge (Volar) error: ${snapshot.errorMessage ?? 'unknown error'}`
  }

  if (snapshot.filesChecked === 0) {
    return 'Edge (Volar): no .edge templates found in this workspace.'
  }

  if (snapshot.errorCount === 0 && snapshot.warningCount === 0) {
    return `Edge (Volar): checked ${snapshot.filesChecked} template(s) — no issues.`
  }

  return `Edge (Volar): checked ${snapshot.filesChecked} template(s) — ${snapshot.errorCount} error(s), ${snapshot.warningCount} warning(s).`
}

async function readSettings(orca: OrcaWorkerApi): Promise<PluginSettings> {
  const raw = await orca.settings.get()

  return {
    enable: raw.enable !== false,
    checkOnSave: raw.checkOnSave !== false,
    blockSaveOnError: raw.blockSaveOnError === true,
    trustedWorkspaces: raw.trustedWorkspaces === true,
  }
}

async function resolveFocusedWorkspace(orca: OrcaWorkerApi): Promise<ResolvedWorkspace | null> {
  const ctx = await orca.host.call('workspace.readContext')

  if (!ctx?.workspaceId) {
    return null
  }

  if (!orca.host.has('workspace.list')) {
    return null
  }

  const listed = await orca.host.call('workspace.list')
  const match = listed.workspaces.find((ws) => ws.id === ctx.workspaceId)

  if (!match) {
    return null
  }

  return {
    id: match.id,
    name: ctx.displayName || match.name,
    path: match.path,
    hostId: match.hostId,
  }
}

async function resolveWorkspaceById(
  orca: OrcaWorkerApi,
  workspaceId: string | null,
): Promise<ResolvedWorkspace | null> {
  if (!workspaceId || !orca.host.has('workspace.list')) {
    return null
  }

  const listed = await orca.host.call('workspace.list')
  const match = listed.workspaces.find((ws) => ws.id === workspaceId)

  if (!match) {
    return null
  }

  return {
    id: match.id,
    name: match.name,
    path: match.path,
    hostId: match.hostId,
  }
}

function isRemoteHost(hostId: string | null): boolean {
  return typeof hostId === 'string' && hostId !== 'local' && hostId.length > 0
}

function toPosixRelative(rootDir: string, filePath: string): string {
  const rel = path.isAbsolute(filePath) ? path.relative(rootDir, filePath) : filePath

  return rel.split(path.sep).join('/')
}

async function updateStatusBar(orca: OrcaWorkerApi, snapshot: DiagnosticsSnapshot): Promise<void> {
  if (!orca.host.has('statusBar.update')) {
    return
  }

  let text = 'Edge'
  let tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' = 'neutral'
  let tooltip = 'Edge (Volar) template diagnostics — click to re-check workspace'

  switch (snapshot.status) {
    case 'disabled':
      text = 'Edge: off'
      tooltip = 'Edge (Volar) is disabled in Settings'
      break
    case 'checking':
      text = 'Edge: checking…'
      tone = 'accent'
      tooltip = 'Running Edge (Volar) template diagnostics…'
      break
    case 'error':
      text = 'Edge: error'
      tone = 'danger'
      tooltip = snapshot.errorMessage ?? 'Edge (Volar) encountered an error'
      break
    case 'ready':
      if (snapshot.errorCount > 0) {
        text = `Edge: ${snapshot.errorCount} ${snapshot.errorCount === 1 ? 'error' : 'errors'}`
        tone = 'danger'
        tooltip = formatSummary(snapshot)
      } else if (snapshot.warningCount > 0) {
        text = `Edge: ${snapshot.warningCount} ${snapshot.warningCount === 1 ? 'warning' : 'warnings'}`
        tone = 'warning'
        tooltip = formatSummary(snapshot)
      } else if (snapshot.filesChecked > 0) {
        text = 'Edge: OK'
        tone = 'success'
        tooltip = formatSummary(snapshot)
      }

      break
    case 'idle':
    case 'no-workspace':
      break
  }

  try {
    await orca.host.call('statusBar.update', {
      id: STATUS_BAR_ID,
      text,
      tone,
      tooltip,
    })
  } catch {
    // statusBar.update is desktop-only; ignore when unavailable
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  const sessions = new Map<
    string,
    { trusted: boolean; controller: AbortController; session: Promise<EdgeLspSession> }
  >()

  let generation = 0
  let disposed = false
  let currentSnapshot: DiagnosticsSnapshot | null = null
  let checkSequence = 0

  const getFactory = (): SessionFactory => sessionFactoryOverride ?? startEdgeLspSession

  // Synchronous, and aborting kills the server: a pending start must not keep a revoked one alive
  const stopSession = (rootDir: string): void => {
    sessions.get(rootDir)?.controller.abort()
    sessions.delete(rootDir)
  }

  const stopAllSessions = (): void => {
    generation += 1

    for (const root of [...sessions.keys()]) {
      stopSession(root)
    }
  }

  // Trust is read here, never passed in: it can be revoked while a caller is awaiting
  const getOrCreateSession = async (rootDir: string): Promise<EdgeLspSession> => {
    for (;;) {
      const seen = generation
      const { enable, trustedWorkspaces: trusted } = await readSettings(orca)

      // No `await` from here to the spawn, or a stop could slip in between
      if (disposed) {
        throw new Error('Edge (Volar) was deactivated.')
      }

      if (seen !== generation) {
        continue
      }

      if (!enable) {
        throw new Error('Edge (Volar) is disabled in plugin settings.')
      }

      let entry = sessions.get(rootDir)

      if (entry && entry.trusted !== trusted) {
        stopSession(rootDir)
        continue
      }

      if (!entry) {
        const controller = new AbortController()
        const options = { trusted, signal: controller.signal, log: (msg: string) => orca.log(msg) }

        const session = getFactory()(rootDir, options).catch((err) => {
          if (sessions.get(rootDir)?.controller === controller) {
            sessions.delete(rootDir)
          }

          throw err
        })

        entry = { trusted, controller, session }
        sessions.set(rootDir, entry)
      }

      const session = await entry.session

      // Re-checked after startup: a session whose trust no longer matches must not survive
      const current = await readSettings(orca)
      entry.controller.signal.throwIfAborted()

      if (current.trustedWorkspaces === entry.trusted) {
        return session
      }

      if (sessions.get(rootDir) === entry) {
        stopSession(rootDir)
      }
    }
  }

  const publish = async (snapshot: DiagnosticsSnapshot, persist = true): Promise<void> => {
    currentSnapshot = snapshot
    orca.panels.post('diagnostics.updated', snapshot)
    await updateStatusBar(orca, snapshot)

    if (persist) {
      try {
        await orca.storage.set(SNAPSHOT_KEY, serializeSnapshot(snapshot))
      } catch {
        // storage failure should not break diagnostics delivery
      }
    }
  }

  // Without a .edge file the server never starts, so nothing is written into the workspace
  const hasTemplates = (rootDir: string): boolean => findEdgeFiles(rootDir, 1).length > 0

  const publishNoTemplates = async (workspace: ResolvedWorkspace): Promise<DiagnosticsSnapshot> => {
    stopSession(workspace.path)

    const ready = emptySnapshot('ready', {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspacePath: workspace.path,
      checkedAt: Date.now(),
    })

    await publish(ready)

    return ready
  }

  const runWorkspaceCheck = async (options: { forceRestart?: boolean } = {}): Promise<DiagnosticsSnapshot> => {
    const seq = ++checkSequence
    const settings = await readSettings(orca)

    if (!settings.enable) {
      stopAllSessions()
      const disabled = emptySnapshot('disabled')
      await publish(disabled)

      return disabled
    }

    const workspace = await resolveFocusedWorkspace(orca)

    if (!workspace) {
      const noWorkspace = emptySnapshot('no-workspace')
      await publish(noWorkspace)

      return noWorkspace
    }

    if (isRemoteHost(workspace.hostId)) {
      const remoteErr = emptySnapshot('error', {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        workspacePath: workspace.path,
        errorMessage: `Edge (Volar) only inspects local workspaces (current host: ${workspace.hostId}).`,
      })

      await publish(remoteErr)

      return remoteErr
    }

    if (!fs.existsSync(workspace.path)) {
      const missingErr = emptySnapshot('error', {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        workspacePath: workspace.path,
        errorMessage: `Workspace directory does not exist on disk: ${workspace.path}`,
      })

      await publish(missingErr)

      return missingErr
    }

    if (!hasTemplates(workspace.path)) {
      return publishNoTemplates(workspace)
    }

    const checking: DiagnosticsSnapshot = {
      ...(currentSnapshot && currentSnapshot.workspaceId === workspace.id
        ? currentSnapshot
        : emptySnapshot('checking')),
      status: 'checking',
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspacePath: workspace.path,
      errorMessage: null,
    }

    await publish(checking, false)

    try {
      if (options.forceRestart) {
        stopSession(workspace.path)
      }

      const session = await getOrCreateSession(workspace.path)
      const result = await session.checkWorkspace()

      if (seq !== checkSequence) {
        return currentSnapshot ?? checking
      }

      const { errorCount, warningCount } = countSeverities(result.diagnostics)

      const ready: DiagnosticsSnapshot = {
        status: 'ready',
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        workspacePath: workspace.path,
        filesChecked: result.filesChecked,
        errorCount,
        warningCount,
        diagnostics: result.diagnostics,
        checkedAt: Date.now(),
        errorMessage: null,
      }

      await publish(ready)

      return ready
    } catch (error) {
      // A newer check superseded this one (and may have stopped its session)
      if (seq !== checkSequence) {
        return currentSnapshot ?? checking
      }

      stopSession(workspace.path)
      const message = error instanceof Error ? error.message : String(error)
      orca.log(`Edge (Volar) check failed: ${message}`)

      const errored = emptySnapshot('error', {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        workspacePath: workspace.path,
        errorMessage: message,
      })

      await publish(errored)

      return errored
    }
  }

  const checkSingleFile = async (
    workspace: ResolvedWorkspace,
    filePath: string,
    text: string,
  ): Promise<EdgeDiagnostic[]> => {
    if (!hasTemplates(workspace.path)) {
      await publishNoTemplates(workspace)

      return []
    }

    const session = await getOrCreateSession(workspace.path)
    const relPath = toPosixRelative(workspace.path, filePath)
    const fileDiagnostics = await session.checkFile(filePath, text)

    const base =
      currentSnapshot && currentSnapshot.workspaceId === workspace.id
        ? currentSnapshot
        : emptySnapshot('ready', {
            workspaceId: workspace.id,
            workspaceName: workspace.name,
            workspacePath: workspace.path,
            filesChecked: 1,
          })

    const others = base.diagnostics.filter((item) => item.file !== relPath)

    const merged = [...others, ...fileDiagnostics].sort(
      (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column,
    )

    const { errorCount, warningCount } = countSeverities(merged)
    const hadFileBefore = base.diagnostics.some((item) => item.file === relPath)

    const updated: DiagnosticsSnapshot = {
      status: 'ready',
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspacePath: workspace.path,
      filesChecked: Math.max(base.filesChecked, hadFileBefore ? base.filesChecked : base.filesChecked + 1),
      errorCount,
      warningCount,
      diagnostics: merged,
      checkedAt: Date.now(),
      errorMessage: null,
    }

    await publish(updated)

    return fileDiagnostics
  }

  // Panel requests
  orca.panels.handle('diagnostics.get', async () => {
    const settings = await readSettings(orca)

    if (!settings.enable) {
      const disabled = emptySnapshot('disabled')
      await publish(disabled, false)

      return disabled
    }

    if (currentSnapshot) {
      return currentSnapshot
    }

    const stored = await orca.storage.get(SNAPSHOT_KEY)

    if (isSnapshot(stored)) {
      currentSnapshot = stored
      await updateStatusBar(orca, stored)

      return stored
    }

    const workspace = await resolveFocusedWorkspace(orca)

    if (!workspace) {
      const noWorkspace = emptySnapshot('no-workspace')
      currentSnapshot = noWorkspace

      return noWorkspace
    }

    return runWorkspaceCheck()
  })

  orca.panels.handle('diagnostics.check', async (input) => {
    return runWorkspaceCheck({ forceRestart: input?.forceRestart === true })
  })

  orca.panels.handle('diagnostics.openFile', async ({ file }) => {
    const workspaceId = currentSnapshot?.workspaceId ?? (await resolveFocusedWorkspace(orca))?.id

    if (!workspaceId || !orca.host.has('editor.open')) {
      return { opened: false }
    }

    await orca.host.call('editor.open', { workspaceId, path: file })

    return { opened: true }
  })

  orca.panels.handle('diagnostics.copyMarkdown', async ({ diagnostics }) => {
    const rootDir = currentSnapshot?.workspacePath ?? (await resolveFocusedWorkspace(orca))?.path ?? null
    const workspaceName = currentSnapshot?.workspaceName ?? null
    const markdown = formatDiagnosticsMarkdown(diagnostics, { rootDir, workspaceName })
    const copied = await copyToClipboard(markdown)

    return { copied, markdown }
  })

  orca.panels.handle('server.restart', async () => {
    stopAllSessions()

    return runWorkspaceCheck({ forceRestart: true })
  })

  // Commands
  orca.commands.register('edgeLsp.checkWorkspace', async () => {
    const snapshot = await runWorkspaceCheck()

    return formatSummary(snapshot)
  })

  orca.commands.register('edgeLsp.restart', async () => {
    stopAllSessions()
    const snapshot = await runWorkspaceCheck({ forceRestart: true })
    const summary = formatSummary(snapshot)

    if (orca.host.has('notifications.show')) {
      try {
        await orca.host.call('notifications.show', {
          title: 'Edge (Volar) restarted',
          body: summary,
        })
      } catch {
        // ignore notification errors
      }
    }

    return summary
  })

  // Events
  orca.events.on('workspace.changed', async () => {
    const settings = await readSettings(orca)

    if (!settings.enable) {
      return
    }

    const workspace = await resolveFocusedWorkspace(orca)

    if (!workspace) {
      if (currentSnapshot?.workspaceId) {
        await publish(emptySnapshot('no-workspace'), false)
      }

      return
    }

    if (currentSnapshot?.workspaceId !== workspace.id) {
      await runWorkspaceCheck()
    }
  })

  orca.events.on('workspace.removed', async (event) => {
    stopSession(event.path)

    if (currentSnapshot?.workspacePath === event.path) {
      await publish(emptySnapshot('no-workspace'), false)
    }
  })

  // Settings listener
  orca.settings.onDidChange((change) => {
    if (change.key === 'enable' || change.key === 'trustedWorkspaces') {
      stopAllSessions()
      void runWorkspaceCheck({ forceRestart: true }).catch((err) => {
        orca.log(`Edge (Volar) check failed: ${String(err)}`)
      })
    }
  })

  // Editor save hook
  orca.hooks.on('editor.save.before', async (event, next) => {
    const settings = await readSettings(orca)

    if (!settings.enable || !settings.checkOnSave) {
      return next()
    }

    const workspace = (await resolveWorkspaceById(orca, event.workspaceId)) ?? (await resolveFocusedWorkspace(orca))

    if (!workspace || isRemoteHost(workspace.hostId)) {
      return next()
    }

    const isEdgeFile = event.path.endsWith('.edge') || event.languageId === 'edge'

    if (!isEdgeFile) {
      // Keep Volar in sync when TypeScript models, controllers, or configs are saved
      const existing = sessions.get(workspace.path)

      if (existing && /\.(ts|mts|js|mjs|json)$/.test(event.path)) {
        void existing.session.then(
          (session) => session.notifyFileSaved(event.path),
          () => {}, // the start failed or was aborted, and is reported by whoever asked for it
        )
      }

      return next()
    }

    if (!settings.blockSaveOnError) {
      // Non-blocking: let the save finish immediately and refresh diagnostics right after
      void checkSingleFile(workspace, event.path, event.text).catch((err) => {
        orca.log(`Edge (Volar) save check failed: ${String(err)}`)
      })

      return next()
    }

    // Blocking mode: run within a safe budget below Orca's 2s hook timeout
    try {
      const diagnostics = await Promise.race([
        checkSingleFile(workspace, event.path, event.text),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), HOOK_CHECK_TIMEOUT_MS)),
      ])

      if (!diagnostics) {
        return next()
      }

      const errors = diagnostics.filter((item) => item.severity === 'error')

      if (errors.length > 0) {
        const first = errors[0]

        return {
          deny: `Edge (Volar): ${errors.length} error(s) — ${first.file}:${first.line}:${first.column}: ${first.message}`,
        }
      }
    } catch (err) {
      orca.log(`Edge (Volar) save check failed: ${String(err)}`)
    }

    return next()
  })

  activeDeactivate = async () => {
    disposed = true
    checkSequence += 1
    stopAllSessions()
  }
}

export async function deactivate(): Promise<void> {
  const fn = activeDeactivate
  activeDeactivate = null

  if (fn) {
    await fn()
  }
}
