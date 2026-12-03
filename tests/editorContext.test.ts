import { describe, expect, it } from 'vitest';
import { EDITOR_CONTEXT_MAX_CHARS, formatEditorContext, type EditorContextSnapshot } from '../src/shared/editorContext';
import { isExtensionResponseMessage, isWebviewRequestMessage } from '../src/shared/protocol';
import { appendEditorDraft, persistEditorDraft, readEditorDraft } from '../webview-ui/src/editorDraft';
import type { VsCodeApi } from '../webview-ui/src/vscodeApi';

const snapshot: EditorContextSnapshot = {
  path: 'E:\\项目\\src\\index.ts', language: 'typescript', text: 'const value = `hello`;',
  startLine: 8, startColumn: 3, endLine: 8, endColumn: 25, unsaved: true,
  diagnostics: [{ severity: 'error', line: 8, column: 3, message: 'Type mismatch', source: 'ts', code: '2322' }]
};

describe('editor context snapshots', () => {
  it('preserves exact text, location, unsaved state, and diagnostic attribution', () => {
    const context = formatEditorContext(snapshot);
    expect(context).toContain(snapshot.path);
    expect(context).toContain('Range: 8:3-8:25');
    expect(context).toContain('unsaved changes');
    expect(context).toContain(snapshot.text);
    expect(context).toContain('error 8:3 [ts 2322]: Type mismatch');
  });

  it('keeps embedded Markdown fences inside the code excerpt', () => {
    const context = formatEditorContext({ ...snapshot, text: '```ts\nconst a = 1\n```' });
    expect(context).toContain('````typescript\n```ts\nconst a = 1\n```\n````');
  });

  it('bounds excerpts and diagnostics and explicitly marks omitted content', () => {
    const context = formatEditorContext({ ...snapshot, text: 'x'.repeat(100_000), diagnostics: Array(100).fill(snapshot.diagnostics[0]) });
    expect(context.length).toBeLessThanOrEqual(EDITOR_CONTEXT_MAX_CHARS);
    expect(context).toContain('[Code excerpt truncated.]');
    expect(context).toContain('[80 additional diagnostics omitted.]');
  });

  it('validates actions and context size at the webview boundary', () => {
    const message = { type: 'composer.draft', requestId: 'draft-1', ok: true, payload: { action: 'fix', context: 'error' } };
    expect(isExtensionResponseMessage(message)).toBe(true);
    expect(isExtensionResponseMessage({ ...message, payload: { ...message.payload, action: 'execute' } })).toBe(false);
    expect(isExtensionResponseMessage({ ...message, payload: { ...message.payload, context: 'x'.repeat(EDITOR_CONTEXT_MAX_CHARS + 1) } })).toBe(false);
    expect(isWebviewRequestMessage({ type: 'composer.draft.ack', requestId: 'draft-1' })).toBe(true);
    expect(isWebviewRequestMessage({ type: 'composer.draft.ack', requestId: '' })).toBe(false);
  });
});

describe('editor draft delivery', () => {
  it('preserves existing text and applies repeated deliveries exactly once', () => {
    const original = { value: 'Keep this request', receivedIds: [] };
    const first = appendEditorDraft(original, 'draft-1', 'Explain this', 'const n = 1');
    expect(first.value).toBe('Keep this request\n\nExplain this\n\nconst n = 1');
    expect(appendEditorDraft(first, 'draft-1', 'Explain this', 'const n = 1')).toBe(first);
    expect(appendEditorDraft(first, 'draft-2', 'Fix this', 'error').value).toContain('const n = 1\n\nFix this\n\nerror');
  });

  it('restores edited drafts and received IDs without overwriting session state', () => {
    let state: unknown = { selectedSessionId: 'session-existing' };
    const api: VsCodeApi = { postMessage() {}, getState: <T>() => state as T, setState: <T>(next: T) => { state = next; return next; } };
    const draft = appendEditorDraft(readEditorDraft(api), 'draft-1', 'Fix', 'editor snapshot');
    persistEditorDraft(api, { ...draft, value: 'User edited the request' });
    const restored = readEditorDraft(api);
    expect(restored.value).toBe('User edited the request');
    expect(appendEditorDraft(restored, 'draft-1', 'Fix', 'editor snapshot')).toBe(restored);
    expect(state).toMatchObject({ selectedSessionId: 'session-existing' });
    persistEditorDraft(api, { ...restored, value: '' });
    expect(readEditorDraft(api).value).toBe('');
  });
});
