import type { IndexedTranscriptMessage } from '../../transcriptTurns'
import type { TranscriptPart } from '../../../../src/shared/protocol'
import { compressVisibleParts, type ActivityEntry, type MessageRenderItem } from './ActivityContent'

export type MessageContentMode = 'all' | 'process' | 'final'

export function messageHasProcessContent(entry: IndexedTranscriptMessage, hasFinalAnswer: boolean): boolean {
  const visibleParts = compressVisibleParts(entry.message.parts.filter((part) => part.type !== 'unknown'))
  const items = buildMessageRenderItems(visibleParts, entry.messageIndex, hasFinalAnswer)
  return selectMessageRenderItems(items, hasFinalAnswer ? 'process' : 'all').length > 0
}

export function getAssistantCopyText(parts: TranscriptPart[]): string {
  return parts
    .filter((part): part is Extract<TranscriptPart, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join('\n\n')
}

export async function writeClipboardText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.append(textarea)
  textarea.select()
  try {
    if (!document.execCommand('copy')) {
      throw new Error('Clipboard copy was rejected.')
    }
  } finally {
    textarea.remove()
  }
}

export function parseCssPixels(value: string): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export function parsePositiveInteger(value: string | undefined): number | undefined {
  if (!value) {
    return undefined
  }
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

export function selectMessageRenderItems(items: MessageRenderItem[], mode: MessageContentMode): MessageRenderItem[] {
  if (mode === 'all') {
    return items
  }
  const finalAnswerIndex = items.findIndex((item) => item.kind === 'part' && item.isFinalAnswer)
  if (finalAnswerIndex < 0) {
    return mode === 'process' ? items : []
  }
  return mode === 'process' ? items.slice(0, finalAnswerIndex) : items.slice(finalAnswerIndex)
}

export function buildMessageRenderItems(parts: TranscriptPart[], messageIndex: number, markFinalAnswer: boolean): MessageRenderItem[] {
  const items: MessageRenderItem[] = []
  let activityEntries: ActivityEntry[] = []
  let activityIndex = 0

  const flushActivity = () => {
    if (activityEntries.length === 0) {
      return
    }
    items.push({
      kind: 'activity',
      key: `${String(messageIndex)}-activity-${String(activityIndex)}`,
      entries: activityEntries
    })
    activityEntries = []
    activityIndex += 1
  }

  parts.forEach((part, partIndex) => {
    const key = getPartRenderKey(part, messageIndex, partIndex)
    if (part.type === 'tool') {
      if (part.toolName === 'status') {
        return
      }
      if (part.toolName === 'todowrite') {
        return
      }
    }

    if (part.type === 'reasoning' || part.type === 'tool') {
      activityEntries.push({ key, part })
      return
    }

    flushActivity()
    items.push({ kind: 'part', key, part })
  })

  flushActivity()
  return markFinalAnswer ? markFinalAnswerItem(items) : items
}

function getPartRenderKey(part: TranscriptPart, messageIndex: number, partIndex: number): string {
  if ((part.type === 'text' || part.type === 'reasoning') && part.streamKey) {
    return `${String(messageIndex)}-${part.type}-${part.streamKey}`
  }
  return `${String(messageIndex)}-${String(partIndex)}`
}

function markFinalAnswerItem(items: MessageRenderItem[]): MessageRenderItem[] {
  let finalTextIndex = -1
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (item.kind === 'part' && item.part.type === 'text') {
      finalTextIndex = index
      break
    }
  }

  if (finalTextIndex < 0) {
    return items
  }

  const hasLaterActivity = items.slice(finalTextIndex + 1).some((item) => item.kind === 'activity')
  if (hasLaterActivity) {
    return items
  }

  const next = [...items]
  const finalItem = next[finalTextIndex]
  if (finalItem.kind === 'part') {
    next[finalTextIndex] = { ...finalItem, isFinalAnswer: true }
  }
  return next
}

export { ActivityBlock, MessageContent, compressVisibleParts, extractSubtaskSessionId, getActivitySummary, isPointInsideRenderedText, type ActivityEntry, type MessageRenderItem } from './ActivityContent'
