import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderSettingsDraft, ProviderSettingsSnapshot } from '../src/shared/protocol';

vi.mock('vscode', () => ({ workspace: {} }), { virtual: true });
vi.mock('../src/bridge/serveManager', () => ({ ensureServeRunning: vi.fn(), restartServeForConfigChange: vi.fn() }));
import { SidebarProvider } from '../src/webview/SidebarProvider';

const cleanup: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(cleanup.splice(0).map((directory) => fs.promises.rm(directory, { recursive: true, force: true })));
});

async function fixture() {
  const workspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'opencode-provider-host-'));
  cleanup.push(workspace);
  const direct = path.join(workspace, 'opencode.json');
  const hidden = path.join(workspace, '.opencode', 'opencode.jsonc');
  const config = (name: string) => ({ providers: { acme: { name, package: '@opencode/ai/providers/openai', settings: { baseURL: 'https://example.test/v1' }, models: {} } } });
  await fs.promises.mkdir(path.dirname(hidden));
  await fs.promises.writeFile(direct, JSON.stringify(config('Direct')));
  await fs.promises.writeFile(hidden, JSON.stringify(config('Hidden')));
  const provider = new SidebarProvider({ fsPath: '/ext' } as never, { get: () => undefined, update: async () => {} } as never, 'unsupported') as any;
  const messages: any[] = [];
  const webview = { postMessage: async (message: unknown) => { messages.push(message); return true; } };
  provider.getDefaultCwd = () => workspace;
  provider.isV2Runtime = async () => true;
  provider.getProviderSettingsCatalog = async () => ({ entries: [], modelsByProvider: new Map(), connectedProviderIds: new Set(), builtInProviderIds: new Set() });
  provider.loadStoredProviderCredentials = async () => [];
  provider.syncProviderCredential = async () => {};
  provider.reloadServeConfiguration = async () => {};
  const runtime = { baseUrl: 'http://localhost:4096', apiVersion: 'v2', password: 'native-password' };
  provider.serveClient.getRuntime = async () => runtime;
  return { provider, workspace, direct, hidden, webview, messages, runtime };
}

describe('provider settings host source authority', () => {
  it('publishes real sources and binds opaque selections to workspace and scope', async () => {
    const f = await fixture();
    const snapshot: ProviderSettingsSnapshot = await f.provider.buildProviderSettingsSnapshot('workspace', false);
    expect(snapshot.path).toBe(f.hidden);
    expect(snapshot.configured[0].name).toBe('Hidden');
    const source = snapshot.sources!.find((item) => item.path === f.direct)!;
    expect(source.id).not.toBe(f.direct);
    const selected: ProviderSettingsSnapshot = await f.provider.buildProviderSettingsSnapshot('workspace', false, source.id);
    expect(selected.path).toBe(f.direct);
    expect(selected.configured[0].name).toBe('Direct');
    expect(() => f.provider.getProviderSettingsPathContext('v2', 'global', source.id)).toThrow('作用域');
    expect(() => f.provider.getProviderSettingsPathContext('v2', 'workspace', f.direct)).toThrow('来源');
    f.provider.getDefaultCwd = () => f.workspace + '-other';
    expect(() => f.provider.getProviderSettingsPathContext('v2', 'workspace', source.id)).toThrow('来源');
    f.provider.dispose();
  });

  it('saves only the explicitly selected real source and retains other overrides', async () => {
    const f = await fixture();
    const initial: ProviderSettingsSnapshot = await f.provider.buildProviderSettingsSnapshot('workspace', false);
    const source = initial.sources!.find((item) => item.path === f.direct)!;
    const selected: ProviderSettingsSnapshot = await f.provider.buildProviderSettingsSnapshot('workspace', false, source.id);
    const draft = selected.configured[0];
    draft.name = 'Changed direct';
    await f.provider.handleProviderSettingsSaveRequest(f.webview, 'save', 'workspace', selected.revision, draft, source.id);
    expect(f.messages.at(-1)).toMatchObject({ type: 'provider.settings.save.response', payload: { path: f.direct, sourceId: source.id } });
    expect(JSON.parse(await fs.promises.readFile(f.direct, 'utf8')).providers.acme.name).toBe('Changed direct');
    expect(JSON.parse(await fs.promises.readFile(f.hidden, 'utf8')).providers.acme.name).toBe('Hidden');
    await fs.promises.unlink(f.direct);
    await expect(f.provider.buildProviderSettingsSnapshot('workspace', false, source.id)).rejects.toThrow('来源');
    f.provider.dispose();
  });

  it('does not publish a snapshot after a workspace switch during discovery', async () => {
    const f = await fixture();
    let finish!: (value: unknown) => void;
    f.provider.getProviderSettingsCatalog = () => new Promise((resolve) => { finish = resolve; });
    const pending = f.provider.handleProviderSettingsGetRequest(f.webview, 'get', 'workspace', false);
    await vi.waitFor(() => expect(finish).toBeDefined());
    f.provider.getDefaultCwd = () => f.workspace + '-other';
    finish({ entries: [], modelsByProvider: new Map(), connectedProviderIds: new Set(), builtInProviderIds: new Set() });
    await pending;
    expect(f.messages.at(-1)).toMatchObject({ type: 'webview.error', requestId: 'get' });
    expect(f.messages.some((message) => message.type === 'provider.settings.get.response')).toBe(false);
    f.provider.dispose();
  });

  it('keeps resolved V2 credentials inside the host and pins the original runtime and directory', async () => {
    const f = await fixture();
    const snapshot: ProviderSettingsSnapshot = await f.provider.buildProviderSettingsSnapshot('workspace', false);
    const draft: ProviderSettingsDraft = snapshot.configured[0];
    draft.credential = { ...draft.credential, mode: 'store', hasStoreValue: true };
    f.provider.requestServeJson = vi.fn(async () => ({ key: 'only-host-secret' }));
    let headers: Headers | undefined;
    vi.stubGlobal('fetch', async (_input: unknown, init?: RequestInit) => {
      headers = new Headers(init?.headers);
      return new Response('{"data":["model-a"]}');
    });
    await f.provider.handleProviderSettingsUpstreamModelsRequest(f.webview, 'upstream', 'workspace', draft, 'https://example.test/v1/models', snapshot.sourceId);
    expect(f.provider.requestServeJson).toHaveBeenCalledWith('/auth/acme/key', { endpoint: f.runtime, cwd: f.workspace });
    expect(headers?.get('authorization')).toBe('Bearer only-host-secret');
    expect(f.messages.at(-1)).toMatchObject({ type: 'provider.settings.upstreamModels.response', payload: { providerId: 'acme' } });
    expect(JSON.stringify(f.messages)).not.toContain('only-host-secret');
    f.provider.dispose();
  });

  it('refuses outbound credential reuse after the workspace changes while resolving the key', async () => {
    const f = await fixture();
    const snapshot: ProviderSettingsSnapshot = await f.provider.buildProviderSettingsSnapshot('workspace', false);
    const draft = snapshot.configured[0];
    draft.credential = { ...draft.credential, mode: 'store', hasStoreValue: true };
    f.provider.requestServeJson = async () => { f.provider.getDefaultCwd = () => f.workspace + '-other'; return { key: 'must-not-send' }; };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await f.provider.handleProviderSettingsUpstreamModelsRequest(f.webview, 'upstream', 'workspace', draft, 'https://example.test/v1/models', snapshot.sourceId);
    expect(fetch).not.toHaveBeenCalled();
    expect(f.messages.at(-1)).toMatchObject({ type: 'webview.error', requestId: 'upstream' });
    expect(JSON.stringify(f.messages)).not.toContain('must-not-send');
    f.provider.dispose();
  });
});
