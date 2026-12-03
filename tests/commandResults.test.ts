import { describe, expect, it } from 'vitest';
import { collectCommandResults } from '../src/shared/commandResults';
import { applyRunEventToTranscript } from '../src/shared/runTranscript';
import type { TranscriptMessage, TranscriptPartTool } from '../src/shared/protocol';
import { normalizeSessionMessages } from '../src/bridge/opencodeV2Adapter';
import { liveMessagesToTranscript } from '../src/bridge/parsers/exportToTranscript';
import { armServeStreamTurn, createServeStreamState, dispatchV2ServeEvent, type RunLifecycleAdapter } from '../src/webview/runLifecycle';

function tool(status: string, metadata: unknown = {}, extras: Record<string, unknown> = {}): TranscriptPartTool {
  return {
    type: 'tool', toolName: 'bash', status,
    raw: { part: { id: 'tool-1', messageID: 'msg-1', state: { status, input: { command: 'npm test' }, metadata, ...extras } } }
  };
}

function messages(part: TranscriptPartTool): TranscriptMessage[] {
  return [{ id: 'msg-1', role: 'assistant', parts: [part] }];
}

describe('process evidence in command results', () => {
  it('requires a structured exit code to claim success', () => {
    expect(collectCommandResults(messages(tool('completed', { exit: 0 })), false)[0]).toMatchObject({ status: 'passed', exitCode: 0 });
    expect(collectCommandResults(messages(tool('completed', { exit: 1 })), false)[0]).toMatchObject({ status: 'failed', exitCode: 1 });
    expect(collectCommandResults(messages(tool('completed', {}, { output: 'All tests passed! exit code 0' })), false)[0].status).toBe('unknown');
    expect(collectCommandResults(messages(tool('completed', { exit: '0' })), false)[0].status).toBe('unknown');
  });

  it('does not promote running, skipped, interrupted, or failed tools to success', () => {
    expect(collectCommandResults(messages(tool('running', { exit: 0 })), true)[0].status).toBe('running');
    expect(collectCommandResults(messages(tool('running')), false)[0].status).toBe('unknown');
    expect(collectCommandResults(messages(tool('pending')), true)[0].status).toBe('pending');
    expect(collectCommandResults(messages(tool('error', { exit: 0 }, { error: 'cancelled' })), false)[0].status).toBe('failed');
  });

  it('keeps separate invocations and ignores assistant claims and non-shell tools', () => {
    const content: TranscriptMessage[] = [
      { id: 'msg-1', role: 'assistant', parts: [{ type: 'text', text: 'npm test passed' }, { ...tool('completed'), toolName: 'read' }] },
      ...messages(tool('completed', { exit: 0 })),
      { id: 'msg-2', role: 'assistant', parts: [{ type: 'tool', toolName: 'bash', status: 'completed', raw: { id: 'tool-2', state: { input: { command: 'npm test' }, metadata: { exit: 1 } } } }] }
    ];
    expect(collectCommandResults(content, false).map((result) => result.status)).toEqual(['passed', 'failed']);
  });

  it('updates an invocation in place and bounds captured output', () => {
    let transcript = messages(tool('running'));
    transcript = applyRunEventToTranscript(transcript, { type: 'part', part: tool('completed', { exit: 2 }, { output: '\u001b[31mFAILED\u001b[0m\n' + 'x'.repeat(20_000) }) }, 0);
    const results = collectCommandResults(transcript, false);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ status: 'failed', exitCode: 2, outputTruncated: true });
    expect(results[0].output.startsWith('FAILED\n')).toBe(true);
    expect(results[0].output.length).toBe(12_000);
  });

  it('recovers evidence from native v2 history', () => {
    const normalized = normalizeSessionMessages([{
      id: 'assistant-1', type: 'assistant', time: { created: 1 },
      content: [{ type: 'tool', id: 'call-1', name: 'bash', state: { status: 'completed', input: { command: 'npm run check' }, metadata: { exit: 0 }, content: [{ type: 'text', text: 'Checks passed' }] } }]
    }], 'ses-1');
    expect(collectCommandResults(liveMessagesToTranscript(normalized), false)[0]).toMatchObject({ command: 'npm run check', status: 'passed', output: 'Checks passed' });
  });

  it('retains command input and process metadata across native v2 streaming events', () => {
    let transcript: TranscriptMessage[] = [{ role: 'assistant', parts: [] }];
    const adapter: RunLifecycleAdapter = {
      isCurrentRun: () => true,
      emit: (event) => { transcript = applyRunEventToTranscript(transcript, event, 0); },
      setPendingPermission() {}, setPendingQuestion() {}, requestServeJson: async <T>() => [] as T
    };
    const state = createServeStreamState();
    armServeStreamTurn(state);
    const emit = (type: string, data: Record<string, unknown>) => dispatchV2ServeEvent(adapter, 'run', 'ses-1', {
      type, data: { sessionID: 'ses-1', assistantMessageID: 'assistant-1', id: 'call-1', ...data }
    }, state);
    emit('session.tool.called', { name: 'bash', input: { command: 'npm test' } });
    emit('session.tool.success', { metadata: { exit: 1 }, content: [{ type: 'text', text: '1 failed' }] });
    expect(collectCommandResults(transcript, false)).toHaveLength(1);
    expect(collectCommandResults(transcript, false)[0]).toMatchObject({ command: 'npm test', status: 'failed', exitCode: 1, output: '1 failed' });
  });
});
