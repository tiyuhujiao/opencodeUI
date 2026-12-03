import { describe, expect, it } from 'vitest';
import { mergeMessageUsage, readMessageUsage } from '../src/shared/messageUsage';

describe('message usage evidence', () => {
  it('distinguishes missing usage from explicitly reported zero', () => {
    expect(readMessageUsage({ id: 'msg_1', tokens: {} })).toBeUndefined();
    expect(readMessageUsage({
      id: 'msg_1',
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
    })).toEqual({
      messageId: 'msg_1',
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cost: 0
    });
  });

  it('keeps cost-only and output-only reports without inventing input or cache values', () => {
    expect(readMessageUsage({ id: 'msg_cost', cost: 0.0123 })).toEqual({
      messageId: 'msg_cost',
      cost: 0.0123
    });
    expect(readMessageUsage({ id: 'msg_output', tokens: { output: 42 } })).toEqual({
      messageId: 'msg_output',
      outputTokens: 42
    });
  });

  it('ignores malformed, negative, and non-finite values', () => {
    for (const value of [undefined, null, -1, Number.NaN, Number.POSITIVE_INFINITY, '10', true]) {
      expect(readMessageUsage({
        id: 'msg_1',
        cost: value,
        tokens: { input: value, output: value, reasoning: value, cache: { read: value, write: value } }
      })).toBeUndefined();
    }
    expect(readMessageUsage({
      id: 'msg_1',
      cost: -1,
      tokens: { input: Number.NaN, output: 0, cache: { read: -10, write: 2 } }
    })).toEqual({ messageId: 'msg_1', outputTokens: 0, cacheWriteTokens: 2 });
  });

  it('requires a stable non-empty message id and rejects non-record inputs', () => {
    for (const value of [null, [], 'usage', { cost: 1 }, { id: ' ', cost: 1 }]) {
      expect(readMessageUsage(value)).toBeUndefined();
    }
    expect(readMessageUsage({ cost: 1 }, ' msg_1 ')).toEqual({
      messageId: 'msg_1',
      cost: 1
    });
    expect(readMessageUsage({ id: 'event_1', cost: 1 }, ' ')).toBeUndefined();
  });

  it('reads the v1 metadata assistant shape and the v2 model shape consistently', () => {
    const details = {
      cost: 0.04,
      tokens: { input: 10, output: 3, reasoning: 2, cache: { read: 5, write: 1 } }
    };
    const legacy = readMessageUsage({
      id: 'msg_1',
      metadata: { assistant: { ...details, providerID: 'openai', modelID: 'gpt-5' } }
    });
    const native = readMessageUsage(details, 'msg_1', { providerID: 'openai', id: 'gpt-5' });
    expect(native).toEqual(legacy);
    expect(native).toEqual({
      messageId: 'msg_1',
      model: 'openai/gpt-5',
      inputTokens: 10,
      outputTokens: 3,
      reasoningTokens: 2,
      cacheReadTokens: 5,
      cacheWriteTokens: 1,
      cost: 0.04
    });
  });

  it('retains top-level cost when legacy tokens are nested in assistant metadata', () => {
    expect(readMessageUsage({
      id: 'msg_1',
      cost: 0,
      metadata: { assistant: { tokens: { output: 2 } } }
    })).toEqual({
      messageId: 'msg_1',
      outputTokens: 2,
      cost: 0
    });
  });

  it('replaces duplicate and retried message samples, including authoritative zero', () => {
    const previous = [
      { messageId: 'msg_1', inputTokens: 100, outputTokens: 20, cost: 0.02 },
      { messageId: 'msg_2', inputTokens: 200 }
    ];
    expect(mergeMessageUsage(previous, [
      { messageId: 'msg_1', inputTokens: 40, outputTokens: 0, cost: 0 },
      { messageId: 'msg_1', inputTokens: 40, outputTokens: 0, cost: 0 }
    ])).toEqual([
      { messageId: 'msg_1', inputTokens: 40, outputTokens: 0, cost: 0 },
      { messageId: 'msg_2', inputTokens: 200 }
    ]);
    expect(previous[0]).toEqual({
      messageId: 'msg_1',
      inputTokens: 100,
      outputTokens: 20,
      cost: 0.02
    });
  });

  it('preserves known fields when a later message snapshot is sparse', () => {
    const previous = [{ messageId: 'msg_1', model: 'openai/gpt-5', inputTokens: 20, cost: 0.02 }];
    const result = mergeMessageUsage(previous, [{
      messageId: 'msg_1',
      outputTokens: 4,
      cost: undefined
    }]);
    expect(result).toEqual([{
      messageId: 'msg_1',
      model: 'openai/gpt-5',
      inputTokens: 20,
      outputTokens: 4,
      cost: 0.02
    }]);
    expect(result).not.toBe(previous);
    expect(result[0]).not.toBe(previous[0]);
  });

  it('does not attribute old input, cache, or cost to a different model on the same message id', () => {
    const previous = [{
      messageId: 'msg_1',
      model: 'openai/old',
      inputTokens: 100,
      outputTokens: 20,
      reasoningTokens: 5,
      cacheReadTokens: 10,
      cacheWriteTokens: 2,
      cost: 0.04
    }];
    const incoming = [{ messageId: 'msg_1', model: 'openai/new', outputTokens: 3 }];
    const result = mergeMessageUsage(previous, incoming);
    expect(result).toEqual([{
      messageId: 'msg_1',
      model: 'openai/new',
      outputTokens: 3
    }]);
    expect(previous[0]).toEqual({
      messageId: 'msg_1',
      model: 'openai/old',
      inputTokens: 100,
      outputTokens: 20,
      reasoningTokens: 5,
      cacheReadTokens: 10,
      cacheWriteTokens: 2,
      cost: 0.04
    });
    expect(incoming).toEqual([{ messageId: 'msg_1', model: 'openai/new', outputTokens: 3 }]);
    expect(result[0]).not.toBe(previous[0]);
    expect(result[0]).not.toBe(incoming[0]);
  });

  it('retains sparse fields when a reported model remains unchanged', () => {
    const previous = [{ messageId: 'msg_1', model: 'openai/gpt-5', inputTokens: 20, cost: 0.02 }];
    expect(mergeMessageUsage(previous, [{
      messageId: 'msg_1',
      model: 'openai/gpt-5',
      outputTokens: 4
    }])).toEqual([{
      messageId: 'msg_1',
      model: 'openai/gpt-5',
      inputTokens: 20,
      outputTokens: 4,
      cost: 0.02
    }]);
    expect(previous).toEqual([{
      messageId: 'msg_1', model: 'openai/gpt-5', inputTokens: 20, cost: 0.02
    }]);
  });

  it('retains existing numeric evidence when the model is first supplied later', () => {
    const previous = [{ messageId: 'msg_1', inputTokens: 20, cost: 0.02 }];
    const result = mergeMessageUsage(previous, [{
      messageId: 'msg_1',
      model: 'openai/gpt-5',
      outputTokens: 4
    }]);
    expect(result).toEqual([{
      messageId: 'msg_1',
      model: 'openai/gpt-5',
      inputTokens: 20,
      outputTokens: 4,
      cost: 0.02
    }]);
    expect(previous).toEqual([{ messageId: 'msg_1', inputTokens: 20, cost: 0.02 }]);
    expect(result[0]).not.toBe(previous[0]);
  });

  it('sanitizes merge fields and preserves identity-only unknown samples', () => {
    expect(mergeMessageUsage(undefined, [
      { messageId: ' ', cost: 1 },
      { messageId: 'msg_1', cost: -1, inputTokens: Number.NaN },
      { messageId: 'msg_2', model: 'openai/gpt-5', cost: 0 },
      { messageId: 'msg_2', cost: Number.POSITIVE_INFINITY }
    ])).toEqual([
      { messageId: 'msg_1' },
      { messageId: 'msg_2', model: 'openai/gpt-5', cost: 0 }
    ]);
  });
});
