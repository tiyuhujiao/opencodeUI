import type { MessageUsage, ModelSummary, TranscriptMessage } from '../../src/shared/protocol'
import { mergeMessageUsage } from '../../src/shared/messageUsage'

const USAGE_FIELDS = [
  'inputTokens',
  'outputTokens',
  'reasoningTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
  'cost'
] as const

type UsageField = typeof USAGE_FIELDS[number]

export type UsageTotal = {
  value: number | null
  known: number
  total: number
}

export type UsageSummary = {
  samples: number
} & Record<UsageField, UsageTotal>

export type UsageContext = {
  usedTokens: number | null
  contextWindow: number | null
  model: string | null
}

export function summarizeUsage(messages: TranscriptMessage[]): UsageSummary {
  const collected: MessageUsage[] = []
  const unknownMessageIds = new Set<string>()
  let unknownMessages = 0

  for (const message of messages) {
    if (message.role !== 'assistant') {
      continue
    }

    const incoming = mergeMessageUsage(undefined, message.messageUsage ?? [])
    if (incoming.length > 0) {
      for (const sample of incoming) {
        collected.push(sample)
      }
    } else if (message.id?.trim()) {
      unknownMessageIds.add(message.id.trim())
    } else {
      unknownMessages += 1
    }
  }

  const samples = mergeMessageUsage(undefined, collected)
  const sampleIds = new Set(samples.map((sample) => sample.messageId))
  for (const id of unknownMessageIds) {
    if (!sampleIds.has(id)) {
      unknownMessages += 1
    }
  }
  const total = samples.length + unknownMessages

  const totals = Object.fromEntries(USAGE_FIELDS.map((field) => {
    let value = 0
    let known = 0
    for (const sample of samples) {
      const amount = sample[field]
      if (amount === undefined) {
        continue
      }
      known += 1
      value += amount
    }
    return [field, {
      value: known > 0 && Number.isFinite(value) ? value : null,
      known,
      total
    }]
  })) as Record<UsageField, UsageTotal>

  return { samples: total, ...totals }
}

export function getLatestTurnMessages(messages: TranscriptMessage[]): TranscriptMessage[] {
  let start = messages.length - 1
  while (start >= 0 && messages[start]?.role !== 'user') {
    start -= 1
  }
  if (start < 0) {
    return messages
  }
  while (start > 0 && messages[start - 1]?.role === 'user') {
    start -= 1
  }
  return messages.slice(start)
}

export function getLatestContextUsage(
  messages: TranscriptMessage[],
  models: ModelSummary[],
  selectedModel?: string
): UsageContext {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') {
      continue
    }

    const entries = mergeMessageUsage(undefined, message.messageUsage ?? [])
    const latest = entries[entries.length - 1]
    const legacy = message.contextUsage
    if (latest) {
      const model = latest.model?.trim() || null
      const input = latest.inputTokens
      const cacheRead = latest.cacheReadTokens
      const usedTokens = input !== undefined && cacheRead !== undefined
        ? input + cacheRead
        : null
      return {
        usedTokens: usedTokens !== null && Number.isFinite(usedTokens) ? usedTokens : null,
        contextWindow: resolveContextWindow(model, models),
        model
      }
    }
    if (legacy) {
      const model = legacy.model?.trim() || null
      return {
        usedTokens: isNonNegativeFinite(legacy.usedTokens) ? legacy.usedTokens : null,
        contextWindow: resolveContextWindow(model, models),
        model
      }
    }
  }

  const model = selectedModel?.trim() || null
  return { usedTokens: null, contextWindow: resolveContextWindow(model, models), model }
}

function resolveContextWindow(model: string | null, models: ModelSummary[]): number | null {
  const capacity = models.find((entry) => entry.name === model)?.contextWindow
  return isNonNegativeFinite(capacity) && capacity > 0 ? capacity : null
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}
