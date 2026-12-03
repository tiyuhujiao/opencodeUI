import { describe, expect, it } from 'vitest';
import type { MessageUsage, ModelSummary, TranscriptMessage } from '../src/shared/protocol';
import {
  getLatestContextUsage,
  getLatestTurnMessages,
  summarizeUsage
} from '../webview-ui/src/usageSummary';

const assistant = (id: string, messageUsage?: MessageUsage[]): TranscriptMessage => ({
  id, role: 'assistant', parts: [], ...(messageUsage ? { messageUsage } : {})
});
const user = (id: string): TranscriptMessage => ({ id, role: 'user', parts: [] });

describe('usage summaries', () => {
  it('sums each distinct assistant message across multiple steps and turns', () => {
    const messages: TranscriptMessage[] = [
      user('user-1'),
      assistant('step-1', [{
        messageId: 'step-1', inputTokens: 100, outputTokens: 30,
        reasoningTokens: 10, cacheReadTokens: 25, cacheWriteTokens: 0, cost: 0.05
      }]),
      assistant('step-2', [{
        messageId: 'step-2', inputTokens: 80, outputTokens: 20,
        reasoningTokens: 5, cacheReadTokens: 40, cacheWriteTokens: 2, cost: 0.1
      }]),
      user('user-2'),
      assistant('step-3', [{
        messageId: 'step-3', inputTokens: 70, outputTokens: 10,
        reasoningTokens: 0, cacheReadTokens: 50, cacheWriteTokens: 4, cost: 0.15
      }])
    ];

    const session = summarizeUsage(messages);
    expect(session.samples).toBe(3);
    expect(session.inputTokens).toEqual({ value: 250, known: 3, total: 3 });
    expect(session.outputTokens).toEqual({ value: 60, known: 3, total: 3 });
    expect(session.reasoningTokens).toEqual({ value: 15, known: 3, total: 3 });
    expect(session.cacheReadTokens).toEqual({ value: 115, known: 3, total: 3 });
    expect(session.cacheWriteTokens).toEqual({ value: 6, known: 3, total: 3 });
    expect(session.cost.value).toBeCloseTo(0.3);
    expect(summarizeUsage(getLatestTurnMessages(messages)).inputTokens).toEqual({
      value: 70, known: 1, total: 1
    });
  });

  it('replaces repeated message ids without double counting and retains sparse fields', () => {
    const summary = summarizeUsage([
      assistant('local', [{ messageId: 'native-1', inputTokens: 100, outputTokens: 20, cost: 0.5 }]),
      assistant('native-1', [{ messageId: 'native-1', inputTokens: 120, cost: 0.2 }]),
      assistant('native-1', [{ messageId: 'native-1', outputTokens: 0, cost: 0 }])
    ]);

    expect(summary.samples).toBe(1);
    expect(summary.inputTokens).toEqual({ value: 120, known: 1, total: 1 });
    expect(summary.outputTokens).toEqual({ value: 0, known: 1, total: 1 });
    expect(summary.cost).toEqual({ value: 0, known: 1, total: 1 });
  });

  it('distinguishes explicit zero, partial totals, and missing data', () => {
    const summary = summarizeUsage([
      assistant('known', [{ messageId: 'known', inputTokens: 0, cacheReadTokens: 0, cost: 0 }]),
      assistant('partial', [{ messageId: 'partial', inputTokens: 10 }]),
      assistant('missing')
    ]);

    expect(summary.samples).toBe(3);
    expect(summary.inputTokens).toEqual({ value: 10, known: 2, total: 3 });
    expect(summary.cacheReadTokens).toEqual({ value: 0, known: 1, total: 3 });
    expect(summary.cost).toEqual({ value: 0, known: 1, total: 3 });
    expect(summary.outputTokens).toEqual({ value: null, known: 0, total: 3 });
  });

  it('deduplicates unknown native ids and does not count them again once data arrives', () => {
    const summary = summarizeUsage([
      assistant('known-later'),
      assistant('known-later', [{ messageId: 'known-later', inputTokens: 10 }]),
      assistant('missing'),
      assistant('missing'),
      { role: 'assistant', parts: [] },
      { role: 'assistant', parts: [] }
    ]);

    expect(summary.samples).toBe(4);
    expect(summary.inputTokens).toEqual({ value: 10, known: 1, total: 4 });
  });

  it('ignores invalid amounts and non-assistant usage while preserving earlier evidence', () => {
    const summary = summarizeUsage([
      { ...user('user'), messageUsage: [{ messageId: 'not-a-charge', inputTokens: 999 }] },
      assistant('sample', [{ messageId: 'sample', inputTokens: 10, cost: 0.1 }]),
      assistant('sample', [{
        messageId: 'sample', inputTokens: Number.NaN, outputTokens: -1,
        cacheReadTokens: Number.POSITIVE_INFINITY, cost: -5
      }]),
      assistant('identity-only', [{ messageId: 'identity-only', model: 'provider/model' }])
    ]);

    expect(summary.samples).toBe(2);
    expect(summary.inputTokens).toEqual({ value: 10, known: 1, total: 2 });
    expect(summary.outputTokens).toEqual({ value: null, known: 0, total: 2 });
    expect(summary.cost).toEqual({ value: 0.1, known: 1, total: 2 });
  });

  it('does not treat context occupancy as another message charge', () => {
    const summary = summarizeUsage([
      { ...assistant('legacy'), contextUsage: { usedTokens: 1000, model: 'provider/model' } },
      { ...assistant('next'), contextUsage: { usedTokens: 1000, model: 'provider/model' } }
    ]);

    expect(summary.inputTokens).toEqual({ value: null, known: 0, total: 2 });
    expect(summary.cost).toEqual({ value: null, known: 0, total: 2 });
  });

  it('keeps empty summaries unknown and prevents non-finite aggregate totals', () => {
    expect(summarizeUsage([])).toEqual({
      samples: 0,
      inputTokens: { value: null, known: 0, total: 0 },
      outputTokens: { value: null, known: 0, total: 0 },
      reasoningTokens: { value: null, known: 0, total: 0 },
      cacheReadTokens: { value: null, known: 0, total: 0 },
      cacheWriteTokens: { value: null, known: 0, total: 0 },
      cost: { value: null, known: 0, total: 0 }
    });
    expect(summarizeUsage([
      assistant('one', [{ messageId: 'one', inputTokens: Number.MAX_VALUE }]),
      assistant('two', [{ messageId: 'two', inputTokens: Number.MAX_VALUE }])
    ]).inputTokens.value).toBeNull();
  });
});

describe('latest usage turn', () => {
  it('keeps consecutive queued users and their assistant steps in the latest turn', () => {
    const messages = [
      user('old'), assistant('old-answer'),
      user('queue-1'), user('queue-2'), user('queue-3'),
      assistant('step-1'), assistant('step-2')
    ];

    expect(getLatestTurnMessages(messages).map((message) => message.id)).toEqual([
      'queue-1', 'queue-2', 'queue-3', 'step-1', 'step-2'
    ]);
  });

  it('handles an empty transcript, a pending turn, and history without user messages', () => {
    expect(getLatestTurnMessages([])).toEqual([]);
    expect(getLatestTurnMessages([
      user('old'), assistant('old-answer'), user('pending')
    ]).map((message) => message.id)).toEqual(['pending']);
    const orphan = [assistant('orphan')];
    expect(getLatestTurnMessages(orphan)).toBe(orphan);
  });
});

describe('latest context usage', () => {
  const models: ModelSummary[] = [
    { name: 'provider/old', contextWindow: 100_000 },
    { name: 'provider/new', contextWindow: 200_000 }
  ];

  it('uses actual message model capacity instead of the newly selected model', () => {
    expect(getLatestContextUsage([
      assistant('message', [{
        messageId: 'message', model: 'provider/old', inputTokens: 100, cacheReadTokens: 25
      }])
    ], models, 'provider/new')).toEqual({
      usedTokens: 125, contextWindow: 100_000, model: 'provider/old'
    });
  });

  it('keeps the window unknown when the actual historical model is missing', () => {
    expect(getLatestContextUsage([
      assistant('message', [{
        messageId: 'message', model: 'missing/model', inputTokens: 100, cacheReadTokens: 0
      }])
    ], models, 'provider/new')).toEqual({
      usedTokens: 100, contextWindow: null, model: 'missing/model'
    });
  });

  it('does not turn missing counters into zero or copy the previous context into new usage', () => {
    expect(getLatestContextUsage([
      {
        ...assistant('message', [{ messageId: 'message', model: 'provider/new', inputTokens: 10 }]),
        contextUsage: { usedTokens: 5000, model: 'provider/old' }
      }
    ], models)).toEqual({
      usedTokens: null, contextWindow: 200_000, model: 'provider/new'
    });
  });

  it('keeps a new sample model unknown even when legacy context retains the previous model', () => {
    expect(getLatestContextUsage([
      {
        ...assistant('message', [{
          messageId: 'message', inputTokens: 100, cacheReadTokens: 25
        }]),
        contextUsage: { usedTokens: 5000, model: 'provider/old' }
      }
    ], models, 'provider/new')).toEqual({
      usedTokens: 125, contextWindow: null, model: null
    });
  });

  it('selects the last assistant sample and retains a legitimate zero', () => {
    expect(getLatestContextUsage([
      assistant('message', [
        { messageId: 'step-1', model: 'provider/old', inputTokens: 100, cacheReadTokens: 25 },
        { messageId: 'step-2', model: 'provider/new', inputTokens: 0, cacheReadTokens: 0 }
      ]),
      user('pending')
    ], models)).toEqual({
      usedTokens: 0, contextWindow: 200_000, model: 'provider/new'
    });
  });

  it('supports legacy occupancy but never replaces an unknown model with selection', () => {
    expect(getLatestContextUsage([
      { ...assistant('legacy'), contextUsage: { usedTokens: 150, model: 'provider/old' } }
    ], models, 'provider/new')).toEqual({
      usedTokens: 150, contextWindow: 100_000, model: 'provider/old'
    });
    expect(getLatestContextUsage([
      { ...assistant('legacy'), contextUsage: { usedTokens: 150 } }
    ], models, 'provider/new')).toEqual({
      usedTokens: 150, contextWindow: null, model: null
    });
  });

  it('shows the selected model window without inventing initial usage', () => {
    expect(getLatestContextUsage([], models, 'provider/new')).toEqual({
      usedTokens: null, contextWindow: 200_000, model: 'provider/new'
    });
    expect(getLatestContextUsage([], [])).toEqual({
      usedTokens: null, contextWindow: null, model: null
    });
  });

  it('keeps malformed usage and model capacities unknown', () => {
    expect(getLatestContextUsage([
      { ...assistant('legacy'), contextUsage: { usedTokens: -1, model: 'invalid' } }
    ], [{ name: 'invalid', contextWindow: Number.POSITIVE_INFINITY }])).toEqual({
      usedTokens: null, contextWindow: null, model: 'invalid'
    });
  });
});
