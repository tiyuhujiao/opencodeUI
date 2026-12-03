import { memo, useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { renderMarkdown } from "../../markdown/renderMarkdown";
import { useI18n, type TranslationValues } from "../../i18n";
import type { TranscriptPart, TranscriptPartTool } from "../../../../src/shared/protocol";

type Translate = (source: string, values?: TranslationValues) => string;
const ACTIVITY_SHIMMER_INITIAL_DELAY_MS = 600;
const ACTIVITY_SHIMMER_INTERVAL_MS = 4_000;
const ACTIVITY_SHIMMER_DURATION_MS = 1_000;

type ToolGroupEntry = {
  summary: string
  output?: string | null
  isError?: boolean
  toolName?: string
  title?: string
  detail?: string
  status?: string
  mergeKey?: string
  sessionId?: string
}

export type ActivityEntry = {
  key: string
  part: TranscriptPart
}

export function ActivityBlock({
  entries,
  isCurrent,
  onUserToggle,
  onOpenSubtask
}: {
  entries: ActivityEntry[]
  isCurrent: boolean
  onUserToggle: () => void
  onOpenSubtask?: (subtask: { sessionId: string; title: string }) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const summary = getActivitySummary(entries, t)
  const isLive = isCurrent

  return (
    <div className={`activity-block${isLive ? ' activity-block--active' : ''}`}>
      <button
        type="button"
        className="activity-block__summary"
        onClick={() => {
          onUserToggle()
          setOpen((current) => !current)
        }}
        aria-expanded={open}
      >
        <span className="activity-block__chevron" aria-hidden="true">{open ? 'v' : '>'}</span>
        <ActivityShimmerText text={summary.current} active={isLive} />
      </button>
      {open ? (
        <div className="activity-block__body">
          {entries.map((entry) => (
            <ActivityEntryBlock
              key={entry.key}
              entry={entry}
              onUserToggle={onUserToggle}
              onOpenSubtask={onOpenSubtask}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function isPointInsideRenderedText(target: Element | null, x: number, y: number): boolean {
  const content = target?.closest<HTMLElement>('.md-body, .activity-entry, .activity-thinking, .turn-work__summary')
  if (!content) {
    return false
  }

  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let node = walker.nextNode()
  while (node) {
    if (node.nodeValue?.trim()) {
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) {
        if (x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1) {
          return true
        }
      }
    }
    node = walker.nextNode()
  }
  return false
}

function ActivityShimmerText({ text, active }: { text: string; active: boolean }) {
  const shimmerRef = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    const element = shimmerRef.current
    if (!active || !element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return
    }

    let activeTimer: number | undefined
    const runShimmer = () => {
      if (activeTimer !== undefined) {
        window.clearTimeout(activeTimer)
      }
      element.classList.remove('is-shimmering')
      void element.offsetWidth
      element.classList.add('is-shimmering')
      activeTimer = window.setTimeout(() => {
        element.classList.remove('is-shimmering')
        activeTimer = undefined
      }, ACTIVITY_SHIMMER_DURATION_MS)
    }

    let interval: number | undefined
    const initialTimer = window.setTimeout(() => {
      runShimmer()
      interval = window.setInterval(runShimmer, ACTIVITY_SHIMMER_INTERVAL_MS)
    }, ACTIVITY_SHIMMER_INITIAL_DELAY_MS)

    return () => {
      window.clearTimeout(initialTimer)
      if (interval !== undefined) {
        window.clearInterval(interval)
      }
      if (activeTimer !== undefined) {
        window.clearTimeout(activeTimer)
      }
      element.classList.remove('is-shimmering')
    }
  }, [active])

  return (
    <span ref={shimmerRef} className="activity-block__current">
      {text}
      {active ? (
        <span className="activity-block__shimmer-sweep" aria-hidden="true">
          <span className="activity-block__shimmer-highlight">{text}</span>
        </span>
      ) : null}
    </span>
  )
}

export function getActivitySummary(entries: ActivityEntry[], t: Translate) {
  const latestActivity = [...entries].reverse().find((entry) => {
    if (entry.part.type === 'reasoning') {
      return entry.part.text.trim().length > 0
    }
    return entry.part.type === 'tool' && getActivitySummaryToolEntries(entry).length > 0
  })

  if (!latestActivity) {
    return { current: t('Working'), isLive: false }
  }

  if (latestActivity?.part.type === 'reasoning') {
    return {
      current: `${t('Thinking')} ${summarizeActivityText(latestActivity.part.text)}`,
      isLive: true
    }
  }

  const currentTools = getActivitySummaryToolEntries(latestActivity)
  const currentTool = currentTools[currentTools.length - 1]
  if (!currentTool) {
    return { current: t('Working'), isLive: false }
  }

  return {
    current: isTaskEntry(currentTool)
      ? `${t('Subtask')}: ${summarizeActivityText(currentTool.title || currentTool.summary)} (${t(formatTaskStatus(currentTool))})`
      : `${t('Tool')}: ${summarizeActivityText(currentTool.title || currentTool.summary)}`,
    isLive: true
  }
}

function getActivitySummaryToolEntries(entry: ActivityEntry) {
  const part = entry.part
  if (part.type !== 'tool') {
    return []
  }
  if (part.toolName === '__tool_group__') {
    return extractToolGroup(part.raw).filter((item) => !isTodoWriteSummary(item.summary))
  }
  return [createToolGroupEntry(part)]
}

function summarizeActivityText(value: string, maxLength = 78) {
  const text = value.replace(/\s+/g, ' ').trim()
  if (text.length <= maxLength) {
    return text
  }
  return `${text.slice(0, maxLength - 3)}...`
}

function ToolGroupBlock({
  items,
  onUserToggle,
  onOpenSubtask,
  defaultExpanded = false,
  autoOpenActive = false
}: {
  items: ToolGroupEntry[]
  onUserToggle: () => void
  onOpenSubtask?: (subtask: { sessionId: string; title: string }) => void
  defaultExpanded?: boolean
  autoOpenActive?: boolean
}) {
  const { t } = useI18n()
  const displayItems = mergeToolGroupEntries(items)
  const indexedTasks = displayItems
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => isTaskEntry(item))
  const otherItems = displayItems
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !isTaskEntry(item))
  const taskStats = getTaskStats(indexedTasks.map(({ item }) => item))
  const hasActiveSubtasks = taskStats.running + taskStats.pending > 0
  const activeTaskKey = getActiveTaskKey(indexedTasks)
  const [expanded, setExpanded] = useState(defaultExpanded || (autoOpenActive && hasActiveSubtasks))
  const [openTaskKeys, setOpenTaskKeys] = useState<Set<string>>(() => (autoOpenActive && activeTaskKey ? new Set([activeTaskKey]) : new Set()))
  const [openToolIndex, setOpenToolIndex] = useState<number | null>(null)
  const autoOpenedTaskKeysRef = useRef<Set<string>>(new Set(autoOpenActive && activeTaskKey ? [activeTaskKey] : []))
  const previewRef = useRef<HTMLDivElement | null>(null)
  const previewItems = expanded ? [] : (indexedTasks.length > 0 ? indexedTasks : displayItems.map((item, index) => ({ item, index })))

  useEffect(() => {
    if (autoOpenActive && hasActiveSubtasks) {
      setExpanded(true)
    }
  }, [autoOpenActive, hasActiveSubtasks])

  useEffect(() => {
    if (!autoOpenActive || !activeTaskKey) {
      return
    }

    setOpenTaskKeys((current) => {
      if (current.has(activeTaskKey) || autoOpenedTaskKeysRef.current.has(activeTaskKey)) {
        return current
      }

      autoOpenedTaskKeysRef.current.add(activeTaskKey)
      const next = new Set(current)
      next.add(activeTaskKey)
      return next
    })
  }, [activeTaskKey, autoOpenActive])

  useEffect(() => {
    if (expanded) {
      return
    }
    const el = previewRef.current
    if (!el) {
      return
    }
    // Keep the two-line preview window pinned to the newest lines so newly added
    // tool summaries "push" older ones away with a subtle rolling feel.
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  })

  const toggleTask = (key: string) => {
    onUserToggle()
    setOpenTaskKeys((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  return (
    <div className={`tool-group${indexedTasks.length > 0 ? ' tool-group--subtasks' : ''}`}>
      <button
        type="button"
        className="tool-group__summary"
        onClick={() => {
          onUserToggle()
          setExpanded((current) => !current)
        }}
        aria-expanded={expanded}
      >
        <span className="tool-group__chevron" aria-hidden="true">{expanded ? 'v' : '>'}</span>
        <span>{indexedTasks.length > 0
          ? t('Subtasks ({count})', { count: indexedTasks.length })
          : t('Tools ({count})', { count: items.length })}</span>
        {indexedTasks.length > 0 ? <span className="tool-group__summaryStats">{formatTaskStats(taskStats, t)}</span> : null}
      </button>
      <div className="tool-group__preview" ref={previewRef}>
        {previewItems.map(({ item, index }) => (
          <TaskSummaryLine key={getEntryRenderKey(item, index)} item={item} compact={indexedTasks.length > 0} />
        ))}
      </div>
      {expanded ? (
        <div className="tool-group__all">
          {indexedTasks.length > 0 ? (
            <div className="subtask-panel">
              {indexedTasks.map(({ item, index }) => {
                const taskKey = getTaskEntryOpenKey(item, index)
                return (
                  <TaskEntry
                    key={getEntryRenderKey(item, index)}
                    item={item}
                    open={openTaskKeys.has(taskKey)}
                    onToggle={() => toggleTask(taskKey)}
                    onOpenSubtask={onOpenSubtask}
                  />
                )
              })}
            </div>
          ) : null}
          {otherItems.length > 0 && indexedTasks.length > 0 ? <div className="tool-group__sectionLabel">{t('Other tools')}</div> : null}
          {otherItems.map(({ item, index }) => (
            <div key={`${item.summary}-all-${String(index)}`} className="tool-group__entry">
              <button
                type="button"
                className={`tool-group__itemButton${item.isError ? ' is-error' : ''}`}
                onClick={() => {
                  onUserToggle()
                  setOpenToolIndex((current) => (current === index ? null : index))
                }}
              >
                <span className="tool-group__itemLabel">{item.summary}</span>
              </button>
              {openToolIndex === index && item.output ? <pre className="tool-group__output">{item.output}</pre> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function TaskSummaryLine({ item, compact }: { item: ToolGroupEntry; compact: boolean }) {
  const { t } = useI18n()
  const statusKind = getTaskStatusKind(item)
  if (!compact) {
    return (
      <div className={`tool-group__line${item.isError ? ' is-error' : ''}`}>
        {item.summary}
      </div>
    )
  }

  return (
    <div className={`tool-group__line tool-group__line--subtask is-${statusKind}`}>
      <span className="subtask-dot" aria-hidden="true" />
      <span className="tool-group__lineTitle">{item.title || item.summary}</span>
      <span className="subtask-status">{t(formatTaskStatus(item))}</span>
    </div>
  )
}

function TaskEntry({
  item,
  open,
  onToggle,
  onOpenSubtask
}: {
  item: ToolGroupEntry
  open: boolean
  onToggle: () => void
  onOpenSubtask?: (subtask: { sessionId: string; title: string }) => void
}) {
  const { t } = useI18n()
  const statusKind = getTaskStatusKind(item)
  const canNavigate = Boolean(item.sessionId && onOpenSubtask)
  const emptyMessage =
    statusKind === 'done'
      ? t('No output')
      : statusKind === 'pending'
        ? t('Queued and waiting to start...')
        : t('Running subtask...')
  return (
    <div className={`subtask-entry is-${statusKind}`}>
      <button
        type="button"
        className="subtask-entry__button"
        onClick={() => {
          if (item.sessionId && onOpenSubtask) {
            onOpenSubtask({ sessionId: item.sessionId, title: item.title || item.summary })
            return
          }
          onToggle()
        }}
        aria-expanded={canNavigate ? undefined : open}
        aria-label={canNavigate ? t('Open subtask: {title}', { title: item.title || item.summary }) : undefined}
      >
        <span className="subtask-dot" aria-hidden="true" />
        <span className="subtask-entry__title">{item.title || item.summary}</span>
        <span className="subtask-status">{t(formatTaskStatus(item))}</span>
        <span className="subtask-entry__chevron" aria-hidden="true">
          {canNavigate ? <ChevronRight size={14} strokeWidth={1.8} /> : open ? 'v' : '>'}
        </span>
      </button>
      {!canNavigate && open ? (
        <div className="subtask-entry__detail">
          {item.detail ? <div className="subtask-entry__input">{item.detail}</div> : null}
          {item.output ? (
            <pre className="subtask-entry__output">{item.output}</pre>
          ) : (
            <div className="subtask-entry__empty">{emptyMessage}</div>
          )}
        </div>
      ) : null}
    </div>
  )
}

export function compressVisibleParts(parts: TranscriptPart[]): TranscriptPart[] {
  const next: TranscriptPart[] = []
  let pendingTools: TranscriptPartTool[] = []

  const flushTools = () => {
    if (pendingTools.length === 0) {
      return
    }
    const entries = pendingTools.map(createToolGroupEntry)
    next.push({
      type: 'tool',
      toolName: '__tool_group__',
      status: 'group',
      raw: { toolGroup: entries }
    })
    pendingTools = []
  }

  for (const part of parts) {
    if (part.type === 'tool' && part.toolName !== 'todowrite' && part.toolName !== 'status') {
      pendingTools.push(part)
      continue
    }

    flushTools()
    next.push(part)
  }

  flushTools()
  return next
}

function formatToolSummary(toolName: string, raw: unknown): string {
  const { description, command, filePath, path, url, prompt, offset, limit, status } = extractToolState(raw)
  const main = description || command || filePath || path || url || prompt
  const args: string[] = []
  if (typeof offset === 'number') args.push(`offset=${String(offset)}`)
  if (typeof limit === 'number') args.push(`limit=${String(limit)}`)

  const bits: string[] = []
  bits.push(`→ ${toolName}`)
  if (main) bits.push(main)
  if (args.length > 0) bits.push(`[${args.join(', ')}]`)
  if (status && status !== 'completed') bits.push(`[${status}]`)
  return bits.join(' ')
}

function createToolGroupEntry(part: TranscriptPartTool): ToolGroupEntry {
  const state = extractToolState(part.raw)
  const status = normalizeToolStatus(part.status || state.status)
  const output = extractToolOutput(part.raw)
  return {
    summary: formatToolSummary(part.toolName, part.raw),
    output,
    isError: isToolError(part.raw),
    toolName: part.toolName,
    title: getToolTitle(part.toolName, state),
    detail: getToolDetail(part.toolName, state),
    status,
    mergeKey: getToolPartMergeKey(part),
    sessionId: extractSubtaskSessionId(part.raw, output)
  }
}

function mergeToolGroupEntries(items: ToolGroupEntry[]): ToolGroupEntry[] {
  const merged: ToolGroupEntry[] = []
  const taskIndexByKey = new Map<string, number>()

  for (const item of items) {
    if (!isTaskEntry(item)) {
      merged.push(item)
      continue
    }

    const key = getTaskEntryMergeKey(item)
    if (!key) {
      merged.push(item)
      continue
    }

    const existingIndex = taskIndexByKey.get(key)
    if (existingIndex === undefined) {
      taskIndexByKey.set(key, merged.length)
      merged.push(item)
      continue
    }

    merged[existingIndex] = mergeTaskEntry(merged[existingIndex], item)
  }

  const hasInformativeTask = merged.some((item) => isTaskEntry(item) && !isGenericTaskPlaceholder(item))
  return hasInformativeTask ? merged.filter((item) => !isGenericTaskPlaceholder(item)) : merged
}

function mergeTaskEntry(previous: ToolGroupEntry, next: ToolGroupEntry): ToolGroupEntry {
  return {
    summary: preferSpecificText(next.summary, previous.summary),
    output: next.output ?? previous.output,
    isError: previous.isError === true || next.isError === true,
    toolName: next.toolName || previous.toolName,
    title: preferSpecificText(next.title, previous.title),
    detail: next.detail || previous.detail,
    status: next.status || previous.status,
    mergeKey: next.mergeKey || previous.mergeKey,
    sessionId: next.sessionId || previous.sessionId
  }
}

function preferSpecificText(next: string | undefined, previous: string | undefined): string {
  if (!next) {
    return previous ?? ''
  }
  if (!previous) {
    return next
  }
  return normalizeTaskText(next) === 'task' ? previous : next
}

function getTaskEntryMergeKey(item: ToolGroupEntry): string | null {
  if (item.mergeKey) {
    return item.mergeKey
  }

  const title = normalizeTaskText(item.title ?? '')
  const detail = normalizeTaskText(item.detail ?? '')
  if (title && title !== 'task') {
    return `task:title:${title}|${detail}`
  }
  if (detail) {
    return `task:detail:${detail}`
  }
  return null
}

function isGenericTaskPlaceholder(item: ToolGroupEntry) {
  const title = normalizeTaskText(item.title ?? item.summary.replace(/^→\s*/, '').replace(/\s*\[[^\]]+\]\s*$/, ''))
  return (
    isTaskEntry(item) &&
    getTaskStatusKind(item) === 'pending' &&
    title === 'task' &&
    !item.detail &&
    !item.output
  )
}

function getToolPartMergeKey(part: TranscriptPartTool): string | undefined {
  const toolName = part.toolName.trim().toLowerCase()
  const raw = toRecord(part.raw)
  const nestedPart = toRecord(raw?.part)
  const state = toRecord(nestedPart?.state) ?? toRecord(raw?.state)
  const input = toRecord(state?.input)
  const id = pickFirstString([
    nestedPart?.id,
    nestedPart?.partID,
    nestedPart?.partId,
    nestedPart?.toolCallID,
    nestedPart?.toolCallId,
    raw?.id,
    raw?.partID,
    raw?.partId,
    raw?.toolCallID,
    raw?.toolCallId,
    state?.id,
    state?.partID,
    state?.partId,
    state?.toolCallID,
    state?.toolCallId
  ])
  if (id) {
    return `${toolName}:id:${id}`
  }

  if (toolName !== 'task') {
    return undefined
  }

  const semantic = pickFirstString([input?.description, input?.prompt])
  return semantic ? `task:semantic:${normalizeTaskText(semantic)}` : undefined
}

function getEntryRenderKey(item: ToolGroupEntry, index: number) {
  return `${item.mergeKey ?? item.summary}-${String(index)}`
}

function getTaskEntryOpenKey(item: ToolGroupEntry, index: number) {
  return getTaskEntryMergeKey(item) ?? `task:index:${String(index)}`
}

function getToolTitle(toolName: string, state: ReturnType<typeof extractToolState>) {
  if (toolName.trim().toLowerCase() === 'task') {
    return state.description || state.prompt || toolName
  }
  return state.description || state.command || state.filePath || state.path || state.url || state.prompt || toolName
}

function getToolDetail(toolName: string, state: ReturnType<typeof extractToolState>) {
  if (toolName.trim().toLowerCase() === 'task') {
    return state.prompt || state.description
  }
  return state.description || state.command || state.filePath || state.path || state.url || state.prompt
}

function normalizeToolStatus(status: string | null | undefined) {
  return typeof status === 'string' ? status.trim().toLowerCase() : ''
}

function normalizeTaskText(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function toRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function pickFirstString(values: unknown[]) {
  for (const value of values) {
    if (typeof value !== 'string') {
      continue
    }
    const trimmed = value.trim()
    if (trimmed.length > 0) {
      return trimmed
    }
  }
  return null
}

function isTaskEntry(item: ToolGroupEntry) {
  const toolName = item.toolName?.trim().toLowerCase()
  if (toolName) {
    return toolName === 'task'
  }

  return item.summary.trim().toLowerCase().replace(/^\W+/, '').startsWith('task')
}

function getTaskStatusKind(item: ToolGroupEntry): 'running' | 'pending' | 'done' | 'error' {
  if (item.isError) {
    return 'error'
  }

  const status = normalizeToolStatus(item.status ?? '')
  if (['running', 'in_progress', 'active', 'processing', 'started'].includes(status)) {
    return 'running'
  }
  if (['pending', 'queued', 'waiting', 'created'].includes(status)) {
    return 'pending'
  }
  if (['completed', 'complete', 'done', 'success', 'succeeded'].includes(status)) {
    return 'done'
  }
  if (['error', 'failed', 'failure'].includes(status)) {
    return 'error'
  }
  return item.output ? 'done' : 'pending'
}

function formatTaskStatus(item: ToolGroupEntry) {
  const status = normalizeToolStatus(item.status ?? '')
  if (status) {
    return status.replace(/_/g, ' ')
  }
  return getTaskStatusKind(item)
}

function getTaskStats(tasks: ToolGroupEntry[]) {
  return tasks.reduce(
    (stats, item) => {
      const kind = getTaskStatusKind(item)
      stats[kind] += 1
      return stats
    },
    { running: 0, pending: 0, done: 0, error: 0 }
  )
}

function getActiveTaskKey(tasks: Array<{ item: ToolGroupEntry; index: number }>) {
  const running = tasks.find(({ item }) => getTaskStatusKind(item) === 'running')
  if (running) {
    return getTaskEntryOpenKey(running.item, running.index)
  }

  const pending = tasks.find(({ item }) => getTaskStatusKind(item) === 'pending')
  return pending ? getTaskEntryOpenKey(pending.item, pending.index) : null
}

function formatTaskStats(stats: ReturnType<typeof getTaskStats>, t: Translate) {
  const parts: string[] = []
  if (stats.running > 0) parts.push(t('{count} running', { count: stats.running }))
  if (stats.pending > 0) parts.push(t('{count} pending', { count: stats.pending }))
  if (stats.error > 0) parts.push(t('{count} error', { count: stats.error }))
  if (stats.done > 0) parts.push(t('{count} done', { count: stats.done }))
  return parts.join(' / ')
}

function isTodoWriteSummary(summary: string): boolean {
  return /→\s+todowrite\b/i.test(summary)
}

function extractToolState(raw: unknown): {
  description: string
  command: string
  filePath: string
  path: string
  url: string
  prompt: string
  offset?: number
  limit?: number
  status: string
} {
  const empty = { description: '', command: '', filePath: '', path: '', url: '', prompt: '', status: '' as string }
  if (typeof raw !== 'object' || raw === null) {
    return empty
  }

  // Runtime event shape: { type, part: { type: 'tool', tool, state: { status, input, ... } } }
  // Export shape: { type: 'tool', tool, state: { ... } }
  const record = raw as { part?: unknown; state?: unknown; tool?: unknown; status?: unknown }
  const part = record.part && typeof record.part === 'object' ? (record.part as { state?: unknown }) : null
  const state =
    (part?.state && typeof part.state === 'object' ? (part.state as Record<string, unknown>) : null) ??
    (record.state && typeof record.state === 'object' ? (record.state as Record<string, unknown>) : null)

  const status = typeof state?.status === 'string' ? (state.status as string) : ''
  const input = state?.input && typeof state.input === 'object' ? (state.input as Record<string, unknown>) : null

  return {
    description: typeof input?.description === 'string' ? (input.description as string).trim() : '',
    command: typeof input?.command === 'string' ? (input.command as string).trim() : '',
    filePath: typeof input?.filePath === 'string' ? (input.filePath as string).trim() : '',
    path: typeof input?.path === 'string' ? (input.path as string).trim() : '',
    url: typeof input?.url === 'string' ? (input.url as string).trim() : '',
    prompt: typeof input?.prompt === 'string' ? (input.prompt as string).trim() : '',
    offset: typeof input?.offset === 'number' ? (input.offset as number) : undefined,
    limit: typeof input?.limit === 'number' ? (input.limit as number) : undefined,
    status
  }
}

function extractToolOutput(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }

  const record = raw as { part?: unknown; state?: unknown }
  const part = record.part && typeof record.part === 'object' ? (record.part as { state?: unknown }) : null
  const state =
    (part?.state && typeof part.state === 'object' ? (part.state as Record<string, unknown>) : null) ??
    (record.state && typeof record.state === 'object' ? (record.state as Record<string, unknown>) : null)

  const output = typeof state?.output === 'string' ? (state.output as string) : ''
  if (output.trim().length > 0) {
    return output
  }

  const errorText = pickToolErrorText(state)
  if (errorText) {
    return errorText
  }

  const metadata = state?.metadata && typeof state.metadata === 'object' ? (state.metadata as Record<string, unknown>) : null
  const metaOutput = typeof metadata?.output === 'string' ? (metadata.output as string) : ''
  if (metaOutput.trim().length > 0) {
    return metaOutput
  }

  const metadataError = pickToolErrorText(metadata)
  if (metadataError) {
    return metadataError
  }

  const topLevelError = pickToolErrorText(raw as Record<string, unknown>, { includeOutput: true })
  if (topLevelError) {
    return topLevelError
  }

  return null
}

export function extractSubtaskSessionId(raw: unknown, output: string | null): string | undefined {
  const record = toRecord(raw)
  const part = toRecord(record?.part)
  const state = toRecord(part?.state) ?? toRecord(record?.state)
  const metadata = toRecord(state?.metadata)
  const direct = pickFirstString([
    metadata?.sessionId,
    metadata?.sessionID,
    state?.sessionId,
    state?.sessionID,
    part?.sessionId,
    part?.sessionID,
    record?.sessionId,
    record?.sessionID
  ])
  if (direct) {
    return direct
  }

  const taskOutput = output ?? pickFirstString([state?.output, metadata?.output])
  return taskOutput?.match(/<task\s+id=["']([^"']+)["']/i)?.[1]?.trim() || undefined
}

function pickToolErrorText(value: Record<string, unknown> | null, options: { includeOutput?: boolean } = {}): string | null {
  if (!value) {
    return null
  }

  const direct = options.includeOutput ? [value.error, value.message, value.stderr, value.output] : [value.error, value.message, value.stderr]
  for (const item of direct) {
    if (typeof item === 'string' && item.trim().length > 0) {
      return item.trim()
    }
  }

  if (typeof value.error === 'object' && value.error !== null) {
    const nested = value.error as Record<string, unknown>
    for (const item of [nested.message, nested.error, nested.stderr]) {
      if (typeof item === 'string' && item.trim().length > 0) {
        return item.trim()
      }
    }
  }

  return null
}

function isToolError(raw: unknown): boolean {
  if (typeof raw !== 'object' || raw === null) {
    return false
  }

  const record = raw as Record<string, unknown>
  const part = record.part && typeof record.part === 'object' ? (record.part as Record<string, unknown>) : null
  const state =
    (part?.state && typeof part.state === 'object' ? (part.state as Record<string, unknown>) : null) ??
    (record.state && typeof record.state === 'object' ? (record.state as Record<string, unknown>) : null)

  const statusCandidates = [record.status, record.state, part?.status, state?.status]
  for (const value of statusCandidates) {
    if (typeof value === 'string' && value.trim().toLowerCase() === 'error') {
      return true
    }
  }

  return Boolean(pickToolErrorText(state) || pickToolErrorText(part) || pickToolErrorText(record))
}

function extractToolGroup(raw: unknown): ToolGroupEntry[] {
  if (typeof raw !== 'object' || raw === null) {
    return []
  }
  const record = raw as { toolGroup?: unknown }
  if (!Array.isArray(record.toolGroup)) {
    return []
  }
  return record.toolGroup.flatMap((item) => {
    if (typeof item === 'string') {
      return [{ summary: item }]
    }
    if (typeof item !== 'object' || item === null) {
      return []
    }
    const entry = item as {
      summary?: unknown
      output?: unknown
      isError?: unknown
      toolName?: unknown
      title?: unknown
      detail?: unknown
      status?: unknown
      mergeKey?: unknown
      sessionId?: unknown
    }
    if (typeof entry.summary !== 'string' || entry.summary.trim().length === 0) {
      return []
    }
    return [
      {
        summary: entry.summary,
        output: typeof entry.output === 'string' ? entry.output : null,
        isError: entry.isError === true,
        toolName: typeof entry.toolName === 'string' ? entry.toolName : undefined,
        title: typeof entry.title === 'string' ? entry.title : undefined,
        detail: typeof entry.detail === 'string' ? entry.detail : undefined,
        status: typeof entry.status === 'string' ? entry.status : undefined,
        mergeKey: typeof entry.mergeKey === 'string' ? entry.mergeKey : undefined,
        sessionId: typeof entry.sessionId === 'string' ? entry.sessionId : undefined
      }
    ]
  })
}

export type MessageRenderItem =
  | { kind: 'activity'; key: string; entries: ActivityEntry[] }
  | { kind: 'part'; key: string; part: TranscriptPart; isFinalAnswer?: boolean }

export function MessageContent({
  items,
  currentActivityKey,
  onUserToggle,
  onOpenSubtask
}: {
  items: MessageRenderItem[]
  currentActivityKey: string | null
  onUserToggle: () => void
  onOpenSubtask?: (subtask: { sessionId: string; title: string }) => void
}) {
  return (
    <div className="msg__content">
      {items.map((item) => renderMessageItem(item, { currentActivityKey, onUserToggle, onOpenSubtask }))}
    </div>
  )
}

function renderMessageItem(
  item: MessageRenderItem,
  options: {
    currentActivityKey: string | null
    onUserToggle: () => void
    onOpenSubtask?: (subtask: { sessionId: string; title: string }) => void
  }
) {
  if (item.kind === 'activity') {
    return (
      <ActivityBlock
        key={item.key}
        entries={item.entries}
        isCurrent={item.key === options.currentActivityKey}
        onUserToggle={options.onUserToggle}
        onOpenSubtask={options.onOpenSubtask}
      />
    )
  }

  const part = item.part
  if (part.type === 'text') {
    return (
      <MarkdownTextBlock
        key={item.key}
        text={part.text}
        isFinalAnswer={item.isFinalAnswer === true}
      />
    )
  }

  if (part.type === 'image') {
    return (
      <div key={item.key} className="image-part">
        <img className="image-part__img" src={part.src} alt={part.alt ?? 'image'} />
      </div>
    )
  }

  return null
}

const MarkdownTextBlock = memo(function MarkdownTextBlock({
  text,
  isFinalAnswer
}: {
  text: string
  isFinalAnswer: boolean
}) {
  return (
    <div
      className={`md-body${isFinalAnswer ? ' md-body--final-answer' : ''}`}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: Markdown rendering is sanitized.
      dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }}
    />
  )
})

const ActivityEntryBlock = memo(function ActivityEntryBlock({
  entry,
  onUserToggle,
  onOpenSubtask
}: {
  entry: ActivityEntry
  onUserToggle: () => void
  onOpenSubtask?: (subtask: { sessionId: string; title: string }) => void
}) {
  const { t } = useI18n()
  const part = entry.part

  if (part.type === 'reasoning') {
    return (
      <details className="activity-thinking" open onToggle={onUserToggle}>
        <summary className="activity-thinking__summary">{t('Thinking')}</summary>
        <div className="md-body activity-thinking__body stream-thinking">
          <div
            // biome-ignore lint/security/noDangerouslySetInnerHtml: Markdown rendering is sanitized.
            dangerouslySetInnerHTML={{ __html: renderMarkdown(part.text) }}
          />
        </div>
      </details>
    )
  }

  if (part.type === 'tool') {
    if (part.toolName === '__tool_group__') {
      const group = extractToolGroup(part.raw).filter((item) => !isTodoWriteSummary(item.summary))
      if (group.length === 0) {
        return null
      }
      return (
        <ToolGroupBlock
          items={group}
          onUserToggle={onUserToggle}
          onOpenSubtask={onOpenSubtask}
          defaultExpanded={false}
          autoOpenActive={false}
        />
      )
    }

    const item = createToolGroupEntry(part)
    return (
      <section className={`activity-entry activity-entry--tool${item.isError ? ' is-error' : ''}`}>
        <div className="activity-entry__head">{item.summary}</div>
        {item.output ? <pre className="activity-entry__output">{item.output}</pre> : <div className="activity-entry__empty">{t('No output')}</div>}
      </section>
    )
  }

  return null
}, (previous, next) => (
  previous.entry.key === next.entry.key
  && previous.entry.part === next.entry.part
  && previous.onUserToggle === next.onUserToggle
  && previous.onOpenSubtask === next.onOpenSubtask
))
