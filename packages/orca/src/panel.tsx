// Sidebar panel for Edge (Volar) template diagnostics, built with Orca native components.
import {
  atom,
  Badge,
  Button,
  Callout,
  CodeView,
  derived,
  EmptyState,
  Heading,
  IconButton,
  Input,
  List,
  ListItem,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Text,
  type PanelContext,
} from 'orca'
import type { DiagnosticSeverity, DiagnosticsSnapshot, EdgeDiagnostic } from './protocol.ts'

type SeverityFilter = 'all' | 'error' | 'warning'

const MAX_VISIBLE_ITEMS = 150

const snapshotAtom = atom<DiagnosticsSnapshot | null>(null)
const busyAtom = atom(false)
const requestErrorAtom = atom<string | null>(null)
const copiedKeyAtom = atom<string | null>(null)
const fallbackMarkdownAtom = atom<string | null>(null)
const queryAtom = atom('edge-filter-query', '', { persist: 'plugin' })
const severityAtom = atom<SeverityFilter>('edge-filter-severity', 'all', { persist: 'plugin' })

let copiedResetTimer: ReturnType<typeof setTimeout> | null = null

const filteredDiagnostics = derived<EdgeDiagnostic[]>(() => {
  const snap = read(snapshotAtom)

  if (!snap) {
    return []
  }

  const query = read(queryAtom).trim().toLowerCase()
  const severity = read(severityAtom)

  return snap.diagnostics.filter((item) => {
    if (severity === 'error' && item.severity !== 'error') {
      return false
    }

    if (severity === 'warning' && item.severity !== 'warning') {
      return false
    }

    if (query.length > 0) {
      const haystack = `${item.file}:${item.line}:${item.column} ${item.message} ${item.code ?? ''}`.toLowerCase()

      if (!haystack.includes(query)) {
        return false
      }
    }

    return true
  })
})

async function runCheck(forceRestart = false): Promise<void> {
  if (read(busyAtom)) {
    return
  }

  set(busyAtom, true)
  set(requestErrorAtom, null)

  try {
    const next = forceRestart
      ? await plugin.request('server.restart')
      : await plugin.request('diagnostics.check', { forceRestart: false })

    set(snapshotAtom, next)
  } catch (err) {
    set(requestErrorAtom, err instanceof Error ? err.message : String(err))
  } finally {
    set(busyAtom, false)
  }
}

async function openFile(file: string): Promise<void> {
  try {
    await plugin.request('diagnostics.openFile', { file })
  } catch (err) {
    set(requestErrorAtom, err instanceof Error ? err.message : String(err))
  }
}

async function copyAsMarkdown(diagnostics: EdgeDiagnostic[], key: string): Promise<void> {
  if (diagnostics.length === 0) {
    return
  }

  set(requestErrorAtom, null)

  try {
    const result = await plugin.request('diagnostics.copyMarkdown', { diagnostics })

    if (result.copied) {
      set(fallbackMarkdownAtom, null)
      set(copiedKeyAtom, key)

      if (copiedResetTimer) {
        clearTimeout(copiedResetTimer)
      }

      copiedResetTimer = setTimeout(() => {
        copiedResetTimer = null

        if (read(copiedKeyAtom) === key) {
          set(copiedKeyAtom, null)
        }
      }, 2_000)
    } else {
      set(copiedKeyAtom, null)
      set(fallbackMarkdownAtom, result.markdown)
    }
  } catch (err) {
    set(requestErrorAtom, err instanceof Error ? err.message : String(err))
  }
}

function statusBadge(
  snap: DiagnosticsSnapshot | null,
  busy: boolean,
): { label: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' } {
  if (busy || snap?.status === 'checking') {
    return { label: 'Checking…', tone: 'accent' }
  }

  if (!snap || snap.status === 'idle' || snap.status === 'no-workspace') {
    return { label: 'Idle', tone: 'neutral' }
  }

  if (snap.status === 'disabled') {
    return { label: 'Off', tone: 'neutral' }
  }

  if (snap.status === 'error') {
    return { label: 'Error', tone: 'danger' }
  }

  if (snap.errorCount > 0) {
    return {
      label: `${snap.errorCount} ${snap.errorCount === 1 ? 'error' : 'errors'}`,
      tone: 'danger',
    }
  }

  if (snap.warningCount > 0) {
    return {
      label: `${snap.warningCount} ${snap.warningCount === 1 ? 'warning' : 'warnings'}`,
      tone: 'warning',
    }
  }

  if (snap.filesChecked > 0) {
    return { label: 'OK', tone: 'success' }
  }

  return { label: '0 files', tone: 'neutral' }
}

function iconForSeverity(severity: DiagnosticSeverity): 'error' | 'warning' | 'info' {
  switch (severity) {
    case 'error':
      return 'error'
    case 'warning':
      return 'warning'
    default:
      return 'info'
  }
}

function toneForSeverity(severity: DiagnosticSeverity): 'danger' | 'warning' | 'neutral' {
  switch (severity) {
    case 'error':
      return 'danger'
    case 'warning':
      return 'warning'
    default:
      return 'neutral'
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('diagnostics.updated', (next) => {
      set(snapshotAtom, next)
    }),
    {
      dispose() {
        if (copiedResetTimer) {
          clearTimeout(copiedResetTimer)
          copiedResetTimer = null
        }
      },
    },
  )

  void plugin
    .request('diagnostics.get')
    .then((initial) => {
      set(snapshotAtom, initial)
    })
    .catch((err) => {
      set(requestErrorAtom, err instanceof Error ? err.message : String(err))
    })
}

function renderBody({
  snap,
  isChecking,
  query,
  severity,
  items,
  copiedKey,
}: {
  snap: DiagnosticsSnapshot | null
  isChecking: boolean
  query: string
  severity: SeverityFilter
  items: EdgeDiagnostic[]
  copiedKey: string | null
}) {
  if (snap === null) {
    return (
      <Row gap="sm" align="center">
        <Spinner label="Loading Edge diagnostics" />
        <Text muted size="sm">
          Loading Edge (Volar)…
        </Text>
      </Row>
    )
  }

  if (snap.status === 'disabled') {
    return (
      <EmptyState
        icon="pause"
        title="Edge (Volar) is disabled"
        description="Turn on Enable Edge Language Server in Settings → Plugins to run template diagnostics."
      />
    )
  }

  if (snap.status === 'no-workspace') {
    return (
      <EmptyState
        icon="folder"
        title="No active workspace"
        description="Open a workspace containing .edge templates to run type-checking."
      />
    )
  }

  if (snap.status === 'error') {
    return (
      <Stack gap="sm">
        <Callout tone="danger" title="Language server error" icon="error">
          <Text size="xs">{snap.errorMessage ?? 'Could not run Edge (Volar).'}</Text>
        </Callout>
        <Button variant="outline" size="sm" icon="refresh" disabled={isChecking} onPress={() => void runCheck(true)}>
          Retry
        </Button>
      </Stack>
    )
  }

  if (isChecking && snap.diagnostics.length === 0) {
    return (
      <Row gap="sm" align="center">
        <Spinner label="Checking .edge templates" />
        <Text muted size="sm">
          Checking .edge templates…
        </Text>
      </Row>
    )
  }

  if (snap.filesChecked === 0) {
    return (
      <EmptyState
        icon="file-text"
        title="No .edge templates found"
        description="Create a .edge file in this workspace or click refresh to scan again."
      >
        <Button variant="outline" size="sm" icon="refresh" disabled={isChecking} onPress={() => void runCheck(false)}>
          Scan workspace
        </Button>
      </EmptyState>
    )
  }

  if (snap.diagnostics.length === 0) {
    return (
      <EmptyState
        icon="check"
        title="No Edge issues"
        description={`Checked ${snap.filesChecked} ${snap.filesChecked === 1 ? 'template' : 'templates'} with no errors or warnings.`}
      />
    )
  }

  const visibleItems = items.slice(0, MAX_VISIBLE_ITEMS)
  const hiddenCount = items.length - visibleItems.length

  return (
    <Stack gap="sm">
      <Row gap="xs" align="center">
        <Input
          label="Filter diagnostics"
          labelHidden
          type="search"
          placeholder="Filter by file or message…"
          value={query}
          onChange={(val) => set(queryAtom, val)}
        />
        <Select
          label="Severity"
          labelHidden
          value={severity}
          options={[
            { value: 'all', label: `All (${snap.diagnostics.length})` },
            { value: 'error', label: `Errors (${snap.errorCount})` },
            { value: 'warning', label: `Warnings (${snap.warningCount})` },
          ]}
          onChange={(val) => set(severityAtom, val as SeverityFilter)}
        />
      </Row>

      {visibleItems.length === 0 ? (
        <EmptyState
          icon="search"
          title="No matching diagnostics"
          description="Try clearing the filter or switching severity."
        />
      ) : (
        <List label="Edge diagnostics">
          {visibleItems.map((item) => (
            <ListItem
              key={item.id}
              icon={iconForSeverity(item.severity)}
              title={`${item.file}:${item.line}:${item.column}`}
              description={item.message}
            >
              <Row gap="xs" align="center" justify="between" wrap>
                <Row gap="xs" align="center">
                  <Badge tone={toneForSeverity(item.severity)}>{item.severity}</Badge>
                  {item.code ? <Badge tone="neutral">{item.code}</Badge> : null}
                </Row>
                <Row gap="xs" align="center">
                  <Button
                    key={`open-${item.id}`}
                    variant="ghost"
                    size="xs"
                    icon="file"
                    tooltip={`Open ${item.file} in editor`}
                    onPress={() => void openFile(item.file)}
                  >
                    Open
                  </Button>
                  <Button
                    key={`copy-${item.id}`}
                    variant="ghost"
                    size="xs"
                    icon={copiedKey === item.id ? 'check' : 'copy'}
                    tone={copiedKey === item.id ? 'success' : 'neutral'}
                    tooltip="Copy error and code snippet as Markdown for an agent"
                    onPress={() => void copyAsMarkdown([item], item.id)}
                  >
                    {copiedKey === item.id ? 'Copied' : 'Copy MD'}
                  </Button>
                </Row>
              </Row>
            </ListItem>
          ))}
        </List>
      )}

      {hiddenCount > 0 ? (
        <Text muted size="xs">
          Showing {visibleItems.length} of {items.length} diagnostics. Narrow the filter to see the rest.
        </Text>
      ) : null}
    </Stack>
  )
}

export default function Panel() {
  const snap = read(snapshotAtom)
  const busy = read(busyAtom)
  const requestError = read(requestErrorAtom)
  const copiedKey = read(copiedKeyAtom)
  const fallbackMarkdown = read(fallbackMarkdownAtom)
  const query = read(queryAtom)
  const severity = read(severityAtom)
  const items = read(filteredDiagnostics)
  const badge = statusBadge(snap, busy)
  const isChecking = busy || snap?.status === 'checking'

  return (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Row gap="xs" align="center">
          <Heading level={2}>Edge (Volar)</Heading>
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </Row>
        <Row gap="xs" align="center">
          {items.length > 0 ? (
            <IconButton
              icon={copiedKey === 'all' ? 'check' : 'copy'}
              tone={copiedKey === 'all' ? 'success' : 'neutral'}
              label="Copy all as Markdown"
              tooltip="Copy all visible diagnostics as Markdown for an agent"
              variant="ghost"
              size="sm"
              onPress={() => void copyAsMarkdown(items, 'all')}
            />
          ) : null}
          <IconButton
            icon="refresh"
            label="Check workspace"
            tooltip="Re-check all .edge templates in workspace"
            variant="ghost"
            size="sm"
            disabled={isChecking}
            onPress={() => void runCheck(false)}
          />
          <IconButton
            icon="zap"
            label="Restart server"
            tooltip="Restart Edge (Volar) language server"
            variant="ghost"
            size="sm"
            disabled={isChecking}
            onPress={() => void runCheck(true)}
          />
        </Row>
      </Row>

      {requestError ? (
        <Callout tone="danger" title="Request failed" icon="error">
          <Text size="xs">{requestError}</Text>
        </Callout>
      ) : null}

      {fallbackMarkdown ? (
        <Stack gap="xs">
          <Row justify="between" align="center">
            <Text size="xs" weight="semibold">
              Markdown report (clipboard unavailable)
            </Text>
            <Button variant="ghost" size="xs" onPress={() => set(fallbackMarkdownAtom, null)}>
              Close
            </Button>
          </Row>
          <CodeView code={fallbackMarkdown} language="markdown" maxHeight="sm" wrap />
        </Stack>
      ) : null}

      {renderBody({ snap, isChecking, query, severity, items, copiedKey })}

      {snap && (snap.workspaceName || snap.checkedAt) ? (
        <Stack gap="xs">
          <Separator />
          <Row justify="between" align="center">
            <Text muted size="xs" truncate>
              {snap.workspaceName
                ? `${snap.workspaceName} · ${snap.filesChecked} ${snap.filesChecked === 1 ? 'template' : 'templates'}`
                : `${snap.filesChecked} ${snap.filesChecked === 1 ? 'template' : 'templates'}`}
            </Text>
            {snap.checkedAt ? <RelativeTime at={snap.checkedAt} muted /> : null}
          </Row>
        </Stack>
      ) : null}
    </Stack>
  )
}
