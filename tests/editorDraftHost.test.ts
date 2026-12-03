import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({ workspace: {}, commands: { executeCommand: vi.fn(async () => {}) } }), { virtual: true });
vi.mock('../src/bridge/serveManager', () => ({ ensureServeRunning: vi.fn(), restartServeForConfigChange: vi.fn() }));

import { SidebarProvider } from '../src/webview/SidebarProvider';

function fixture() {
  const provider = new SidebarProvider({ fsPath: '/ext' } as never, { get: () => undefined, update: async () => {} } as never, 'unsupported') as any;
  const messages: any[] = [];
  const webview = { postMessage: async (message: unknown) => { messages.push(message); return true; } };
  return { provider, messages, webview };
}

describe('editor drafts across webview lifecycle', () => {
  it('queues before first open and sends after ready, with no run started', async () => {
    const f = fixture();
    await f.provider.composeEditorTask({ action: 'explain', context: 'selected code' });
    expect(f.messages).toHaveLength(0);
    f.provider.view = { webview: f.webview };
    await f.provider.handleWebviewReadyRequest(f.webview, 'ready');
    const draft = f.messages.find((message) => message.type === 'composer.draft');
    expect(draft.payload.context).toBe('selected code');
    expect(f.provider.currentRun).toBeUndefined();
    f.provider.handleWebviewMessage(f.webview, { type: 'composer.draft.ack', requestId: draft.requestId });
    f.messages.length = 0;
    await f.provider.handleWebviewReadyRequest(f.webview, 'ready-again');
    expect(f.messages.some((message) => message.type === 'composer.draft')).toBe(false);
  });

  it('retries an unacknowledged draft after reload and ignores an old view acknowledgement', async () => {
    const f = fixture();
    f.provider.view = { webview: f.webview };
    f.provider.editorDraftWebview = f.webview;
    await f.provider.composeEditorTask({ action: 'fix', context: 'diagnostic' });
    const draft = f.messages.find((message) => message.type === 'composer.draft');
    f.provider.handleWebviewMessage({}, { type: 'composer.draft.ack', requestId: draft.requestId });
    f.messages.length = 0;
    await f.provider.handleWebviewReadyRequest(f.webview, 'reload');
    expect(f.messages.find((message) => message.type === 'composer.draft')?.requestId).toBe(draft.requestId);
  });

  it('delivers drafts while the serve health check is still pending', async () => {
    const f = fixture();
    await f.provider.composeEditorTask({ action: 'tests', context: 'unsaved code' });
    f.provider.view = { webview: f.webview };
    f.provider.isSupportedHost = () => true;
    let finishHealth!: (value: unknown) => void;
    f.provider.checkServeHealth = () => new Promise((resolve) => { finishHealth = resolve; });
    const ready = f.provider.handleWebviewReadyRequest(f.webview, 'ready');
    expect(f.messages.find((message) => message.type === 'composer.draft')?.payload.context).toBe('unsaved code');
    finishHealth({ ok: false, error: 'offline' });
    await ready;
  });
});
