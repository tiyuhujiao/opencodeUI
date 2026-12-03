import { isFinalAssistantResponse } from '../../transcriptState'
import type { IndexedTranscriptMessage, TranscriptRun } from '../../transcriptTurns'
import { buildMessageRenderItems, compressVisibleParts, messageHasProcessContent, type MessageContentMode } from './TranscriptContent'

export type TranscriptRunPresentation = {
  finalResponseIndices: Set<number>
  lastAssistantMessageIndex: number
  hasFinalResponse: boolean
  hasProcessContent: boolean
}

export type TranscriptRunTimelineItem = {
  key: string
  kind: 'process' | 'visible'
  entry: IndexedTranscriptMessage
  contentMode: MessageContentMode
}

export function buildTranscriptRunPresentation(run: TranscriptRun, isActive: boolean): TranscriptRunPresentation {
  let lastAssistantMessageIndex = -1
  let lastUserMessageIndex = run.initialUser.messageIndex
  for (const entry of run.events) {
    if (entry.message.role === 'assistant') {
      lastAssistantMessageIndex = entry.messageIndex
    } else if (entry.message.role === 'user') {
      lastUserMessageIndex = entry.messageIndex
    }
  }

  let finalCandidate: IndexedTranscriptMessage | undefined
  for (let index = run.events.length - 1; index >= 0; index -= 1) {
    const entry = run.events[index]
    if (
      entry?.message.role === 'assistant'
      && entry.messageIndex > lastUserMessageIndex
      && (isActive ? entry.messageIndex === lastAssistantMessageIndex : isFinalAssistantResponse(entry.message))
    ) {
      finalCandidate = entry
      break
    }
  }
  const finalResponseIndices = new Set<number>()
  if (finalCandidate) {
    const visibleParts = compressVisibleParts(finalCandidate.message.parts.filter((part) => part.type !== 'unknown'))
    const items = buildMessageRenderItems(visibleParts, finalCandidate.messageIndex, true)
    if (items.some((item) => item.kind === 'part' && item.isFinalAnswer)) {
      finalResponseIndices.add(finalCandidate.messageIndex)
    }
  }
  const hasFinalResponse = finalResponseIndices.size > 0
  return {
    finalResponseIndices,
    lastAssistantMessageIndex,
    hasFinalResponse,
    hasProcessContent: run.events.some((entry) => entry.message.role !== 'user' &&
      messageHasProcessContent(entry, finalResponseIndices.has(entry.messageIndex))
    )
  }
}

export function buildTranscriptRunTimeline(
  run: TranscriptRun,
  presentation: TranscriptRunPresentation
): TranscriptRunTimelineItem[] {
  const items: TranscriptRunTimelineItem[] = []
  for (const entry of run.events) {
    if (entry.message.role === 'user') {
      items.push({
        key: `${getMessageKey(entry)}-queued-user`,
        kind: 'visible',
        entry,
        contentMode: 'all'
      })
      continue
    }

    const isFinal = presentation.finalResponseIndices.has(entry.messageIndex)
    if (messageHasProcessContent(entry, isFinal)) {
      items.push({
        key: `${getMessageKey(entry)}-process`,
        kind: 'process',
        entry,
        contentMode: isFinal ? 'process' : 'all'
      })
    }
    if (isFinal) {
      items.push({
        key: `${getMessageKey(entry)}-final`,
        kind: 'visible',
        entry,
        contentMode: 'final'
      })
    }
  }
  return items
}

export function getMessageKey(entry: IndexedTranscriptMessage): string {
  return `${entry.message.role}-${String(entry.messageIndex)}`
}
