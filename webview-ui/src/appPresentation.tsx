import { useMemo, useRef } from 'react'
import { ChartNoAxesCombined } from 'lucide-react'
import type {
  AgentSummary,
  HostKind,
  InlineDiffFileSummary,
  RunStreamEvent,
  WorkspaceResourceSummary
} from '../../src/shared/protocol'
import { getAgentLabel, getVisibleAgentOptions } from './agentOptions'
import type { EditedFileSummary } from './editedFiles'
import { useI18n } from './i18n'
export type ThemeMode = 'light' | 'dark'
export type PastedImageState = { fileName: string; bytesBase64: string; previewUrl: string; mimeType: string }
export type QueuedDraftRecovery = {
  message: string
  pastedImage: PastedImageState | null
  pastedImageFilePath: string | null
  workspaceAttachments: WorkspaceResourceSummary[]
}

export const THEME_STORAGE_KEY = 'opencode-ui.theme'

export function readInitialTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    return stored === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function ContextUsageIndicator({
  usedTokens,
  contextWindow,
  open,
  onClick
}: {
  usedTokens: number | null
  contextWindow: number | null
  open: boolean
  onClick: () => void
}) {
  const { t } = useI18n()
  const percent = usedTokens !== null && contextWindow !== null && contextWindow > 0
    ? Math.max(0, Math.min(100, (usedTokens / contextWindow) * 100))
    : null
  const roundedPercent = percent === null ? null : Math.round(percent)
  const remainingPercent = roundedPercent === null ? null : Math.max(0, 100 - roundedPercent)
  const status = roundedPercent === null
    ? t('Unknown')
    : roundedPercent >= 50
    ? t('{percent}% full', { percent: roundedPercent })
    : t('{percent}% used ({remaining}% left)', { percent: roundedPercent, remaining: remainingPercent ?? 0 })
  const label = t('Context and usage')

  return (
    <button
      className="context-usage"
      type="button"
      aria-label={label}
      title={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls="context-usage-dialog"
      onClick={onClick}
    >
      {percent === null ? <ChartNoAxesCombined size={12} aria-hidden="true" /> : (
        <svg className="context-usage__donut" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <circle className="context-usage__track" cx="6" cy="6" r="5" pathLength="100" />
          <circle
            className="context-usage__value"
            cx="6"
            cy="6"
            r="5"
            pathLength="100"
            strokeDasharray="100"
            strokeDashoffset={100 - percent}
          />
        </svg>
      )}
      <span className="context-usage__tooltip" role="tooltip">
        <span>{t('Context window')}:</span>
        <strong>{status}</strong>
        <span>{usedTokens !== null && contextWindow !== null ? t('{used} / {total} tokens used', {
          used: formatTokenCount(usedTokens),
          total: formatTokenCount(contextWindow)
        }) : t('Unknown')}</span>
      </span>
    </button>
  )
}

export function formatTokenCount(value: number): string {
  if (value < 1000) {
    return String(Math.round(value))
  }
  const thousands = value / 1000
  return `${Number.isInteger(thousands) ? thousands.toFixed(0) : thousands.toFixed(1)}k`
}

export type UiRunEvent = RunStreamEvent

export type DisplayEditedFile = EditedFileSummary & {
  fileId?: string
  revision?: number
  hunks?: number
  status?: InlineDiffFileSummary['status']
  reason?: string
}

export type DebugEntry = {
  at: string
  kind: 'tx' | 'rx'
  type: string
  requestId?: string
  ok?: boolean
  detail?: string
}

export type SelfcheckState = {
  state: 'idle' | 'pending' | 'ok' | 'error' | 'timeout'
  detail?: string
  lastRequestId?: string
}

export type SelfcheckSnapshot = {
  opencode: SelfcheckState
  health: SelfcheckState
  sessions: SelfcheckState
  models: SelfcheckState
  agents: SelfcheckState
}

export type DiagnosticsState = 'idle' | 'pending' | 'ok' | 'error'

export type PendingRunCompletion = {
  type: 'done' | 'stopped' | 'error'
  sessionId: string | null
  completedAt?: number
}

export type SessionListRequestMeta = {
  background: boolean
}

export type ExportRequestMeta = {
  sessionId: string
  background: boolean
}

export type ActiveSubtask = {
  sessionId: string
  title: string
}

export type SearchTarget = {
  sessionId: string
  query: string
  messageIndex: number
  messageId?: string
  messageOccurrence: number
}

export function formatHostLabel(hostKind: HostKind, remoteName?: string): string {
  if (hostKind === 'local-windows') {
    return 'Windows'
  }

  if (hostKind === 'local-linux') {
    return 'Linux'
  }

  if (hostKind === 'local-macos') {
    return 'macOS'
  }

  if (hostKind === 'wsl') {
    return 'WSL'
  }

  if (hostKind === 'remote-ssh-linux') {
    return 'Remote-SSH Linux'
  }

  if (hostKind === 'remote-linux') {
    return remoteName ? `Remote Linux (${remoteName})` : 'Remote Linux'
  }

  if (hostKind === 'remote-ssh-macos') {
    return 'Remote-SSH macOS'
  }

  if (hostKind === 'remote-macos') {
    return remoteName ? `Remote macOS (${remoteName})` : 'Remote macOS'
  }

  return remoteName ?? 'Unsupported'
}

export function hasBlockingExportRequests(requests: Map<string, ExportRequestMeta>): boolean {
  for (const request of requests.values()) {
    if (!request.background) {
      return true
    }
  }
  return false
}

export function hasBlockingSessionListRequests(requests: Map<string, SessionListRequestMeta>): boolean {
  for (const request of requests.values()) {
    if (!request.background) {
      return true
    }
  }
  return false
}

export function getDiagnosticsState(selfcheck: SelfcheckSnapshot): DiagnosticsState {
  const states = Object.values(selfcheck).map((entry) => entry.state)
  if (states.includes('error')) {
    return 'error'
  }
  if (states.includes('pending') || states.includes('timeout')) {
    return 'pending'
  }
  if (states.every((state) => state === 'ok')) {
    return 'ok'
  }
  return 'idle'
}

export function getDiagnosticsLabel(state: DiagnosticsState): string {
  if (state === 'error') {
    return 'Diagnostics: attention needed'
  }
  if (state === 'pending') {
    return 'Diagnostics: checking'
  }
  if (state === 'ok') {
    return 'Diagnostics: all checks passed'
  }
  return 'Diagnostics'
}

export function getRunActivity(status: string): { kind: 'running' | 'completed' | 'stopped' | 'failed'; label: string } | null {
  if (status === 'Running…') {
    return { kind: 'running', label: 'Running' }
  }

  if (status === 'Completed') {
    return { kind: 'completed', label: 'Completed' }
  }

  if (status === 'Stopped') {
    return { kind: 'stopped', label: 'Stopped' }
  }

  if (status === 'Failed') {
    return { kind: 'failed', label: 'Failed' }
  }

  return null
}

export function RunActivityIndicator({ status }: { status: string | null }) {
  const { t } = useI18n()
  const activity = status ? getRunActivity(status) : null
  return (
    <span className={`run-activity-slot${activity ? '' : ' is-empty'}`} aria-hidden={activity ? undefined : 'true'}>
      {activity ? (
        <output className={`run-indicator run-indicator--${activity.kind}`} aria-label={t(activity.label)}>
          <span className="run-indicator__icon" aria-hidden="true" />
        </output>
      ) : null}
    </span>
  )
}

export function RunStatusDetails({
  status,
  files,
  reviewActiveRun,
  resolvingFileIds,
  onOpenFile,
  onResolveFile,
  onDismissFile
}: {
  status: string | null
  files: DisplayEditedFile[]
  reviewActiveRun: boolean
  resolvingFileIds: Set<string>
  onOpenFile: (file: DisplayEditedFile) => void
  onResolveFile: (file: DisplayEditedFile, decision: 'accept' | 'reject') => void
  onDismissFile: (fileId: string) => void
}) {
  const message = status && !getRunActivity(status) ? status : null
  if (!message && files.length === 0) {
    return null
  }

  return (
    <div className="run-status-row">
      {message ? <p className="status-line status-line--message">{message}</p> : null}
      <EditedFilesSummary
        files={files}
        reviewActiveRun={reviewActiveRun}
        resolvingFileIds={resolvingFileIds}
        onOpenFile={onOpenFile}
        onResolveFile={onResolveFile}
        onDismissFile={onDismissFile}
      />
    </div>
  )
}

export function EditedFilesSummary({
  files,
  reviewActiveRun,
  resolvingFileIds,
  onOpenFile,
  onResolveFile,
  onDismissFile
}: {
  files: DisplayEditedFile[]
  reviewActiveRun: boolean
  resolvingFileIds: Set<string>
  onOpenFile: (file: DisplayEditedFile) => void
  onResolveFile: (file: DisplayEditedFile, decision: 'accept' | 'reject') => void
  onDismissFile: (fileId: string) => void
}) {
  const { t } = useI18n()
  if (files.length === 0) {
    return null
  }

  const additions = files.reduce((sum, file) => sum + file.additions, 0)
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0)
  const label = files.length === 1 ? files[0]?.displayPath : `${String(files.length)} ${t('files')}`

  return (
    <details className="edit-summary">
      <summary className="edit-summary__summary">
        <span className="edit-summary__label">{label}</span>
        <span className="edit-summary__stats">
          <span className="edit-summary__add">+{additions}</span>
          <span className="edit-summary__del">-{deletions}</span>
        </span>
      </summary>
      <div className="edit-summary__list">
        {files.map((file) => {
          const fileId = file.fileId
          const canDismiss = Boolean(fileId && file.status && file.status !== 'pending')
          const canResolve = Boolean(fileId && file.status === 'pending' && typeof file.revision === 'number')
          const resolving = Boolean(fileId && resolvingFileIds.has(fileId))
          const resolveDisabled = reviewActiveRun || resolving
          const resolveTitle = reviewActiveRun ? t('Available when the run finishes') : undefined
          return (
            <div key={fileId ?? file.path} className={`edit-summary__item${file.status ? ` edit-summary__item--${file.status}` : ''}`}>
              <div className="edit-summary__content" title={file.reason}>
                <span className="edit-summary__file">
                  <span className="edit-summary__path">{file.displayPath}</span>
                  {file.reason ? <span className="edit-summary__reason">{file.reason}</span> : null}
                </span>
                <span className="edit-summary__meta">
                  <span className="edit-summary__stats">
                    <span className="edit-summary__add">+{file.additions}</span>
                    <span className="edit-summary__del">-{file.deletions}</span>
                  </span>
                  {typeof file.hunks === 'number' && file.hunks > 0 ? <span>{file.hunks} {t(file.hunks === 1 ? 'hunk' : 'hunks')}</span> : null}
                  {file.status && file.status !== 'pending' ? <span className="edit-summary__state">{file.status}</span> : null}
                </span>
              </div>
              <div className="edit-summary__actions">
                <button
                  type="button"
                  className="edit-summary__action-button"
                  onClick={() => onOpenFile(file)}
                >
                  {t('Open')}
                </button>
                {canResolve ? (
                  <>
                    <button
                      type="button"
                      className="edit-summary__action-button"
                      disabled={resolveDisabled}
                      title={resolveTitle}
                      onClick={() => onResolveFile(file, 'accept')}
                    >
                      {t('Save')}
                    </button>
                    <button
                      type="button"
                      className="edit-summary__action-button edit-summary__action-button--reject"
                      disabled={resolveDisabled}
                      title={resolveTitle}
                      onClick={() => onResolveFile(file, 'reject')}
                    >
                      {t('Reject')}
                    </button>
                  </>
                ) : null}
                {canDismiss && fileId ? (
                  <button
                    type="button"
                    className="edit-summary__action-button"
                    aria-label={`Dismiss ${file.displayPath}`}
                    onClick={() => onDismissFile(fileId)}
                  >
                    {t('Dismiss')}
                  </button>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </details>
  )
}

export function mergeEditedFileSummaries(liveFiles: EditedFileSummary[], reviewFiles: InlineDiffFileSummary[]): DisplayEditedFile[] {
  const merged = new Map<string, DisplayEditedFile>()

  for (const file of liveFiles) {
    merged.set(normalizeEditedFilePath(file.displayPath || file.path), file)
  }

  for (const file of reviewFiles) {
    merged.set(normalizeEditedFilePath(file.displayPath || file.path), file)
  }

  return [...merged.values()]
}

export function normalizeEditedFilePath(filePath: string): string {
  const normalized = filePath.replace(/\\/gu, '/')
  return /^[A-Za-z]:\//u.test(normalized) || normalized.startsWith('//') ? normalized.toLowerCase() : normalized
}

export const AGENT_LIST_RETRY_DELAY_MS = 2000
export const AGENT_LIST_MAX_RETRIES = 6

export function normalizeAgentName(name: string) {
  return name.trim().toLowerCase()
}

export function AgentMenu({
  agents,
  selectedAgent,
  onSelect,
  loading,
  error
}: {
  agents: AgentSummary[]
  selectedAgent: string
  onSelect: (name: string) => void
  loading: boolean
  error: string | null
}) {
  const { t } = useI18n()
  const detailsRef = useRef<HTMLDetailsElement | null>(null)
  const options = useMemo(() => getVisibleAgentOptions(agents, selectedAgent), [agents, selectedAgent])
  const selected = options.find((agent) => normalizeAgentName(agent.name) === normalizeAgentName(selectedAgent)) ?? options[0]
  const selectedLabel = selected ? getAgentLabel(selected) : ''

  return (
    <details className="agent-menu" ref={detailsRef}>
      <summary className="agent-menu__summary" aria-label={`agent mode ${selected?.name || 'not selected'}`}>
        <span className="agent-menu__value">{selectedLabel || (loading ? t('Loading') : t('Agent'))}</span>
        <span className="agent-menu__chevron" aria-hidden="true" />
      </summary>
      <div className="agent-menu__panel" role="listbox" aria-label="agent mode">
        {loading ? <div className="agent-menu__hint">{t('Loading...')}</div> : null}
        {error ? <div className="agent-menu__error">{t(error)}</div> : null}
        {options.length === 0 ? <div className="agent-menu__hint">{t('No agents')}</div> : null}
        {options.map((agent) => {
          const active = agent.name === selected?.name
          return (
            <button
              key={agent.name}
              type="button"
              role="option"
              aria-selected={active}
              className={`agent-menu__option${active ? ' is-active' : ''}`}
              title={agent.description}
              onClick={() => {
                onSelect(agent.name)
                if (detailsRef.current) {
                  detailsRef.current.open = false
                }
              }}
            >
              <span className="agent-menu__optionName">{getAgentLabel(agent)}</span>
            </button>
          )
        })}
      </div>
    </details>
  )
}
