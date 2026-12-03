import { useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { CommandResults } from './CommandResults'
import { useI18n } from '../i18n'
import { formatTurnDuration, resolveTranscriptRunTiming, type TranscriptRun } from '../transcriptTurns'
import { buildTranscriptRunTimeline, type TranscriptRunPresentation } from './transcript/transcriptPresentation'
import { TranscriptMessageRow } from './TranscriptMessageRow'

export function TranscriptRunBlock({
  run,
  presentation,
  isActive,
  expanded,
  isRunning,
  onToggle,
  onUserToggle,
  onOpenSubtask,
  onRevertMessage,
  onForkMessage,
  onSavePlan,
  savingPlanMessageId,
  copyAssistantMessage,
  copiedMessageKey,
  revertingMessageId,
  forkingMessageId
}: {
  run: TranscriptRun
  presentation: TranscriptRunPresentation
  isActive: boolean
  expanded: boolean
  isRunning: boolean
  onToggle: () => void
  onUserToggle: () => void
  onOpenSubtask?: (subtask: { sessionId: string; title: string }) => void
  onRevertMessage?: (messageId: string) => void
  onForkMessage?: (messageId: string) => void
  onSavePlan?: (messageId: string) => void
  savingPlanMessageId: string | null
  copyAssistantMessage: (messageKey: string, text: string) => Promise<void>
  copiedMessageKey: string | null
  revertingMessageId: string | null
  forkingMessageId: string | null
}) {
  const { t } = useI18n()
  const fallbackStartedAtRef = useRef(Date.now())
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    if (!isActive) {
      return
    }
    const tick = () => setNow(Date.now())
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [isActive])

  const timing = resolveTranscriptRunTiming(run, {
    isActive,
    now,
    fallbackStartedAt: fallbackStartedAtRef.current
  })
  const { lastAssistantMessageIndex, hasProcessContent } = presentation
  const durationLabel = timing.elapsedMs === null ? null : formatTurnDuration(timing.elapsedMs)
  const title = isActive
    ? timing.elapsedMs !== null && timing.elapsedMs >= 1000
      ? t('Working for {duration}', { duration: durationLabel ?? '<1s' })
      : t('Working')
    : durationLabel
      ? t('Worked for {duration}', { duration: durationLabel })
      : t('Worked')
  const timeline = buildTranscriptRunTimeline(run, presentation)

  return (
    <section className={`assistant-turn${isActive ? ' assistant-turn--active' : ''}`} data-run-key={run.key}>
      <div className="turn-work">
        {hasProcessContent ? (
          <button
            type="button"
            className="turn-work__summary"
            onClick={onToggle}
            aria-expanded={expanded}
          >
            <span className="turn-work__title">{title}</span>
            <ChevronRight
              className={`turn-work__chevron${expanded ? ' is-expanded' : ''}`}
              size={12}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          </button>
        ) : (
          <div className="turn-work__summary turn-work__summary--static">
            <span className="turn-work__title">{title}</span>
          </div>
        )}
        <div className="turn-work__divider" aria-hidden="true" />
      </div>
      <div className="assistant-turn__timeline">
        {timeline.map((item, index) => {
          const itemVisible = item.kind === 'visible' || expanded
          const hasGapAfter = itemVisible && timeline
            .slice(index + 1)
            .some((candidate) => candidate.kind === 'visible' || expanded)
          const row = (
              <TranscriptMessageRow
                entry={item.entry}
                isStreamingBubble={isActive && item.entry.messageIndex === lastAssistantMessageIndex}
                contentMode={item.contentMode}
                finalResponseOverride={item.contentMode === 'final'}
                isRunning={isRunning}
                onUserToggle={onUserToggle}
                onOpenSubtask={onOpenSubtask}
                onRevertMessage={item.entry.message.role === 'user' ? onRevertMessage : undefined}
                onForkMessage={onForkMessage}
                onSavePlan={onSavePlan}
                savingPlanMessageId={savingPlanMessageId}
                revertingMessageId={revertingMessageId}
                forkingMessageId={forkingMessageId}
                copiedMessageKey={copiedMessageKey}
                copyAssistantMessage={copyAssistantMessage}
              />
          )
          if (item.kind === 'process') {
            return (
              <div
                key={item.key}
                className={`assistant-turn__process${expanded ? ' is-expanded' : ''}${hasGapAfter ? ' has-gap-after' : ''}`}
                aria-hidden={!expanded}
              >
                <div className="assistant-turn__process-inner">{row}</div>
              </div>
            )
          }
          return (
            <div key={item.key} className={`assistant-turn__visible${hasGapAfter ? ' has-gap-after' : ''}`}>
              {row}
            </div>
          )
        })}
      </div>
      <CommandResults messages={run.events.map((entry) => entry.message)} active={isActive} onToggle={onUserToggle} />
    </section>
  )
}
