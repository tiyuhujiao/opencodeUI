import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  computeAnchoredScrollTop,
  computeRunSpacerHeight,
  findLatestAssistantTextOutput,
  interpolateFastScrollTop,
  TURN_ANCHOR_SCROLL_DURATION_MS
} from '../transcriptScroll'
import {
  createSearchRegExp,
  type TranscriptSearchMatch,
  type TranscriptSearchOptions
} from '../../../src/shared/search'
import { buildTranscriptDisplayBlocks } from '../transcriptTurns'
import type { TranscriptMessage } from '../../../src/shared/protocol'
import { isPointInsideRenderedText, parseCssPixels, parsePositiveInteger, writeClipboardText } from './transcript/TranscriptContent'
export {
  extractSubtaskSessionId,
  getActivitySummary,
  getAssistantCopyText,
  type ActivityEntry
} from './transcript/TranscriptContent'

import { TranscriptMessageRow } from './TranscriptMessageRow'
import { TranscriptRunBlock } from './TranscriptRunBlock'
import { buildTranscriptRunPresentation, getMessageKey, type TranscriptRunPresentation } from './transcript/transcriptPresentation'

type TranscriptProps = {
  messages: TranscriptMessage[]
  isRunning: boolean
  onOpenSubtask?: (subtask: { sessionId: string; title: string }) => void
  onOpenFileReference?: (reference: { path: string; line?: number; column?: number }) => void
  onRevertMessage?: (messageId: string) => void
  onForkMessage?: (messageId: string) => void
  onSavePlan?: (messageId: string) => void
  savingPlanMessageId?: string | null
  revertingMessageId?: string | null
  forkingMessageId?: string | null
  searchQuery?: string
  searchOptions?: TranscriptSearchOptions
  activeSearchMatch?: TranscriptSearchMatch | null
  onClearSearch?: () => void
  clearSearchOnBlankClick?: boolean
}

export function Transcript({
  messages,
  isRunning,
  onOpenSubtask,
  onOpenFileReference,
  onRevertMessage,
  onForkMessage,
  onSavePlan,
  savingPlanMessageId = null,
  revertingMessageId = null,
  forkingMessageId = null,
  searchQuery = '',
  searchOptions,
  activeSearchMatch = null,
  onClearSearch,
  clearSearchOnBlankClick = false
}: TranscriptProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const autoScrollPausedRef = useRef(false)
  const scrollLockRef = useRef<{ top: number; until: number } | null>(null)
  const programmaticScrollTargetRef = useRef<number | null>(null)
  const turnAnchorRef = useRef<HTMLElement | null>(null)
  const runSpacerRef = useRef<HTMLDivElement | null>(null)
  const anchorScrollFrameRef = useRef<number | null>(null)
  const anchorScrollActiveRef = useRef(false)
  const followLatestOutputRef = useRef<() => void>(() => undefined)
  const copyResetTimerRef = useRef<number | null>(null)
  const [copiedMessageKey, setCopiedMessageKey] = useState<string | null>(null)
  const [expandedRuns, setExpandedRuns] = useState<Record<string, boolean>>({})
  const [searchRevealRevision, setSearchRevealRevision] = useState(0)
  const latestAssistantTextOutput = findLatestAssistantTextOutput(messages)
  const latestAssistantTextKey = latestAssistantTextOutput?.key ?? null
  const latestAssistantText = latestAssistantTextOutput?.text ?? null

  useEffect(() => () => {
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current)
    }
  }, [])

  const copyAssistantMessage = useCallback(async (messageKey: string, text: string) => {
    try {
      await writeClipboardText(text)
      setCopiedMessageKey(messageKey)
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current)
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        setCopiedMessageKey((current) => (current === messageKey ? null : current))
        copyResetTimerRef.current = null
      }, 1400)
    } catch {
      setCopiedMessageKey(null)
    }
  }, [])

  const cancelAnchorScroll = useCallback(() => {
    if (anchorScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(anchorScrollFrameRef.current)
      anchorScrollFrameRef.current = null
    }
    anchorScrollActiveRef.current = false
  }, [])

  const pauseAutoScroll = useCallback(() => {
    cancelAnchorScroll()
    autoScrollPausedRef.current = true
    scrollLockRef.current = null
  }, [cancelAnchorScroll])

  const pauseAutoScrollForUserAction = useCallback(() => {
    const el = containerRef.current
    if (!el) {
      return
    }

    pauseAutoScroll()
    scrollLockRef.current = { top: el.scrollTop, until: Date.now() + 450 }

    window.requestAnimationFrame(() => {
      const lock = scrollLockRef.current
      if (lock && Date.now() <= lock.until) {
        el.scrollTop = lock.top
      }
    })
  }, [pauseAutoScroll])

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) {
      return
    }

    const contentBottom = () => {
      const rows = el.querySelectorAll<HTMLElement>(':scope > .msg-row, :scope > .assistant-turn, :scope > .tool-group')
      const last = rows.item(rows.length - 1)
      return last ? last.offsetTop + last.offsetHeight : 0
    }

    const setProgrammaticScrollTop = (top: number) => {
      const target = Math.max(0, Math.min(top, Math.max(0, el.scrollHeight - el.clientHeight)))
      programmaticScrollTargetRef.current = target
      el.scrollTop = target
    }

    const updateRunSpacerHeight = () => {
      const anchor = turnAnchorRef.current
      const spacer = runSpacerRef.current
      if (!isRunning || !anchor || !spacer) {
        return
      }

      const styles = window.getComputedStyle(el)
      spacer.style.height = `${computeRunSpacerHeight({
        clientHeight: el.clientHeight,
        anchorHeight: anchor.offsetHeight,
        rowGap: parseCssPixels(styles.rowGap),
        paddingBottom: parseCssPixels(styles.paddingBottom)
      })}px`
    }

    const anchoredScrollTop = () => {
      const anchor = turnAnchorRef.current
      if (!anchor || !el.contains(anchor)) {
        return null
      }
      return computeAnchoredScrollTop({
        anchorTop: anchor.offsetTop,
        contentBottom: contentBottom(),
        clientHeight: el.clientHeight,
        maxScrollTop: Math.max(0, el.scrollHeight - el.clientHeight)
      })
    }

    const scrollIfNeeded = () => {
      const lock = scrollLockRef.current
      if (lock) {
        if (Date.now() <= lock.until) {
          setProgrammaticScrollTop(lock.top)
          return
        }
        scrollLockRef.current = null
      }

      if (autoScrollPausedRef.current) {
        return
      }

      if (anchorScrollActiveRef.current) {
        return
      }

      if (isRunning) {
        const target = anchoredScrollTop()
        if (target === null) {
          setProgrammaticScrollTop(el.scrollHeight)
          return
        }
        setProgrammaticScrollTop(target)
        return
      }

      const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
      if (distanceToBottom < 80) {
        setProgrammaticScrollTop(el.scrollHeight)
      }
    }

    const animateToTurnAnchor = () => {
      const initialTarget = anchoredScrollTop()
      if (initialTarget === null) {
        scrollIfNeeded()
        return
      }

      const start = el.scrollTop
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (reduceMotion || Math.abs(initialTarget - start) < 0.5) {
        setProgrammaticScrollTop(initialTarget)
        return
      }

      const startedAt = window.performance.now()
      anchorScrollActiveRef.current = true
      const step = (now: number) => {
        if (!anchorScrollActiveRef.current) {
          return
        }
        const target = anchoredScrollTop() ?? initialTarget
        const elapsed = now - startedAt
        setProgrammaticScrollTop(interpolateFastScrollTop(start, target, elapsed))
        if (elapsed >= TURN_ANCHOR_SCROLL_DURATION_MS) {
          anchorScrollFrameRef.current = null
          anchorScrollActiveRef.current = false
          scrollIfNeeded()
          return
        }
        anchorScrollFrameRef.current = window.requestAnimationFrame(step)
      }
      anchorScrollFrameRef.current = window.requestAnimationFrame(step)
    }

    followLatestOutputRef.current = scrollIfNeeded

    if (isRunning) {
      const userRows = el.querySelectorAll<HTMLElement>(':scope > .msg-row--user')
      turnAnchorRef.current = userRows.item(userRows.length - 1)
      autoScrollPausedRef.current = false
      scrollLockRef.current = null
      updateRunSpacerHeight()
      animateToTurnAnchor()
    } else {
      turnAnchorRef.current = null
      scrollIfNeeded()
    }

    // Observe DOM changes so we scroll on streaming updates without depending on `messages`.
    const observer = new MutationObserver(() => {
      scrollIfNeeded()
    })
    observer.observe(el, {
      subtree: true,
      childList: true,
      characterData: true
    })

    const resizeObserver = new ResizeObserver(() => {
      updateRunSpacerHeight()
      scrollIfNeeded()
    })
    resizeObserver.observe(el)

    const onScroll = () => {
      const programmaticTarget = programmaticScrollTargetRef.current
      if (programmaticTarget !== null && Math.abs(el.scrollTop - programmaticTarget) < 1) {
        programmaticScrollTargetRef.current = null
        return
      }
      programmaticScrollTargetRef.current = null

      if (!autoScrollPausedRef.current) {
        return
      }

      const followTarget = isRunning
        ? anchoredScrollTop()
        : Math.max(0, el.scrollHeight - el.clientHeight)
      if (followTarget !== null && Math.abs(followTarget - el.scrollTop) < 24) {
        autoScrollPausedRef.current = false
        scrollLockRef.current = null
      }
    }

    el.addEventListener('scroll', onScroll)

    return () => {
      cancelAnchorScroll()
      followLatestOutputRef.current = () => undefined
      observer.disconnect()
      resizeObserver.disconnect()
      el.removeEventListener('scroll', onScroll)
    }
  }, [cancelAnchorScroll, isRunning])

  useLayoutEffect(() => {
    if (!isRunning || latestAssistantTextKey === null || latestAssistantText === null) {
      return
    }
    followLatestOutputRef.current()
  }, [isRunning, latestAssistantTextKey, latestAssistantText])

  const rendered = useMemo(() => buildTranscriptDisplayBlocks(messages), [messages])
  let activeRunKey: string | null = null
  if (isRunning) {
    for (let index = rendered.length - 1; index >= 0; index -= 1) {
      const entry = rendered[index]
      if (entry.kind === 'run') {
        activeRunKey = entry.run.key
        break
      }
    }
  }

  const runPresentations = new Map<string, TranscriptRunPresentation>()
  for (const block of rendered) {
    if (block.kind !== 'run') {
      continue
    }
    runPresentations.set(block.run.key, buildTranscriptRunPresentation(block.run, block.run.key === activeRunKey))
  }

  useEffect(() => {
    if (!activeSearchMatch) {
      return
    }
    const targetRun = rendered.find((block) => (
      block.kind === 'run'
      && (block.run.initialUser.messageIndex === activeSearchMatch.messageIndex
        || block.run.events.some((entry) => entry.messageIndex === activeSearchMatch.messageIndex))
    ))
    if (targetRun?.kind === 'run') {
      setExpandedRuns((current) => {
        if (current[targetRun.run.key]) {
          return current
        }
        setSearchRevealRevision((revision) => revision + 1)
        return { ...current, [targetRun.run.key]: true }
      })
    }
  }, [activeSearchMatch, rendered])

  useLayoutEffect(() => {
    const root = containerRef.current
    if (!root) {
      return
    }
    root.dataset.searchRevealRevision = String(searchRevealRevision)

    root.querySelectorAll<HTMLElement>('mark.search-hit').forEach((mark) => {
      const parent = mark.parentNode
      if (!parent) {
        return
      }
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark)
      }
      parent.removeChild(mark)
    })

    if (!searchQuery.trim()) {
      return
    }

    let activeElement: HTMLElement | null = null
    const rows = root.querySelectorAll<HTMLElement>('[data-search-message-index]')
    rows.forEach((row) => {
      const messageIndex = Number(row.dataset.searchMessageIndex)
      if (!Number.isInteger(messageIndex)) {
        return
      }
      const message = messages[messageIndex]
      if (!message || (message.role !== 'user' && message.role !== 'assistant')) {
        return
      }
      const textNodes: Array<{ node: Text; start: number; end: number }> = []
      let textOffset = 0
      row.querySelectorAll<HTMLElement>('.md-body:not(.activity-thinking__body):not(.stream-thinking)').forEach((body) => {
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
        let node = walker.nextNode()
        while (node) {
          if (node.nodeValue) {
            const textNode = node as Text
            const nodeValue = textNode.nodeValue ?? ''
            const start = textOffset
            textOffset += nodeValue.length
            textNodes.push({ node: textNode, start, end: textOffset })
          }
          node = walker.nextNode()
        }
      })

      if (textNodes.length === 0) {
        return
      }
      const visibleText = textNodes.map((segment) => segment.node.nodeValue ?? '').join('')
      const matcher = createSearchRegExp(searchQuery, searchOptions)
      if (!matcher) {
        return
      }
      const rowMatches: Array<{ start: number; end: number; messageOccurrence: number }> = []
      let messageOccurrence = 0
      let match = matcher.exec(visibleText)
      while (match !== null) {
        rowMatches.push({
          start: match.index,
          end: match.index + match[0].length,
          messageOccurrence
        })
        messageOccurrence += 1
        if (match[0].length === 0) {
          matcher.lastIndex += 1
        }
        match = matcher.exec(visibleText)
      }

      for (const segment of textNodes) {
        const value = segment.node.nodeValue ?? ''
        const ranges = rowMatches
          .filter((match) => match.start < segment.end && match.end > segment.start)
          .sort((left, right) => left.start - right.start)
        if (ranges.length === 0) {
          continue
        }

        const fragment = document.createDocumentFragment()
        let cursor = 0
        for (const range of ranges) {
          const start = Math.max(0, range.start - segment.start)
          const end = Math.min(value.length, range.end - segment.start)
          if (end <= start || start < cursor) {
            continue
          }
          if (start > cursor) {
            fragment.append(value.slice(cursor, start))
          }
          const mark = document.createElement('mark')
          const isActive = activeSearchMatch?.messageIndex === messageIndex
            && activeSearchMatch.messageOccurrence === range.messageOccurrence
          mark.className = `search-hit${isActive ? ' is-active' : ''}`
          mark.dataset.searchOccurrence = String(range.messageOccurrence)
          mark.textContent = value.slice(start, end)
          fragment.append(mark)
          if (isActive) {
            activeElement = mark
          }
          cursor = end
        }
        if (cursor < value.length) {
          fragment.append(value.slice(cursor))
        }
        segment.node.parentNode?.replaceChild(fragment, segment.node)
      }
    })

    if (activeElement) {
      window.requestAnimationFrame(() => activeElement?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }))
    }
  }, [activeSearchMatch, messages, searchOptions, searchQuery, searchRevealRevision])

  return (
    <div
      className="transcript"
      role="log"
      aria-live="polite"
      ref={containerRef}
      onWheel={pauseAutoScroll}
      onTouchStart={pauseAutoScroll}
      onPointerDown={pauseAutoScroll}
      onClick={(event) => {
        const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-file-path]') : null
        const filePath = target?.dataset.filePath
        if (!filePath || !onOpenFileReference) {
          const elementTarget = event.target instanceof Element ? event.target : null
          const isSearchHit = elementTarget?.closest('mark.search-hit') !== null
          const isInteractiveTranscriptContent = elementTarget?.closest(
            'mark.search-hit, .image-part, pre, code, [data-file-path], button, a, input, textarea, select'
          ) !== null
          const isRenderedText = isPointInsideRenderedText(elementTarget, event.clientX, event.clientY)
          if (clearSearchOnBlankClick && !isSearchHit && !isInteractiveTranscriptContent && !isRenderedText) {
            onClearSearch?.()
          }
          return
        }
        event.preventDefault()
        onOpenFileReference({
          path: filePath,
          line: parsePositiveInteger(target.dataset.fileLine),
          column: parsePositiveInteger(target.dataset.fileColumn)
        })
      }}
      onKeyDown={(event) => {
        if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) {
          pauseAutoScroll()
        }
        if (event.key !== 'Enter' && event.key !== ' ') {
          return
        }
        const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-file-path]') : null
        const filePath = target?.dataset.filePath
        if (!filePath || !onOpenFileReference) {
          return
        }
        event.preventDefault()
        onOpenFileReference({
          path: filePath,
          line: parsePositiveInteger(target.dataset.fileLine),
          column: parsePositiveInteger(target.dataset.fileColumn)
        })
      }}
    >
      {rendered.map((block) => {
        if (block.kind === 'run') {
          const presentation = runPresentations.get(block.run.key)
            ?? buildTranscriptRunPresentation(block.run, false)
          const defaultExpanded = presentation.hasProcessContent
            && (block.run.key === activeRunKey || !presentation.hasFinalResponse)
          const expanded = presentation.hasProcessContent
            && (expandedRuns[block.run.key] ?? defaultExpanded)
          return (
            <TranscriptRunBlock
              key={block.run.key}
              run={block.run}
              presentation={presentation}
              isActive={block.run.key === activeRunKey}
              expanded={expanded}
              isRunning={isRunning}
              onToggle={() => {
                pauseAutoScrollForUserAction()
                setExpandedRuns((current) => ({ ...current, [block.run.key]: !expanded }))
              }}
              onUserToggle={pauseAutoScrollForUserAction}
              onOpenSubtask={onOpenSubtask}
              onRevertMessage={onRevertMessage}
              onForkMessage={onForkMessage}
              onSavePlan={onSavePlan}
              savingPlanMessageId={savingPlanMessageId}
              copyAssistantMessage={copyAssistantMessage}
              copiedMessageKey={copiedMessageKey}
              revertingMessageId={revertingMessageId}
              forkingMessageId={forkingMessageId}
            />
          )
        }

        return (
          <TranscriptMessageRow
            key={getMessageKey(block.entry)}
            entry={block.entry}
            isStreamingBubble={false}
            contentMode="all"
            isRunning={isRunning}
            onUserToggle={pauseAutoScrollForUserAction}
            onOpenSubtask={onOpenSubtask}
            onRevertMessage={onRevertMessage}
            onForkMessage={onForkMessage}
            onSavePlan={onSavePlan}
            savingPlanMessageId={savingPlanMessageId}
            revertingMessageId={revertingMessageId}
            forkingMessageId={forkingMessageId}
            copiedMessageKey={copiedMessageKey}
            copyAssistantMessage={copyAssistantMessage}
          />
        )
      })}
      {isRunning ? <div ref={runSpacerRef} className="transcript__run-spacer" aria-hidden="true" /> : null}
    </div>
  )
}
