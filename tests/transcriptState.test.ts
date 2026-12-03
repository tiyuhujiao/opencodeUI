import { describe, expect, it } from 'vitest';
import type { RunStreamEvent, SessionSummary, TranscriptMessage } from '../src/shared/protocol';
import {
  applyRunEventToTranscript,
  clearSettledRunStatus,
  compactTranscript,
  isFinalAssistantResponse,
  isTransientServeError,
  mergeLocalImageParts,
  mergeLocalMessageUsage,
  mergeLocalRunErrors,
  preserveContextUsage,
  upsertPendingSessionSummary
} from '../webview-ui/src/transcriptState';

describe('webview transcript state helpers', () => {
  it('recognizes recoverable serve failures after removing ANSI control sequences', () => {
    expect(isTransientServeError(
      'opencode serve 启动后退出（code=1）：\u001b[91m\u001b[1mError:\u001b[0m Unexpected error database is locked'
    )).toBe(true);
    expect(isTransientServeError('connect ECONNREFUSED 127.0.0.1:4096')).toBe(true);
  });

  it('does not classify ordinary product errors as transient serve failures', () => {
    expect(isTransientServeError('Model not found: cpa111/gpt-5.6-sol')).toBe(false);
    expect(isTransientServeError('当前会话正在运行，无法删除。')).toBe(false);
  });

  it('不会合并拥有不同 OpenCode ID 的连续同角色消息', () => {
    const compacted = compactTranscript([
      { id: 'msg_user_1', created: 100, role: 'user', parts: [{ type: 'text', text: 'first' }] },
      { id: 'msg_user_2', created: 200, role: 'user', parts: [{ type: 'text', text: 'second' }] }
    ]);

    expect(compacted).toHaveLength(2);
    expect(compacted.map((message) => message.id)).toEqual(['msg_user_1', 'msg_user_2']);
    expect(compacted.map((message) => message.created)).toEqual([100, 200]);
  });

  it('仍会合并同一消息 ID 的分片并保留历史锚点', () => {
    expect(compactTranscript([
      { id: 'msg_assistant_1', created: 100, role: 'assistant', parts: [{ type: 'text', text: 'hello' }] },
      {
        id: 'msg_assistant_1',
        completed: 4200,
        finish: 'stop',
        role: 'assistant',
        parts: [{ type: 'text', text: ' world' }]
      }
    ])).toEqual([
      {
        id: 'msg_assistant_1',
        created: 100,
        completed: 4200,
        finish: 'stop',
        role: 'assistant',
        parts: [{ type: 'text', text: 'hello' }, { type: 'text', text: ' world' }]
      }
    ]);
  });

  it('只把带正文的已完成 assistant 消息识别为最终回复', () => {
    expect(isFinalAssistantResponse({
      id: 'msg_without_finish',
      role: 'assistant',
      parts: [{ type: 'text', text: 'Unclassified intermediate text.' }]
    })).toBe(false);
    expect(isFinalAssistantResponse({
      id: 'msg_tool_step',
      finish: 'tool-calls',
      role: 'assistant',
      parts: [{ type: 'text', text: 'I will inspect this first.' }]
    })).toBe(false);
    expect(isFinalAssistantResponse({
      id: 'msg_reasoning',
      finish: 'stop',
      role: 'assistant',
      parts: [{ type: 'reasoning', text: 'internal reasoning' }]
    })).toBe(false);
    expect(isFinalAssistantResponse({
      id: 'msg_final',
      finish: 'stop',
      role: 'assistant',
      parts: [{ type: 'reasoning', text: 'done thinking' }, { type: 'text', text: 'final response' }]
    })).toBe(true);
  });

  it('keeps an existing session title when a new prompt starts inside that session', () => {
    const current: SessionSummary[] = [
      { id: 'session-1', title: 'Stable project summary', updated: '2026-06-08T10:00:00.000Z' }
    ];

    const next = upsertPendingSessionSummary(
      current,
      { id: 'session-1', title: 'Second prompt text should not flash', updated: '2026-06-08T10:05:00.000Z' },
      { startedNewSession: false }
    );

    expect(next).toBe(current);
    expect(next[0]?.title).toBe('Stable project summary');
  });

  it('adds a pending title while a brand-new session waits for the session list refresh', () => {
    const current: SessionSummary[] = [
      { id: 'session-1', title: 'Stable project summary', updated: '2026-06-08T10:00:00.000Z' }
    ];

    const next = upsertPendingSessionSummary(
      current,
      { id: 'session-2', title: 'Initial prompt title', updated: '2026-06-08T10:06:00.000Z' },
      { startedNewSession: true }
    );

    expect(next).not.toBe(current);
    expect(next[0]).toMatchObject({ id: 'session-2', title: 'Initial prompt title' });
  });
  it('追加文本增量并过滤低信号 step 事件', () => {
    const base: TranscriptMessage[] = [
      { role: 'user', parts: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', parts: [] }
    ];

    const textEvent: RunStreamEvent = { type: 'part', part: { type: 'text', text: 'hello' } };
    const stepEvent: RunStreamEvent = {
      type: 'part',
      part: {
        type: 'tool',
        toolName: 'status',
        status: 'running',
        raw: { type: 'step_start' }
      }
    };

    const streamed = applyRunEventToTranscript(base, textEvent, 1);
    expect(streamed[1]?.parts).toEqual([{ type: 'text', text: 'hello' }]);
    expect(applyRunEventToTranscript(streamed, stepEvent, 1)).toBe(streamed);
  });

  it('只合并同一 streamKey 的 Thinking，并立即分开展示不同摘要', () => {
    const base: TranscriptMessage[] = [
      { role: 'user', parts: [{ type: 'text', text: 'hello' }] },
      { role: 'assistant', parts: [] }
    ];

    const first = applyRunEventToTranscript(base, {
      type: 'part',
      part: { type: 'reasoning', text: '**分析', streamKey: 'msg-1:reasoning-1' }
    }, 1);
    const completedFirst = applyRunEventToTranscript(first, {
      type: 'part',
      part: { type: 'reasoning', text: '一**', streamKey: 'msg-1:reasoning-1' }
    }, 1);
    const second = applyRunEventToTranscript(completedFirst, {
      type: 'part',
      part: { type: 'reasoning', text: '**分析二**', streamKey: 'msg-1:reasoning-2' }
    }, 1);

    expect(second[1]?.parts).toEqual([
      { type: 'reasoning', text: '**分析一**', streamKey: 'msg-1:reasoning-1' },
      { type: 'reasoning', text: '**分析二**', streamKey: 'msg-1:reasoning-2' }
    ]);
  });

  it('把迟到的 keyed Thinking 增量追加回原 part，并保持其他 part 引用稳定', () => {
    const base: TranscriptMessage[] = [
      { role: 'assistant', parts: [] }
    ];
    const first = applyRunEventToTranscript(base, {
      type: 'part',
      part: { type: 'reasoning', text: '分析', streamKey: 'msg-1:reasoning-1' }
    }, 0);
    const second = applyRunEventToTranscript(first, {
      type: 'part',
      part: { type: 'reasoning', text: '计划', streamKey: 'msg-1:reasoning-2' }
    }, 0);
    const secondPart = second[0]?.parts[1];
    const lateFirstDelta = applyRunEventToTranscript(second, {
      type: 'part',
      part: { type: 'reasoning', text: '完成', streamKey: 'msg-1:reasoning-1' }
    }, 0);

    expect(lateFirstDelta[0]?.parts).toEqual([
      { type: 'reasoning', text: '分析完成', streamKey: 'msg-1:reasoning-1' },
      { type: 'reasoning', text: '计划', streamKey: 'msg-1:reasoning-2' }
    ]);
    expect(lateFirstDelta[0]?.parts[1]).toBe(secondPart);
  });

  it('保留无 streamKey 旧事件的相邻增量合并行为', () => {
    const base: TranscriptMessage[] = [{ role: 'assistant', parts: [] }];
    const first = applyRunEventToTranscript(base, {
      type: 'part',
      part: { type: 'reasoning', text: '旧事件' }
    }, 0);
    const second = applyRunEventToTranscript(first, {
      type: 'part',
      part: { type: 'reasoning', text: '增量' }
    }, 0);

    expect(second[0]?.parts).toEqual([{ type: 'reasoning', text: '旧事件增量' }]);
  });

  it('导出 transcript 未返回图片时保留本地用户图片 part', () => {
    const local: TranscriptMessage[] = [
      {
        role: 'user',
        parts: [
          { type: 'text', text: 'look' },
          { type: 'image', src: 'blob:image', alt: 'pasted' }
        ]
      }
    ];
    const exported: TranscriptMessage[] = [
      {
        role: 'user',
        parts: [{ type: 'text', text: 'look' }]
      }
    ];

    expect(mergeLocalImageParts(local, exported)[0]?.parts).toEqual(local[0]?.parts);
  });

  it('后台导出缺少 session.error 时仍把运行错误保留在对应会话轮次', () => {
    const local: TranscriptMessage[] = [
      { role: 'user', parts: [{ type: 'text', text: 'first' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'done' }] },
      { role: 'user', parts: [{ type: 'text', text: 'use cpa111' }] },
      {
        role: 'assistant',
        parts: [{ type: 'text', text: '\n\n运行错误：Model not found: cpa111/gpt-5.6-sol.' }]
      }
    ];
    const exported: TranscriptMessage[] = [
      { role: 'user', parts: [{ type: 'text', text: 'first' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'done' }] },
      { role: 'user', parts: [{ type: 'text', text: 'use cpa111' }] }
    ];

    const merged = mergeLocalRunErrors(local, exported);
    expect(merged).toHaveLength(4);
    expect(merged[3]).toEqual(local[3]);
    expect(mergeLocalRunErrors(local, merged)[3]?.parts).toHaveLength(1);
  });

  it('运行错误事件重复到达时不会重复追加同一条正文', () => {
    const base: TranscriptMessage[] = [
      { role: 'user', parts: [{ type: 'text', text: 'hello' }] },
      { role: 'assistant', parts: [] }
    ];
    const event: RunStreamEvent = { type: 'error', error: 'upstream unavailable' };

    const first = applyRunEventToTranscript(base, event, 1);
    const second = applyRunEventToTranscript(first, event, 1);

    expect(second[1]?.parts).toEqual([{ type: 'text', text: '\n\n运行错误：upstream unavailable' }]);
  });

  it('后续交互只清除已结束的运行图标，不吞掉普通状态消息', () => {
    expect(clearSettledRunStatus('Failed')).toBeNull();
    expect(clearSettledRunStatus('Completed')).toBeNull();
    expect(clearSettledRunStatus('Stopped')).toBeNull();
    expect(clearSettledRunStatus('Exported to result.md')).toBe('Exported to result.md');
  });

  it('updates the same task tool part instead of appending duplicate subtask rows', () => {
    const base: TranscriptMessage[] = [
      { role: 'user', parts: [{ type: 'text', text: 'analyze' }] },
      { role: 'assistant', parts: [] }
    ];

    const running: RunStreamEvent = {
      type: 'part',
      part: {
        type: 'tool',
        toolName: 'task',
        status: 'running',
        raw: {
          part: {
            id: 'task-part-1',
            type: 'tool',
            tool: 'task',
            state: {
              status: 'running',
              input: { description: 'Deep code quality analysis' },
              output: ''
            }
          }
        }
      }
    };
    const completed: RunStreamEvent = {
      type: 'part',
      part: {
        type: 'tool',
        toolName: 'task',
        status: 'completed',
        raw: {
          part: {
            id: 'task-part-1',
            type: 'tool',
            tool: 'task',
            state: {
              status: 'completed',
              input: { description: 'Deep code quality analysis' },
              output: 'finished'
            }
          }
        }
      }
    };

    const streamed = applyRunEventToTranscript(base, running, 1);
    const updated = applyRunEventToTranscript(streamed, completed, 1);

    expect(updated[1]?.parts).toHaveLength(1);
    expect(updated[1]?.parts[0]).toMatchObject({
      type: 'tool',
      toolName: 'task',
      status: 'completed'
    });
  });

  it('把实时 context 用量写入当前 assistant 消息且不改变正文', () => {
    const base: TranscriptMessage[] = [
      { role: 'user', parts: [{ type: 'text', text: 'hello' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'world' }] }
    ];

    const updated = applyRunEventToTranscript(base, {
      type: 'context.usage',
      usage: { usedTokens: 4096, model: 'cpa/gpt-5' }
    }, 1);

    expect(updated[1]).toEqual({
      role: 'assistant',
      parts: [{ type: 'text', text: 'world' }],
      contextUsage: { usedTokens: 4096, model: 'cpa/gpt-5' }
    });
  });

  it('新一轮的临时零值不会覆盖上一轮有效 context 用量', () => {
    const base: TranscriptMessage[] = [
      { role: 'assistant', parts: [], contextUsage: { usedTokens: 4096, model: 'cpa/gpt-5' } },
      { role: 'user', parts: [{ type: 'text', text: 'continue' }] },
      { role: 'assistant', parts: [] }
    ];

    const updated = applyRunEventToTranscript(base, {
      type: 'context.usage',
      usage: { usedTokens: 0, model: 'cpa/gpt-5' }
    }, 2);

    expect(updated[2]?.contextUsage).toEqual({ usedTokens: 4096, model: 'cpa/gpt-5' });
  });

  it('空会话仍允许以零值初始化 context 圆环', () => {
    expect(preserveContextUsage(undefined, { usedTokens: 0, model: 'cpa/gpt-5' }))
      .toEqual({ usedTokens: 0, model: 'cpa/gpt-5' });
  });
});

describe('live usage preservation during history export', () => {
  it('distributes a combined live ledger to matching native messages without using array positions', () => {
    const local: TranscriptMessage[] = [
      {
        role: 'assistant',
        parts: [{ type: 'text', text: 'live combined response' }],
        messageUsage: [
          { messageId: 'step-1', inputTokens: 100, outputTokens: 20, cost: 0.01 },
          { messageId: 'step-2', inputTokens: 200, outputTokens: 30, cost: 0.02 }
        ]
      }
    ];
    const exported: TranscriptMessage[] = [
      { id: 'user', role: 'user', parts: [] },
      { id: 'step-2', role: 'assistant', parts: [{ type: 'text', text: 'second' }] },
      { id: 'step-1', role: 'assistant', parts: [{ type: 'text', text: 'first' }] }
    ];

    const merged = mergeLocalMessageUsage(local, exported);
    expect(merged).toHaveLength(3);
    expect(merged[0]?.messageUsage).toBeUndefined();
    expect(merged[1]?.messageUsage).toEqual([local[0]?.messageUsage?.[1]]);
    expect(merged[2]?.messageUsage).toEqual([local[0]?.messageUsage?.[0]]);
    expect(merged[1]?.parts).toEqual(exported[1]?.parts);
  });

  it('uses explicit exported zero as authoritative while filling only missing fields', () => {
    const local: TranscriptMessage[] = [{
      role: 'assistant', parts: [],
      messageUsage: [{
        messageId: 'native', model: 'provider/model', inputTokens: 100,
        outputTokens: 20, cacheReadTokens: 40, cacheWriteTokens: 5, cost: 0.1
      }]
    }];
    const exported: TranscriptMessage[] = [{
      id: 'native', role: 'assistant', parts: [{ type: 'text', text: 'complete' }],
      messageUsage: [{ messageId: 'native', inputTokens: 120, outputTokens: 0, cost: 0 }]
    }];

    expect(mergeLocalMessageUsage(local, exported)[0]?.messageUsage).toEqual([{
      messageId: 'native', model: 'provider/model', inputTokens: 120,
      outputTokens: 0, cacheReadTokens: 40, cacheWriteTokens: 5, cost: 0
    }]);
  });

  it('does not revive reverted native ids or guess identity for an idless export', () => {
    const local: TranscriptMessage[] = [{
      role: 'assistant', parts: [],
      messageUsage: [
        { messageId: 'surviving', inputTokens: 10 },
        { messageId: 'reverted', inputTokens: 999, cost: 5 }
      ]
    }];
    const exported: TranscriptMessage[] = [
      { id: 'surviving', role: 'assistant', parts: [] },
      { role: 'assistant', parts: [{ type: 'text', text: 'no native id' }] }
    ];

    const merged = mergeLocalMessageUsage(local, exported);
    expect(merged.map((message) => message.id)).toEqual(['surviving', undefined]);
    expect(merged[0]?.messageUsage).toEqual([{ messageId: 'surviving', inputTokens: 10 }]);
    expect(merged[1]?.messageUsage).toBeUndefined();
    expect(mergeLocalMessageUsage(local, [])).toEqual([]);
  });

  it('can match an existing exported ledger id and never attaches assistant costs to users', () => {
    const local: TranscriptMessage[] = [
      {
        role: 'user', parts: [],
        messageUsage: [{ messageId: 'user-only', inputTokens: 999 }]
      },
      {
        role: 'assistant', parts: [],
        messageUsage: [{ messageId: 'native', inputTokens: 10, cost: 0.1 }]
      }
    ];
    const exported: TranscriptMessage[] = [
      { id: 'native', role: 'user', parts: [] },
      { role: 'assistant', parts: [], messageUsage: [{ messageId: 'native', outputTokens: 20 }] },
      { id: 'user-only', role: 'assistant', parts: [] }
    ];

    const merged = mergeLocalMessageUsage(local, exported);
    expect(merged[0]?.messageUsage).toBeUndefined();
    expect(merged[1]?.messageUsage).toEqual([{
      messageId: 'native', inputTokens: 10, cost: 0.1, outputTokens: 20
    }]);
    expect(merged[2]?.messageUsage).toBeUndefined();
  });

  it('deduplicates repeated ledger snapshots rather than adding their amounts', () => {
    const local: TranscriptMessage[] = [
      {
        id: 'native', role: 'assistant', parts: [],
        messageUsage: [{ messageId: 'native', inputTokens: 10, cost: 1 }]
      },
      {
        id: 'native', role: 'assistant', parts: [],
        messageUsage: [{ messageId: 'native', inputTokens: 15, cost: 0.5 }]
      }
    ];
    const exported: TranscriptMessage[] = [{
      id: 'native', role: 'assistant', parts: [],
      messageUsage: [
        { messageId: 'native', outputTokens: 20 },
        { messageId: 'native', outputTokens: 0 }
      ]
    }];

    const first = mergeLocalMessageUsage(local, exported);
    expect(first[0]?.messageUsage).toEqual([{
      messageId: 'native', inputTokens: 15, outputTokens: 0, cost: 0.5
    }]);
    expect(mergeLocalMessageUsage(local, first)).toEqual(first);
  });

  it('clones the output metadata without mutating either source', () => {
    const local: TranscriptMessage[] = [{
      id: 'native', role: 'assistant', parts: [],
      messageUsage: [{ messageId: 'native', inputTokens: 10, cost: 0.1 }]
    }];
    const exported: TranscriptMessage[] = [{
      id: 'native', role: 'assistant', parts: [{ type: 'text', text: 'complete' }],
      contextUsage: { usedTokens: 20, model: 'provider/model' },
      messageUsage: [{ messageId: 'native', outputTokens: 5 }]
    }];

    const merged = mergeLocalMessageUsage(local, exported);
    expect(merged).not.toBe(exported);
    expect(merged[0]).not.toBe(exported[0]);
    expect(merged[0]?.parts).not.toBe(exported[0]?.parts);
    expect(merged[0]?.contextUsage).not.toBe(exported[0]?.contextUsage);
    const usage = merged[0]?.messageUsage?.[0];
    if (!usage) {
      throw new Error('expected merged usage');
    }
    usage.inputTokens = 99;
    usage.outputTokens = 99;
    expect(local[0]?.messageUsage).toEqual([{ messageId: 'native', inputTokens: 10, cost: 0.1 }]);
    expect(exported[0]?.messageUsage).toEqual([{ messageId: 'native', outputTokens: 5 }]);
  });

  it('filters invalid amounts and leaves truly missing values unknown', () => {
    const local: TranscriptMessage[] = [{
      role: 'assistant', parts: [],
      messageUsage: [{ messageId: 'native', inputTokens: 10, cacheReadTokens: -1, cost: Number.NaN }]
    }];
    const exported: TranscriptMessage[] = [{
      id: 'native', role: 'assistant', parts: [],
      messageUsage: [{ messageId: 'native', outputTokens: Number.POSITIVE_INFINITY }]
    }];

    expect(mergeLocalMessageUsage(local, exported)[0]?.messageUsage).toEqual([{
      messageId: 'native', inputTokens: 10
    }]);
  });
});
