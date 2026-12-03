import { Check, Copy, FileDown, GitFork, LoaderCircle, Undo2 } from 'lucide-react'
import { useI18n } from '../i18n'
import { isFinalAssistantResponse } from '../transcriptState'
import { isCompletedPlanSource } from '../../../src/shared/plans'
import type { IndexedTranscriptMessage } from '../transcriptTurns'
import { buildMessageRenderItems, compressVisibleParts, getAssistantCopyText, MessageContent, selectMessageRenderItems, type MessageContentMode } from './transcript/TranscriptContent'
import { getMessageKey } from './transcript/transcriptPresentation'

export type TranscriptMessageRowProps = {
  entry: IndexedTranscriptMessage
  isStreamingBubble: boolean
  contentMode: MessageContentMode
  finalResponseOverride?: boolean
  isRunning: boolean
  onUserToggle: () => void
  onOpenSubtask?: (subtask: { sessionId: string; title: string }) => void
  onRevertMessage?: (messageId: string) => void
  onForkMessage?: (messageId: string) => void
  onSavePlan?: (messageId: string) => void
  savingPlanMessageId: string | null
  revertingMessageId: string | null
  forkingMessageId: string | null
  copiedMessageKey: string | null
  copyAssistantMessage: (messageKey: string, text: string) => Promise<void>
}

export function TranscriptMessageRow({
  entry,
  isStreamingBubble,
  contentMode,
  finalResponseOverride,
  isRunning,
  onUserToggle,
  onOpenSubtask,
  onRevertMessage,
  onForkMessage,
  onSavePlan,
  savingPlanMessageId,
  revertingMessageId,
  forkingMessageId,
  copiedMessageKey,
  copyAssistantMessage
}: TranscriptMessageRowProps) {
  const { t } = useI18n()
  const { message, messageIndex } = entry
  const visibleParts = compressVisibleParts(message.parts.filter((part) => part.type !== 'unknown'))
  if (visibleParts.length === 0) {
    return null
  }

  const isFinalResponse = !isStreamingBubble
    && (finalResponseOverride ?? isFinalAssistantResponse(message))
  const renderItems = buildMessageRenderItems(visibleParts, messageIndex, isFinalResponse || contentMode !== 'all')
  const visibleItems = selectMessageRenderItems(renderItems, contentMode)
  if (visibleItems.length === 0) {
    return null
  }

  const currentActivityKey = isStreamingBubble && visibleItems[visibleItems.length - 1]?.kind === 'activity'
    ? visibleItems[visibleItems.length - 1]?.key
    : null
  const messageId = message.id
  const messageKey = getMessageKey(entry)
  const assistantCopyText = isFinalResponse && contentMode !== 'process' ? getAssistantCopyText(message.parts) : ''
  const canRevert = message.role === 'user' && Boolean(messageId && onRevertMessage)
  const canFork = isFinalResponse && contentMode !== 'process' && Boolean(messageId && onForkMessage)
  const canSavePlan = isFinalResponse && contentMode !== 'process'
    && isCompletedPlanSource(message) && Boolean(messageId && onSavePlan)
  const copied = copiedMessageKey === messageKey

  return (
    <div
      className={`msg-row msg-row--${message.role}`}
      data-search-message-index={messageIndex}
      {...(messageId ? { 'data-search-message-id': messageId } : {})}
    >
      <div className={`msg-stack msg-stack--${message.role}`}>
        <article className={`msg msg--${message.role}${isStreamingBubble ? ' is-streaming' : ''}`}>
          <MessageContent
            items={visibleItems}
            currentActivityKey={currentActivityKey}
            onUserToggle={onUserToggle}
            onOpenSubtask={onOpenSubtask}
          />
        </article>
        {canRevert || assistantCopyText || canFork || canSavePlan ? (
          <div className={`msg__actions msg__actions--${message.role}`}>
            {canRevert && messageId ? (
              <button
                type="button"
                className={`msg__action${revertingMessageId === messageId ? ' is-loading' : ''}`}
                onClick={() => {
                  onUserToggle()
                  onRevertMessage?.(messageId)
                }}
                disabled={isRunning || revertingMessageId !== null}
                aria-label={t('Undo to this message')}
                title={t('Undo to this message')}
                aria-busy={revertingMessageId === messageId}
              >
                {revertingMessageId === messageId
                  ? <LoaderCircle size={12} aria-hidden="true" />
                  : <Undo2 size={12} aria-hidden="true" />}
              </button>
            ) : null}
            {assistantCopyText ? (
              <button
                type="button"
                className={`msg__action${copied ? ' is-success' : ''}`}
                onClick={() => {
                  onUserToggle()
                  void copyAssistantMessage(messageKey, assistantCopyText)
                }}
                aria-label={t(copied ? 'Copied' : 'Copy response')}
                title={t(copied ? 'Copied' : 'Copy response')}
              >
                {copied
                  ? <Check size={12} aria-hidden="true" />
                  : <Copy size={12} aria-hidden="true" />}
              </button>
            ) : null}
            {canFork && messageId ? (
              <button
                type="button"
                className={`msg__action${forkingMessageId === messageId ? ' is-loading' : ''}`}
                onClick={() => {
                  onUserToggle()
                  onForkMessage?.(messageId)
                }}
                disabled={isRunning || forkingMessageId !== null}
                aria-label={t('Fork conversation')}
                title={t('Fork conversation')}
                aria-busy={forkingMessageId === messageId}
              >
                {forkingMessageId === messageId
                  ? <LoaderCircle size={12} aria-hidden="true" />
                  : <GitFork size={12} aria-hidden="true" />}
              </button>
            ) : null}
            {canSavePlan && messageId ? (
              <button
                type="button"
                className={`msg__action${savingPlanMessageId === messageId ? ' is-loading' : ''}`}
                onClick={() => {
                  onUserToggle()
                  onSavePlan?.(messageId)
                }}
                disabled={isRunning || savingPlanMessageId !== null}
                aria-label={t('Save as plan')}
                title={t('Save as plan')}
                aria-busy={savingPlanMessageId === messageId}
              >
                {savingPlanMessageId === messageId
                  ? <LoaderCircle size={12} aria-hidden="true" />
                  : <FileDown size={12} aria-hidden="true" />}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export { getMessageKey } from './transcript/transcriptPresentation'
