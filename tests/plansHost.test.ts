import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PlanExecutionOptions,
  PlanListSnapshot,
  PlanPreparation,
  PlanRunRecord,
  PlanSourcePreview,
  PlanSummary
} from '../src/shared/plans';

const mocks = vi.hoisted(() => ({
  trusted: true,
  folders: [] as Array<{ uri: { scheme: string; fsPath: string } }>,
  documents: [] as any[],
  open: vi.fn(),
  show: vi.fn(),
  ensure: vi.fn(),
  export: vi.fn(),
  agentList: vi.fn(),
  tabSubscribe: vi.fn(),
  tabDispose: vi.fn(),
  tabListeners: new Set<(event: any) => void>()
}));

vi.mock('vscode', () => {
  class TabInputText {
    public constructor(public uri: { scheme: string; fsPath: string }) {}
  }
  class TabInputTextDiff {
    public constructor(
      public original: { scheme: string; fsPath: string },
      public modified: { scheme: string; fsPath: string }
    ) {}
  }
  return {
    workspace: {
      get isTrusted() { return mocks.trusted; },
      get workspaceFolders() { return mocks.folders; },
      get textDocuments() { return mocks.documents; },
      openTextDocument: mocks.open
    },
    window: {
      showTextDocument: mocks.show,
      tabGroups: { onDidChangeTabs: mocks.tabSubscribe }
    },
    Uri: { file: (fsPath: string) => ({ scheme: 'file', fsPath }) },
    TabInputText,
    TabInputTextDiff
  };
});
vi.mock('../src/bridge/serveManager', () => ({
  ensureServeRunning: mocks.ensure,
  restartServeForConfigChange: vi.fn(),
  disposeServeManager: vi.fn()
}));
vi.mock('../src/bridge/opencodeCli', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/bridge/opencodeCli')>(),
  exportSessionToJsonText: mocks.export,
  agentList: mocks.agentList
}));

import { normalizeSessionMessages } from '../src/bridge/opencodeV2Adapter';
import { SidebarProvider } from '../src/webview/SidebarProvider';
import * as vscode from 'vscode';

const prefix = 'opencode-ui-plan-host-';
const sourceSessionId = 'ses_source';
const sourceMessageId = 'msg_b';
const executionSessionId = 'ses_execution';
const body = '  # Repair cache\r\n\r\n- Preserve the current API.  \r\n\r\n## Acceptance\r\n- Observe the regression tests.\r\n';
const options: PlanExecutionOptions = {
  model: 'fixture/model',
  agent: 'build',
  sessionMode: 'new',
  thinking: true,
  variant: 'high'
};
const runtime = { host: '127.0.0.1', port: 4096, apiVersion: 'v2' };
const fixtures: any[] = [];
const roots = new Set<string>();
const operations: Promise<unknown>[] = [];
const releases: Array<() => void> = [];

function deferred<T>(fallback: T) {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => { resolve = next; });
  releases.push(() => resolve(fallback));
  return { promise, resolve };
}

function track<T>(promise: Promise<T>): Promise<T> {
  operations.push(promise);
  return promise;
}

function pathKey(value: string): string {
  const absolute = path.resolve(value);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

function documentFor(filePath: string, text = body, dirty = false, scheme = 'file') {
  let contents = text;
  const document = {
    uri: { scheme, fsPath: filePath },
    version: 1,
    isDirty: dirty,
    isClosed: false,
    getText: vi.fn(() => contents),
    replace: (next: string) => {
      contents = next;
      document.version += 1;
      document.isDirty = true;
    }
  };
  return document;
}

function emitTabChange(kind: 'opened' | 'closed', input: vscode.TabInputText | vscode.TabInputTextDiff) {
  const event = { opened: [], closed: [], changed: [], [kind]: [{ input }] };
  for (const listener of mocks.tabListeners) listener(event);
}

function assistant(text = body) {
  return {
    info: { id: sourceMessageId, sessionID: sourceSessionId, role: 'assistant', finish: 'stop' },
    parts: [{ id: 'part_a', type: 'text', text }]
  };
}

async function fixture(stored: Record<string, unknown> = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), prefix)));
  roots.add(root);
  const workspace = path.join(root, 'workspace');
  const otherWorkspace = path.join(root, 'other-workspace');
  await mkdir(workspace);
  await mkdir(otherWorkspace);
  mocks.folders = [{ uri: { scheme: 'file', fsPath: workspace } }];
  const timeline: string[] = [];
  const state = new Map<string, unknown>(Object.entries(stored));
  const workspaceState = {
    get: (key: string) => state.get(key),
    update: vi.fn(async (key: string, value: unknown) => {
      state.set(key, structuredClone(value));
    })
  };
  const provider = new SidebarProvider(
    { fsPath: root } as never, workspaceState as never, 'local-windows'
  ) as any;
  const native = {
    info: { id: sourceSessionId, directory: workspace, title: 'Original conversation' } as any,
    messages: [assistant()] as any[],
    statuses: {} as Record<string, { type: string }>,
    history: [] as any[]
  };
  const agents = [
    { name: 'build', isPrimary: true },
    { name: 'review', isPrimary: true },
    { name: 'plan', isPrimary: true },
    { name: 'hidden', isPrimary: true, hidden: true },
    { name: 'explore', isPrimary: false }
  ];
  const models = [
    { name: 'fixture/model', supportsThinking: true, variants: ['high', 'low'] },
    { name: 'fixture/plain', supportsThinking: false }
  ];
  provider.isV2Runtime = vi.fn(async () => true);
  provider.fetchV2AgentSummaries = vi.fn(async () => structuredClone(agents));
  provider.getModelsPayload = vi.fn(async () => structuredClone(models));
  provider.requestServeJson = vi.fn(async (pathname: string, request?: { method?: string }) => {
    timeline.push(`native:${request?.method ?? 'GET'}:${pathname}`);
    if (pathname === `/session/${sourceSessionId}`) return structuredClone(native.info);
    if (pathname === `/session/${sourceSessionId}/message`) return structuredClone(native.messages);
    if (pathname === '/session/status') return structuredClone(native.statuses);
    if (pathname === '/session' && request?.method === 'POST') return { id: executionSessionId };
    if (pathname === `/session/${executionSessionId}/message`) return structuredClone(native.history);
    throw new Error(`Unexpected native request: ${pathname}`);
  });
  provider.requestServeNoContent = vi.fn(async (pathname: string, request?: { method?: string; signal?: AbortSignal }) => {
    timeline.push(`native:POST:${pathname}`);
    const allowed = [sourceSessionId, executionSessionId].some((sessionId) =>
      pathname === `/session/${sessionId}/prompt_async` || pathname === `/session/${sessionId}/abort`
    );
    if (!allowed || request?.method !== 'POST') throw new Error(`Unexpected native mutation: ${pathname}`);
    request.signal?.throwIfAborted();
  });
  const stream = deferred<'done' | 'stopped' | Error>('stopped');
  provider.consumeServeEvents = vi.fn((
    _webview: unknown, _requestId: string, _sessionId: string, _runtime: unknown,
    signal: AbortSignal, _state: unknown, onReady: () => void
  ) => {
    timeline.push('stream-ready');
    signal.addEventListener('abort', () => stream.resolve('stopped'), { once: true });
    if (signal.aborted) stream.resolve('stopped');
    onReady();
    return stream.promise;
  });
  provider.startBlockerPoll = vi.fn(() => {
    const timer = setInterval(() => {}, 60_000);
    timer.unref();
    return timer;
  });
  mocks.ensure.mockImplementation(async () => {
    timeline.push('ensure');
    return runtime;
  });
  const posted: any[] = [];
  const webview = {
    postMessage: async (message: any) => {
      timeline.push(`posted:${message.type}`);
      posted.push(message);
      return true;
    }
  };
  provider.runEventWebview = webview;
  mocks.open.mockImplementation(async (uri: { fsPath: string }) => {
    const current = mocks.documents.find((document) =>
      !document.isClosed && pathKey(document.uri.fsPath) === pathKey(uri.fsPath)
    );
    if (current) return current;
    const document = documentFor(uri.fsPath, await readFile(uri.fsPath, 'utf8'));
    mocks.documents.push(document);
    return document;
  });
  mocks.show.mockResolvedValue({});
  const f = { provider, root, workspace, otherWorkspace, native, agents, models, workspaceState, state, stream, posted, webview, timeline };
  fixtures.push(f);
  return f;
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

function response(f: Fixture, requestId: string) {
  const message = f.posted.find((entry) => entry.requestId === requestId);
  if (!message) throw new Error(`Missing response: ${requestId}`);
  return message;
}

function promptRequests(f: Fixture) {
  return f.provider.requestServeNoContent.mock.calls.filter(
    ([pathname]: [string]) => pathname.endsWith('/prompt_async')
  );
}

async function source(f: Fixture, requestId = 'source'): Promise<PlanSourcePreview> {
  await f.provider.handlePlansSourceRequest(f.webview, requestId, sourceSessionId, sourceMessageId);
  expect(response(f, requestId).ok).toBe(true);
  return response(f, requestId).payload;
}

async function save(f: Fixture, requestId = 'create'): Promise<PlanSummary> {
  const preview = await source(f, `${requestId}-source`);
  await f.provider.handlePlansCreateRequest(f.webview, requestId, preview.sourceId, 'Approved cache repair');
  expect(response(f, requestId).ok).toBe(true);
  return response(f, requestId).payload.plan;
}

async function prepare(f: Fixture, plan: PlanSummary, selected = options, requestId = 'prepare'): Promise<PlanPreparation> {
  await f.provider.handlePlansPrepareRequest(f.webview, requestId, plan.id, { ...selected });
  expect(response(f, requestId).ok).toBe(true);
  return response(f, requestId).payload;
}

async function list(f: Fixture, requestId = 'list'): Promise<PlanListSnapshot> {
  await f.provider.handlePlansListRequest(f.webview, requestId);
  expect(response(f, requestId).ok).toBe(true);
  return response(f, requestId).payload.snapshot;
}

function execute(f: Fixture, preparation: PlanPreparation, requestId = 'execute') {
  return track(f.provider.handlePlansExecuteRequest(f.webview, requestId, preparation.id) as Promise<void>);
}

async function finish(f: Fixture, operation: Promise<void>, result: 'done' | 'stopped' | Error = 'done') {
  f.stream.resolve(result);
  await operation;
  await f.provider.planRunPersistence;
}

beforeEach(() => {
  mocks.trusted = true;
  mocks.folders = [];
  mocks.documents = [];
  mocks.open.mockReset();
  mocks.show.mockReset();
  mocks.ensure.mockReset();
  mocks.export.mockReset();
  mocks.agentList.mockReset();
  mocks.tabSubscribe.mockReset();
  mocks.tabDispose.mockReset();
  mocks.tabListeners.clear();
  mocks.tabSubscribe.mockImplementation((listener: (event: any) => void) => {
    mocks.tabListeners.add(listener);
    return {
      dispose: () => {
        mocks.tabListeners.delete(listener);
        mocks.tabDispose();
      }
    };
  });
  mocks.export.mockRejectedValue(new Error('Unexpected CLI export.'));
  mocks.agentList.mockRejectedValue(new Error('Unexpected legacy Agent discovery.'));
});

afterEach(async () => {
  for (const f of fixtures) {
    f.provider.runStartReservation?.controller.abort();
    f.provider.stopCurrentRun();
  }
  for (const release of releases.splice(0)) release();
  await Promise.allSettled(operations.splice(0));
  for (const f of fixtures) {
    await f.provider.planRunPersistence;
    if (!f.provider.disposed) f.provider.dispose();
  }
  vi.restoreAllMocks();
  const temporaryRoot = await realpath(tmpdir());
  fixtures.length = 0;
  for (const root of roots) {
    const absolute = path.resolve(root);
    const actual = await realpath(absolute);
    if (pathKey(path.dirname(actual)) !== pathKey(temporaryRoot) || !path.basename(actual).startsWith(prefix)) {
      throw new Error('Refusing to remove an unexpected test directory.');
    }
    await rm(absolute, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
  roots.clear();
});

describe('Plan host source and file management', () => {
  it('routes source, save, open and review without executing, using fresh native text rather than the export cache', async () => {
    const f = await fixture();
    const exportLookup = vi.spyOn(f.provider.sessionHistory, 'getExportData').mockResolvedValue({
      loadedAt: Date.now(), data: { messages: [assistant('Stale cached response')] }
    } as never);
    f.native.messages[0].parts.push(
      { id: 'part_b', type: 'reasoning', text: 'Private reasoning' },
      { id: 'part_c', type: 'text', synthetic: true, text: 'Injected reminder' },
      { id: 'part_d', type: 'tool', text: 'Tool output' }
    );
    f.provider.handleWebviewMessage(f.webview, {
      type: 'plans.source', requestId: 'routed-source',
      payload: { sessionId: sourceSessionId, messageId: sourceMessageId }
    });
    await vi.waitFor(() => expect(f.posted.some((entry) => entry.requestId === 'routed-source')).toBe(true));
    const preview = response(f, 'routed-source').payload as PlanSourcePreview;
    expect(preview.text).toBe(body);
    expect(preview.title).toBe('Original conversation');
    expect(exportLookup).not.toHaveBeenCalled();
    f.provider.handleWebviewMessage(f.webview, {
      type: 'plans.create', requestId: 'routed-create',
      payload: { sourceId: preview.sourceId, title: 'Approved cache repair' }
    });
    await vi.waitFor(() => expect(f.posted.some((entry) => entry.requestId === 'routed-create')).toBe(true));
    const plan = response(f, 'routed-create').payload.plan as PlanSummary;
    expect(plan.path).toBe(path.join(f.workspace, '.opencode', 'ui-plans', `${plan.id}.md`));
    expect(await readFile(plan.path, 'utf8')).toBe(body);
    expect(JSON.parse(await readFile(plan.path.replace(/\.md$/, '.json'), 'utf8'))).toMatchObject({
      version: 1, id: plan.id, sourceSessionId, sourceMessageId
    });
    f.provider.handleWebviewMessage(f.webview, {
      type: 'plans.open', requestId: 'routed-open', payload: { id: plan.id }
    });
    await vi.waitFor(() => expect(f.posted.some((entry) => entry.requestId === 'routed-open')).toBe(true));
    f.provider.handleWebviewMessage(f.webview, {
      type: 'plans.prepare', requestId: 'routed-prepare', payload: { id: plan.id, options }
    });
    await vi.waitFor(() => expect(f.posted.some((entry) => entry.requestId === 'routed-prepare')).toBe(true));
    expect(response(f, 'routed-open')).toMatchObject({
      type: 'plans.open.response', ok: true, payload: { id: plan.id, path: plan.path }
    });
    expect(mocks.show).toHaveBeenCalledWith(expect.anything(), { preview: false, preserveFocus: false });
    expect(response(f, 'routed-prepare')).toMatchObject({
      type: 'plans.prepare.response', ok: true, payload: { text: body, dirty: false, options }
    });
    const snapshot = await list(f);
    expect(snapshot).toMatchObject({ workspaceAvailable: true, canCreate: true, plans: [expect.objectContaining({ id: plan.id })] });
    expect(JSON.stringify(snapshot)).not.toContain('Private reasoning');
    expect(snapshot.plans[0]).not.toHaveProperty('text');
    expect(f.provider.requestServeJson.mock.calls.map(([pathname]: [string]) => pathname)).toEqual([
      `/session/${sourceSessionId}`, `/session/${sourceSessionId}/message`, `/session/${sourceSessionId}`,
      `/session/${sourceSessionId}`, `/session/${sourceSessionId}/message`, `/session/${sourceSessionId}`
    ]);
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(mocks.export).not.toHaveBeenCalled();
    expect(f.provider.requestServeNoContent).not.toHaveBeenCalled();
    expect(f.provider.currentRun).toBeUndefined();
  });

  it.each([
    ['user', (message: any) => { message.info.role = 'user'; }],
    ['unfinished', (message: any) => { delete message.info.finish; }],
    ['length-limited', (message: any) => { message.info.finish = 'length'; }],
    ['interrupted', (message: any) => { message.info.finish = 'interrupted'; }],
    ['object error', (message: any) => { message.info.error = { message: 'Failed' }; }],
    ['string error', (message: any) => { message.info.error = 'Failed'; }],
    ['falsy error', (message: any) => { message.info.error = false; }],
    ['synthetic-only text', (message: any) => { message.parts[0].synthetic = true; }],
    ['tool-only output', (message: any) => { message.parts[0].type = 'tool'; }],
    ['another session', (message: any) => { message.info.sessionID = 'ses_other'; }]
  ])('rejects a %s source without saving a file', async (_name, change) => {
    const f = await fixture();
    change(f.native.messages[0]);

    await f.provider.handlePlansSourceRequest(f.webview, 'rejected', sourceSessionId, sourceMessageId);

    expect(response(f, 'rejected')).toMatchObject({ type: 'webview.error', ok: false });
    expect((await list(f)).plans).toEqual([]);
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(f.provider.requestServeNoContent).not.toHaveBeenCalled();
  });

  it.each(['synthetic', 'string-error', 'false-error', 'failed', 'interrupted'] as const)(
    'rejects %s evidence after the actual v2 message normalization chain', async (kind) => {
      const f = await fixture();
      const message = {
        type: 'assistant', id: sourceMessageId, finish: 'stop', time: { created: 100 },
        content: [{ type: 'text', text: body, ...(kind === 'synthetic' ? { synthetic: true } : {}) }],
        ...(kind === 'string-error' ? { error: 'Native error' } : {}),
        ...(kind === 'false-error' ? { error: false } : {})
      };
      f.native.messages = normalizeSessionMessages([
        message,
        ...(['failed', 'interrupted'].includes(kind) ? [
          { type: 'idle', id: 'msg_c', outcome: kind, time: { created: 200 } }
        ] : [])
      ], sourceSessionId);

      await f.provider.handlePlansSourceRequest(f.webview, 'normalized', sourceSessionId, sourceMessageId);

      expect(response(f, 'normalized')).toMatchObject({ type: 'webview.error', ok: false });
      expect((await list(f)).plans).toEqual([]);
      expect(mocks.export).not.toHaveBeenCalled();
    }
  );

  it('keeps visible v2 text while discarding normalized synthetic parts and honoring a successful native terminal marker', async () => {
    const f = await fixture();
    f.native.messages = normalizeSessionMessages([
      {
        type: 'assistant', id: sourceMessageId, time: { created: 100 },
        content: [{ type: 'text', text: body }, { type: 'text', text: 'Synthetic reminder', synthetic: true }]
      },
      { type: 'idle', id: 'msg_c', outcome: 'succeeded', time: { created: 200 } }
    ], sourceSessionId);

    const plan = await save(f);

    expect(await readFile(plan.path, 'utf8')).toBe(body);
  });

  it.each(['missing', 'relative', 'different'] as const)('rejects an unverified %s source workspace', async (kind) => {
    const f = await fixture();
    if (kind === 'missing') delete f.native.info.directory;
    if (kind === 'relative') f.native.info.directory = 'workspace';
    if (kind === 'different') f.native.info.directory = f.otherWorkspace;

    await f.provider.handlePlansSourceRequest(f.webview, 'scope', sourceSessionId, sourceMessageId);

    expect(response(f, 'scope')).toMatchObject({ type: 'webview.error', ok: false });
    expect(mocks.ensure).not.toHaveBeenCalled();
  });

  it.each(['duplicate', 'reverted', 'changed-revert', 'changed-session'] as const)(
    'refuses %s source identity during a fresh review', async (kind) => {
      const f = await fixture();
      if (kind === 'duplicate') f.native.messages.push(assistant());
      if (kind === 'reverted') f.native.info.revert = { messageID: sourceMessageId };
      if (kind === 'changed-revert' || kind === 'changed-session') {
        const read = f.provider.requestServeJson.getMockImplementation();
        f.provider.requestServeJson.mockImplementation(async (pathname: string, request: unknown) => {
          const result = await read(pathname, request);
          if (pathname.endsWith('/message')) {
            if (kind === 'changed-revert') f.native.info.revert = { messageID: 'msg_c' };
            else f.native.info.id = 'ses_replaced';
          }
          return result;
        });
      }

      await f.provider.handlePlansSourceRequest(f.webview, 'identity', sourceSessionId, sourceMessageId);

      expect(response(f, 'identity')).toMatchObject({ type: 'webview.error', ok: false });
      expect((await list(f)).plans).toEqual([]);
    }
  );

  it('rechecks the native source before saving and consumes a stale review exactly once', async () => {
    const f = await fixture();
    const preview = await source(f);
    f.native.messages = [assistant('The native response changed')];

    await f.provider.handlePlansCreateRequest(f.webview, 'changed', preview.sourceId, 'Approved cache repair');
    await f.provider.handlePlansCreateRequest(f.webview, 'replayed', preview.sourceId, 'Approved cache repair');

    expect(response(f, 'changed')).toMatchObject({ type: 'webview.error', ok: false, error: expect.stringContaining('changed') });
    expect(response(f, 'replayed')).toMatchObject({ type: 'webview.error', ok: false, error: expect.stringContaining('expired') });
    expect((await list(f)).plans).toEqual([]);
    expect(f.provider.planMutationPending).toBe(false);
    expect(mocks.export).not.toHaveBeenCalled();
  });

  it('does not fall back to a cached export when fresh native history is unavailable', async () => {
    const f = await fixture();
    f.provider.requestServeJson.mockRejectedValue(new Error('private native diagnostic'));
    const exportLookup = vi.spyOn(f.provider.sessionHistory, 'getExportData').mockResolvedValue({
      data: { messages: [assistant()] }, loadedAt: Date.now()
    } as never);

    await f.provider.handlePlansSourceRequest(f.webview, 'missing-native', sourceSessionId, sourceMessageId);

    expect(response(f, 'missing-native')).toMatchObject({ type: 'webview.error', ok: false });
    expect(JSON.stringify(f.posted)).not.toContain('private native diagnostic');
    expect(mocks.export).not.toHaveBeenCalled();
    expect(exportLookup).not.toHaveBeenCalled();
  });

  it('rejects raw paths and unknown Plan IDs instead of opening arbitrary host files', async () => {
    const f = await fixture();
    const plan = await save(f);

    for (const id of [plan.path, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']) {
      await f.provider.handlePlansOpenRequest(f.webview, `open-${id}`, id);
      await f.provider.handlePlansPrepareRequest(f.webview, `prepare-${id}`, id, options);
      expect(response(f, `open-${id}`)).toMatchObject({ type: 'webview.error', ok: false });
      expect(response(f, `prepare-${id}`)).toMatchObject({ type: 'webview.error', ok: false });
    }
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.show).not.toHaveBeenCalled();
  });

  it('lists existing files without enabling creation in an untrusted or unsupported host', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preview = await source(f, 'trust-source');
    mocks.trusted = false;
    expect(await list(f, 'untrusted-list')).toMatchObject({ canCreate: false, plans: [expect.objectContaining({ id: plan.id })] });
    await f.provider.handlePlansCreateRequest(f.webview, 'untrusted-create', preview.sourceId, 'Another plan');
    expect(response(f, 'untrusted-create')).toMatchObject({ type: 'webview.error', ok: false });
    mocks.trusted = true;
    f.provider.isSupportedHost = () => false;
    expect(await list(f, 'unsupported-list')).toMatchObject({ canCreate: false, plans: [expect.objectContaining({ id: plan.id })] });
    await f.provider.handlePlansCreateRequest(f.webview, 'unsupported-create', preview.sourceId, 'Another plan');
    expect(response(f, 'unsupported-create')).toMatchObject({ type: 'webview.error', ok: false });
    expect(mocks.ensure).not.toHaveBeenCalled();
  });

  it('returns an empty unavailable list when no workspace is open', async () => {
    const f = await fixture();
    mocks.folders = [];

    expect(await list(f)).toEqual({ workspaceAvailable: false, canCreate: false, plans: [], errors: [], truncated: false });
    expect(f.provider.requestServeJson).not.toHaveBeenCalled();
  });

  it('does not authorize a virtual workspace through an existing local fsPath', async () => {
    const f = await fixture();
    mocks.folders = [{ uri: { scheme: 'vscode-vfs', fsPath: f.workspace } }];

    expect(await list(f)).toEqual({ workspaceAvailable: false, canCreate: false, plans: [], errors: [], truncated: false });
    await f.provider.handlePlansSourceRequest(f.webview, 'virtual-source', sourceSessionId, sourceMessageId);
    expect(response(f, 'virtual-source')).toMatchObject({ type: 'webview.error', ok: false });
    expect(mocks.ensure).not.toHaveBeenCalled();
  });

  it('rechecks workspace trust after the fresh source read before writing Plan files', async () => {
    const f = await fixture();
    const preview = await source(f);
    const nativeRead = deferred<any[]>([]);
    const read = f.provider.requestServeJson.getMockImplementation();
    f.provider.requestServeJson.mockImplementation((pathname: string, request: unknown) =>
      pathname.endsWith('/message') ? nativeRead.promise : read(pathname, request)
    );
    const saving = track(f.provider.handlePlansCreateRequest(f.webview, 'trust-withdrawn-save', preview.sourceId, 'Approved cache repair'));
    await vi.waitFor(() => expect(f.provider.requestServeJson.mock.calls.filter(([pathname]: [string]) =>
      pathname.endsWith('/message')
    )).toHaveLength(2));
    mocks.trusted = false;
    nativeRead.resolve([assistant()]);
    await saving;

    expect(response(f, 'trust-withdrawn-save')).toMatchObject({ type: 'webview.error', ok: false });
    expect((await list(f, 'untrusted-after-save')).plans).toEqual([]);
    expect(f.provider.planMutationPending).toBe(false);
  });

  it.each(['source', 'open'] as const)('suppresses delayed %s failures after host disposal', async (kind) => {
    const f = await fixture();
    let pending: Promise<void>;
    let release: () => void;
    if (kind === 'source') {
      const nativeRead = deferred<any[]>([]);
      const read = f.provider.requestServeJson.getMockImplementation();
      f.provider.requestServeJson.mockImplementation((pathname: string, request: unknown) =>
        pathname.endsWith('/message') ? nativeRead.promise : read(pathname, request)
      );
      pending = track(f.provider.handlePlansSourceRequest(f.webview, 'late-source', sourceSessionId, sourceMessageId));
      await vi.waitFor(() => expect(f.provider.requestServeJson).toHaveBeenCalledWith(
        `/session/${sourceSessionId}/message`, expect.anything()
      ));
      release = () => nativeRead.resolve([assistant()]);
    } else {
      const plan = await save(f);
      f.posted.length = 0;
      const opened = deferred(documentFor(plan.path));
      mocks.open.mockImplementationOnce(() => opened.promise);
      pending = track(f.provider.handlePlansOpenRequest(f.webview, 'late-open', plan.id));
      await vi.waitFor(() => expect(mocks.open).toHaveBeenCalled());
      release = () => opened.resolve(documentFor(plan.path));
    }
    f.provider.dispose();
    release();
    await pending;

    expect(f.posted).toEqual([]);
    expect(mocks.show).not.toHaveBeenCalled();
  });
});

describe('Plan host approval and execution', () => {
  it.each([
    ['Plan agent', { agent: 'plan' }],
    ['missing agent', { agent: 'missing' }],
    ['hidden agent', { agent: 'hidden' }],
    ['subagent', { agent: 'explore' }],
    ['missing model', { model: 'fixture/missing' }],
    ['unsupported variant', { variant: 'unsupported' }],
    ['unsupported thinking', { model: 'fixture/plain', variant: undefined }]
  ])('rejects %s metadata before issuing an execution review', async (_name, selection) => {
    const f = await fixture();
    const plan = await save(f);

    await f.provider.handlePlansPrepareRequest(f.webview, 'bad-options', plan.id, { ...options, ...selection });

    expect(response(f, 'bad-options')).toMatchObject({ type: 'webview.error', ok: false });
    expect(f.provider.currentRun).toBeUndefined();
    expect(mocks.ensure).not.toHaveBeenCalled();
  });

  it('rejects Plan names case-insensitively even if native metadata advertises a primary Agent', async () => {
    const f = await fixture();
    const plan = await save(f);
    f.agents.push({ name: ' PLAN ', isPrimary: true });

    await f.provider.handlePlansPrepareRequest(f.webview, 'case-plan', plan.id, { ...options, agent: ' PLAN ' });

    expect(response(f, 'case-plan')).toMatchObject({
      type: 'webview.error', ok: false, error: expect.stringContaining('other than Plan')
    });
    expect(mocks.ensure).not.toHaveBeenCalled();
  });

  it('uses legacy CLI primary Agent metadata without calling the v2 Agent API', async () => {
    const f = await fixture();
    const plan = await save(f);
    f.provider.isV2Runtime.mockResolvedValue(false);
    mocks.agentList.mockResolvedValue({ stdout: 'build (primary)\n  []\nexplore (subagent)\n  []\nsummary (primary)\n  []\n' });
    mocks.ensure.mockResolvedValue({ ...runtime, apiVersion: 'v1' });
    const preparation = await prepare(f, plan);
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(promptRequests(f)).toHaveLength(1));
    await finish(f, operation);

    expect(mocks.agentList).toHaveBeenCalledTimes(3);
    expect(mocks.agentList).toHaveBeenCalledWith({ cwd: f.workspace });
    expect(f.provider.fetchV2AgentSummaries).not.toHaveBeenCalled();
    expect(f.provider.lastTerminalRun.outcome).toBe('done');
  });

  it.each(['summary', 'explore'] as const)('rejects the legacy %s Agent before issuing approval', async (agent) => {
    const f = await fixture();
    const plan = await save(f);
    f.provider.isV2Runtime.mockResolvedValue(false);
    mocks.agentList.mockResolvedValue({ stdout: 'build (primary)\n  []\nexplore (subagent)\n  []\nsummary (primary)\n  []\n' });

    await f.provider.handlePlansPrepareRequest(f.webview, 'legacy-rejected', plan.id, { ...options, agent });

    expect(response(f, 'legacy-rejected')).toMatchObject({ type: 'webview.error', ok: false });
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(f.provider.fetchV2AgentSummaries).not.toHaveBeenCalled();
  });

  it('does not leak private native metadata errors through Plan approval responses', async () => {
    const f = await fixture();
    const plan = await save(f);
    f.provider.fetchV2AgentSummaries.mockRejectedValue(new Error('Authorization=private-token metadata body'));

    await f.provider.handlePlansPrepareRequest(f.webview, 'metadata-unavailable', plan.id, options);

    expect(response(f, 'metadata-unavailable')).toMatchObject({
      type: 'webview.error', ok: false, error: 'OpenCode model and agent metadata is unavailable.'
    });
    expect(JSON.stringify(f.posted)).not.toContain('private-token');
    expect(mocks.ensure).not.toHaveBeenCalled();
  });

  it('executes the approved unsaved buffer once, binds options, and acknowledges before runtime and run events', async () => {
    const f = await fixture();
    const plan = await save(f);
    const edited = `${body}\n- Preserve unsaved editor work.\n`;
    const document = documentFor(plan.path, edited, true, 'vscode-remote');
    mocks.documents = [document];
    const preparation = await prepare(f, plan);
    expect(preparation).toMatchObject({ dirty: true, text: edited, options });
    preparation.options.agent = 'plan';
    preparation.options.model = 'malicious/model';
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(promptRequests(f)).toHaveLength(1));
    const ack = response(f, 'execute');
    expect(ack).toMatchObject({
      type: 'plans.execute.response', ok: true,
      payload: {
        planId: plan.id,
        snapshot: { requestId: 'execute', planExecution: { id: plan.id, path: plan.path, options } }
      }
    });
    const [, request] = promptRequests(f)[0];
    expect(JSON.parse(request.body)).toMatchObject({
      agent: 'build', model: { providerID: 'fixture', modelID: 'model' }, variant: 'high',
      parts: [expect.objectContaining({ type: 'text', text: expect.stringContaining(edited) })]
    });
    expect(JSON.parse(request.body).parts[0].text).toContain('including unsaved changes');
    expect(await readFile(plan.path, 'utf8')).toBe(body);
    expect(f.provider.fetchV2AgentSummaries).toHaveBeenCalledTimes(3);
    expect(f.timeline.indexOf('posted:plans.execute.response')).toBeLessThan(f.timeline.indexOf('ensure'));
    expect(f.timeline.indexOf('posted:plans.execute.response')).toBeLessThan(f.timeline.indexOf('posted:run.event'));
    expect(f.timeline.indexOf('stream-ready')).toBeLessThan(
      f.timeline.indexOf(`native:POST:/session/${executionSessionId}/prompt_async`)
    );
    ack.payload.snapshot.planExecution.options.agent = 'tampered';
    expect(f.provider.getActiveRunSnapshot().planExecution.options.agent).toBe('build');

    await f.provider.handlePlansExecuteRequest(f.webview, 'execute-again', preparation.id);

    expect(response(f, 'execute-again')).toMatchObject({ type: 'webview.error', ok: false });
    expect(promptRequests(f)).toHaveLength(1);
    await finish(f, operation);
    expect((await list(f, 'after-run')).plans[0].lastRun).toMatchObject({
      requestId: 'execute', sessionId: executionSessionId, outcome: 'done', completedAt: expect.any(Number)
    });
    expect(f.provider.lastTerminalRun.planExecution.options).toEqual(options);
    const snapshot = f.posted.findLast((entry) => entry.type === 'run.snapshot');
    snapshot.payload.terminalRun.planExecution.options.agent = 'tampered-terminal';
    f.provider.postRunSnapshot(f.webview);
    expect(f.posted.at(-1).payload.terminalRun.planExecution.options.agent).toBe('build');
  });

  it.each(['edit', 'version', 'close', 'replace', 'new-buffer'] as const)(
    'rejects an approved plan after an editor %s change without launching the runtime', async (kind) => {
      const f = await fixture();
      const plan = await save(f);
      const document = documentFor(plan.path);
      if (kind !== 'new-buffer') mocks.documents = [document];
      const preparation = await prepare(f, plan);
      if (kind === 'edit') document.replace('Changed after approval');
      if (kind === 'version') document.version += 1;
      if (kind === 'close') document.isClosed = true;
      if (kind === 'replace') mocks.documents = [documentFor(plan.path)];
      if (kind === 'new-buffer') mocks.documents = [document];

      await execute(f, preparation);

      expect(response(f, 'execute')).toMatchObject({ type: 'webview.error', ok: false, error: expect.stringContaining('changed') });
      expect(mocks.ensure).not.toHaveBeenCalled();
      expect(promptRequests(f)).toHaveLength(0);
      expect(f.provider.runStartReservation).toBeUndefined();
    }
  );

  it('subscribes to tab events only once when review first reads an open Plan document', async () => {
    const f = await fixture();
    expect(mocks.tabSubscribe).not.toHaveBeenCalled();
    await list(f, 'before-open-list');
    expect(mocks.tabSubscribe).not.toHaveBeenCalled();
    await source(f, 'before-open-source');
    expect(mocks.tabSubscribe).not.toHaveBeenCalled();
    const plan = await save(f);
    expect(mocks.tabSubscribe).not.toHaveBeenCalled();
    await prepare(f, plan, options, 'disk-only-review');
    expect(mocks.tabSubscribe).not.toHaveBeenCalled();
    expect(f.provider.planEditorLifetimes.size).toBe(0);

    await f.provider.handlePlansOpenRequest(f.webview, 'open-before-review', plan.id);
    expect(response(f, 'open-before-review')).toMatchObject({ type: 'plans.open.response', ok: true });
    expect(mocks.documents).toHaveLength(1);
    expect(mocks.tabSubscribe).not.toHaveBeenCalled();
    await prepare(f, plan, options, 'first-editor-review');
    expect(mocks.tabSubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.tabListeners.size).toBe(1);
    await prepare(f, plan, options, 'next-editor-review');
    expect(mocks.tabSubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.tabListeners.size).toBe(1);
  });

  it('invalidates approval when a text tab closes while its cached document object and version remain unchanged', async () => {
    const f = await fixture();
    const plan = await save(f);
    const document = documentFor(plan.path);
    mocks.documents = [document];
    const preparation = await prepare(f, plan);

    emitTabChange('closed', new vscode.TabInputText(vscode.Uri.file(plan.path)));

    expect(mocks.documents[0]).toBe(document);
    expect(document).toMatchObject({ version: 1, isClosed: false, isDirty: false });
    await execute(f, preparation);
    expect(response(f, 'execute')).toMatchObject({
      type: 'webview.error', ok: false, error: expect.stringContaining('changed')
    });
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(promptRequests(f)).toHaveLength(0);
  });

  it('accepts a fresh review after reopening the same cached document without restoring the old approval', async () => {
    const f = await fixture();
    const plan = await save(f);
    const document = documentFor(plan.path);
    mocks.documents = [document];
    const original = await prepare(f, plan);
    const input = new vscode.TabInputText(vscode.Uri.file(plan.path));
    emitTabChange('closed', input);
    emitTabChange('opened', input);

    await execute(f, original, 'old-approval');
    expect(response(f, 'old-approval')).toMatchObject({ type: 'webview.error', ok: false });
    expect(document).toMatchObject({ version: 1, isClosed: false });
    const fresh = await prepare(f, plan, options, 'fresh-review');
    const operation = execute(f, fresh, 'fresh-execute');
    await vi.waitFor(() => expect(promptRequests(f)).toHaveLength(1));
    expect(response(f, 'fresh-execute')).toMatchObject({
      type: 'plans.execute.response', ok: true, payload: { planId: plan.id }
    });
    await finish(f, operation);
  });

  it.each(['original', 'modified'] as const)(
    'invalidates a review when its %s text-diff tab input closes without changing the cached document', async (side) => {
      const f = await fixture();
      const plan = await save(f);
      const document = documentFor(plan.path);
      mocks.documents = [document];
      const preparation = await prepare(f, plan);
      const planUri = vscode.Uri.file(plan.path);
      const otherUri = vscode.Uri.file(path.join(f.workspace, 'compare.md'));
      const input = side === 'original'
        ? new vscode.TabInputTextDiff(planUri, otherUri)
        : new vscode.TabInputTextDiff(otherUri, planUri);

      emitTabChange('closed', input);
      await execute(f, preparation);

      expect(document).toMatchObject({ version: 1, isClosed: false });
      expect(response(f, 'execute')).toMatchObject({ type: 'webview.error', ok: false });
      expect(mocks.ensure).not.toHaveBeenCalled();
      expect(promptRequests(f)).toHaveLength(0);
    }
  );

  it.each(['text', 'diff'] as const)('keeps approval valid after an unrelated %s tab closes', async (kind) => {
    const f = await fixture();
    const plan = await save(f);
    mocks.documents = [documentFor(plan.path)];
    const preparation = await prepare(f, plan);
    const first = vscode.Uri.file(path.join(f.workspace, 'unrelated.md'));
    const second = vscode.Uri.file(path.join(f.workspace, 'unrelated-old.md'));
    const input = kind === 'text' ? new vscode.TabInputText(first) : new vscode.TabInputTextDiff(first, second);

    emitTabChange('closed', input);
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(promptRequests(f)).toHaveLength(1));

    expect(response(f, 'execute')).toMatchObject({ type: 'plans.execute.response', ok: true });
    await finish(f, operation);
  });

  it('rejects a text-tab closure during asynchronous review even when the document version remains stable', async () => {
    const f = await fixture();
    const plan = await save(f);
    const document = documentFor(plan.path);
    mocks.documents = [document];
    const metadata = deferred(f.models);
    f.provider.getModelsPayload.mockImplementationOnce(() => metadata.promise);
    const reviewing = track(f.provider.handlePlansPrepareRequest(f.webview, 'closing-review', plan.id, options));
    await vi.waitFor(() => expect(f.provider.getModelsPayload).toHaveBeenCalledTimes(1));

    emitTabChange('closed', new vscode.TabInputText(vscode.Uri.file(plan.path)));
    metadata.resolve(f.models);
    await reviewing;

    expect(document).toMatchObject({ version: 1, isClosed: false });
    expect(response(f, 'closing-review')).toMatchObject({ type: 'webview.error', ok: false });
    expect(mocks.ensure).not.toHaveBeenCalled();
  });

  it('bounds cached editor lifetimes and rejects old evidence after it is evicted', async () => {
    const f = await fixture();
    const documents = Array.from({ length: 201 }, (_, index) =>
      documentFor(path.join(f.workspace, `cached-${index}.md`))
    );
    mocks.documents = documents;
    const first = f.provider.readPlanEditorBuffer(documents[0].uri.fsPath);
    for (const document of documents.slice(1)) f.provider.readPlanEditorBuffer(document.uri.fsPath);

    expect(f.provider.planEditorLifetimes.size).toBe(200);
    expect(first.isCurrent()).toBe(false);
    expect(f.provider.readPlanEditorBuffer(documents.at(-1)!.uri.fsPath).isCurrent()).toBe(true);
    emitTabChange('closed', new vscode.TabInputText(vscode.Uri.file(path.join(f.workspace, 'never-reviewed.md'))));
    expect(f.provider.planEditorLifetimes.size).toBe(200);
  });

  it('unsubscribes from tab events and releases cached editor lifetime evidence on disposal', async () => {
    const f = await fixture();
    const plan = await save(f);
    mocks.documents = [documentFor(plan.path)];
    await prepare(f, plan);
    expect(mocks.tabSubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.tabListeners.size).toBe(1);
    expect(f.provider.planEditorLifetimes.size).toBe(1);

    f.provider.dispose();

    expect(mocks.tabDispose).toHaveBeenCalledTimes(1);
    expect(mocks.tabListeners.size).toBe(0);
    expect(f.provider.planEditorLifetimes.size).toBe(0);
    emitTabChange('closed', new vscode.TabInputText(vscode.Uri.file(plan.path)));
    expect(f.provider.planEditorLifetimes.size).toBe(0);
  });

  it('ignores untitled documents even when their fsPath matches a saved plan', async () => {
    const f = await fixture();
    const plan = await save(f);
    mocks.documents = [documentFor(plan.path, 'Untrusted untitled replacement', true, 'untitled')];

    expect(await prepare(f, plan)).toMatchObject({ text: body, dirty: false });
  });

  it('verifies approval again after selection persistence and rejects a disk edit in that interval', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan);
    const persistence = deferred<void>(undefined);
    f.workspaceState.update.mockImplementation((key: string) =>
      key === 'opencodeUI.planRuns' ? Promise.resolve() : persistence.promise
    );
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(f.workspaceState.update).toHaveBeenCalledTimes(2));
    await writeFile(plan.path, 'Edited while startup was awaiting persistence.', 'utf8');
    persistence.resolve();
    await operation;

    expect(response(f, 'execute')).toMatchObject({ type: 'webview.error', ok: false, error: expect.stringContaining('changed') });
    expect(f.provider.fetchV2AgentSummaries).toHaveBeenCalledTimes(3);
    expect(f.provider.currentRun).toBeUndefined();
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(promptRequests(f)).toHaveLength(0);
  });

  it('rejects a preparation that expires while selection persistence is pending', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan);
    const persistence = deferred<void>(undefined);
    f.workspaceState.update.mockImplementation(() => persistence.promise);
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(f.workspaceState.update).toHaveBeenCalledTimes(2));
    vi.spyOn(Date, 'now').mockReturnValue(preparation.expiresAt);
    persistence.resolve();
    await operation;

    expect(response(f, 'execute')).toMatchObject({ type: 'webview.error', ok: false, error: expect.stringContaining('expired') });
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(promptRequests(f)).toHaveLength(0);
  });

  it('rechecks workspace trust after native model metadata resolves during the second approval verification', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan);
    const metadata = deferred(f.models);
    f.provider.getModelsPayload
      .mockResolvedValueOnce(structuredClone(f.models))
      .mockImplementationOnce(() => metadata.promise);
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(f.provider.getModelsPayload).toHaveBeenCalledTimes(3));
    mocks.trusted = false;
    metadata.resolve(f.models);
    f.stream.resolve('done');
    await operation;

    expect(response(f, 'execute')).toMatchObject({ type: 'webview.error', ok: false });
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(promptRequests(f)).toHaveLength(0);
    expect(f.provider.currentRun).toBeUndefined();
  });

  it('reuses a verified source session only when its native status is idle', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan, { ...options, sessionMode: 'source' });
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(promptRequests(f)).toHaveLength(1));

    expect(promptRequests(f)[0][0]).toBe(`/session/${sourceSessionId}/prompt_async`);
    expect(f.provider.requestServeJson.mock.calls.some(([pathname, request]: [string, { method?: string }]) =>
      pathname === '/session' && request?.method === 'POST'
    )).toBe(false);
    expect(f.provider.getActiveRunSnapshot()).toMatchObject({ sessionId: sourceSessionId, startedNewSession: false });
    await finish(f, operation);
  });

  it.each(['busy', 'retry'] as const)('refuses a %s native source session before acknowledging execution', async (type) => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan, { ...options, sessionMode: 'source' });
    f.native.statuses[sourceSessionId] = { type };

    await execute(f, preparation);

    expect(response(f, 'execute')).toMatchObject({ type: 'webview.error', ok: false });
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(promptRequests(f)).toHaveLength(0);
  });

  it('rechecks the source session workspace at execution even when the saved plan is local', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan, { ...options, sessionMode: 'source' });
    f.native.info.directory = f.otherWorkspace;

    await execute(f, preparation);

    expect(response(f, 'execute')).toMatchObject({ type: 'webview.error', ok: false });
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(promptRequests(f)).toHaveLength(0);
  });
});

describe('Plan host startup cancellation and persistence', () => {
  it('reserves startup while selections persist and rejects saves until an explicit cancellation', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan);
    const preview = await source(f, 'second-source');
    const persistence = deferred<void>(undefined);
    f.workspaceState.update.mockImplementation(() => persistence.promise);
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(f.workspaceState.update).toHaveBeenCalledTimes(2));

    await f.provider.handlePlansCreateRequest(f.webview, 'save-during-start', preview.sourceId, 'Blocked plan');
    expect(response(f, 'save-during-start')).toMatchObject({ type: 'webview.error', ok: false });
    expect(f.provider.runStartReservation?.requestId).toBe('execute');
    expect(f.provider.currentRun).toBeUndefined();
    await f.provider.handleRunStopRequest(f.webview, 'stop-before-ack');
    persistence.resolve();
    await operation;

    expect(response(f, 'execute')).toMatchObject({ type: 'webview.error', ok: false, error: expect.stringContaining('cancelled') });
    expect(response(f, 'stop-before-ack')).toMatchObject({ type: 'run.stop.response', ok: true, payload: { stopped: true } });
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(f.provider.runStartReservation).toBeUndefined();
    expect(f.provider.planRunRecords.size).toBe(0);
    await f.provider.handlePlansCreateRequest(f.webview, 'save-after-cancel', preview.sourceId, 'Now allowed');
    expect(response(f, 'save-after-cancel').ok).toBe(true);
  });

  it('holds the Plan save lock across native source verification and blocks task starts and resource writes', async () => {
    const f = await fixture();
    const preview = await source(f);
    const nativeRead = deferred<any[]>([]);
    const read = f.provider.requestServeJson.getMockImplementation();
    f.provider.requestServeJson.mockImplementation((pathname: string, request: unknown) =>
      pathname.endsWith('/message') ? nativeRead.promise : read(pathname, request)
    );
    const saving = track(f.provider.handlePlansCreateRequest(f.webview, 'saving', preview.sourceId, 'Approved cache repair'));
    await vi.waitFor(() => expect(f.provider.planMutationPending).toBe(true));

    await f.provider.handleRunStartRequest(f.webview, 'run-during-save', { message: 'Run', model: options.model, agent: options.agent });
    await f.provider.handleResourceConfigurationCreateRequest(f.webview, 'resource-during-save', 'agent', 'workspace', 'blocked');
    await f.provider.handlePlansCreateRequest(f.webview, 'second-save', preview.sourceId, 'Duplicate');

    expect(response(f, 'run-during-save')).toMatchObject({ type: 'webview.error', ok: false, error: expect.stringContaining('creation') });
    expect(response(f, 'resource-during-save')).toMatchObject({ type: 'webview.error', ok: false });
    expect(response(f, 'second-save')).toMatchObject({ type: 'webview.error', ok: false });
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(mocks.open).not.toHaveBeenCalled();
    nativeRead.resolve([assistant()]);
    await saving;
    expect(response(f, 'saving').ok).toBe(true);
    expect(f.provider.planMutationPending).toBe(false);
  });

  it('records stopped instead of leaving running metadata when cancelled during runtime startup', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan);
    const ensure = deferred(runtime);
    mocks.ensure.mockImplementation(() => ensure.promise);
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(mocks.ensure).toHaveBeenCalledTimes(1));
    expect(response(f, 'execute')).toMatchObject({ type: 'plans.execute.response', ok: true });

    await f.provider.handleRunStopRequest(f.webview, 'stop-during-ensure');
    ensure.resolve(runtime);
    await operation;
    await f.provider.planRunPersistence;

    expect(promptRequests(f)).toHaveLength(0);
    expect(f.provider.requestServeJson.mock.calls.some(([pathname]: [string]) => pathname === '/session')).toBe(false);
    expect(f.provider.currentRun).toBeUndefined();
    expect(f.provider.lastTerminalRun).toMatchObject({ requestId: 'execute', outcome: 'stopped' });
    expect((await list(f, 'after-stop')).plans[0].lastRun).toMatchObject({ outcome: 'stopped', completedAt: expect.any(Number) });
    expect((f.state.get('opencodeUI.planRuns') as Record<string, PlanRunRecord>)[plan.id].outcome).toBe('stopped');
  });

  it('aborts local startup before a slow native abort and never sends the reviewed prompt after history resolves', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan, { ...options, sessionMode: 'source' });
    const history = deferred<any[]>([]);
    const abort = deferred<void>(undefined);
    const read = f.provider.requestServeJson.getMockImplementation();
    f.provider.requestServeJson.mockImplementation((pathname: string, request: unknown) =>
      pathname.endsWith('/message') ? history.promise : read(pathname, request)
    );
    const send = f.provider.requestServeNoContent.getMockImplementation();
    f.provider.requestServeNoContent.mockImplementation((pathname: string, request: unknown) =>
      pathname.endsWith('/abort') ? abort.promise : send(pathname, request)
    );
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(f.posted.some((entry) =>
      entry.type === 'run.event' && entry.payload.event.type === 'session'
    )).toBe(true));
    const controller = f.provider.currentRun.controller as AbortController;
    const stopping = track(f.provider.handleRunStopRequest(f.webview, 'slow-stop'));
    await vi.waitFor(() => expect(f.provider.requestServeNoContent).toHaveBeenCalledWith(
      `/session/${sourceSessionId}/abort`, expect.anything()
    ));

    expect(controller.signal.aborted).toBe(true);
    history.resolve([assistant()]);
    await operation;
    expect(promptRequests(f)).toHaveLength(0);
    expect(f.provider.lastTerminalRun.outcome).toBe('stopped');
    abort.resolve();
    await stopping;
    expect(response(f, 'slow-stop')).toMatchObject({ ok: true, payload: { stopped: true } });
  });

  it('rejects a workspace switch during runtime startup without sending a prompt to the old workspace', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan);
    const ensure = deferred(runtime);
    mocks.ensure.mockImplementation(() => ensure.promise);
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(mocks.ensure).toHaveBeenCalledTimes(1));
    mocks.folders = [{ uri: { scheme: 'file', fsPath: f.otherWorkspace } }];
    ensure.resolve(runtime);
    await operation;

    expect(promptRequests(f)).toHaveLength(0);
    expect(f.provider.lastTerminalRun).toMatchObject({ requestId: 'execute', outcome: 'failed' });
    expect(f.posted.findLast((entry) => entry.type === 'run.event').payload.event).toMatchObject({
      type: 'error', error: expect.stringContaining('workspace changed')
    });
  });

  it('does not send a Plan prompt if workspace trust is withdrawn after the execution acknowledgment', async () => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan);
    const ensure = deferred(runtime);
    mocks.ensure.mockImplementation(() => ensure.promise);
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(mocks.ensure).toHaveBeenCalledTimes(1));
    expect(response(f, 'execute')).toMatchObject({ type: 'plans.execute.response', ok: true });
    mocks.trusted = false;
    ensure.resolve(runtime);
    f.stream.resolve('done');
    await operation;

    expect(promptRequests(f)).toHaveLength(0);
    expect(f.provider.lastTerminalRun).toMatchObject({ requestId: 'execute', outcome: 'failed' });
    expect(f.posted.findLast((entry) => entry.type === 'run.event').payload.event).toMatchObject({
      type: 'error', error: expect.stringContaining('trust')
    });
  });

  it.each([
    ['done', 'done'],
    ['stopped', 'stopped'],
    ['failed', new Error('Controlled native failure')]
  ] as const)('persists a %s terminal result and restores it into the next provider', async (outcome, completion) => {
    const f = await fixture();
    const plan = await save(f);
    const preparation = await prepare(f, plan);
    const operation = execute(f, preparation);
    await vi.waitFor(() => expect(promptRequests(f)).toHaveLength(1));
    await finish(f, operation, completion);
    const stored = f.state.get('opencodeUI.planRuns') as Record<string, PlanRunRecord>;
    expect(stored[plan.id]).toMatchObject({
      requestId: 'execute', sessionId: executionSessionId, outcome, completedAt: expect.any(Number)
    });
    expect(f.provider.currentRun).toBeUndefined();
    const next = new SidebarProvider({ fsPath: f.root } as never, f.workspaceState as never, 'local-windows') as any;
    try {
      const posted: any[] = [];
      await next.handlePlansListRequest({ postMessage: async (message: any) => { posted.push(message); return true; } }, 'restored');
      expect(posted[0]).toMatchObject({
        type: 'plans.list.response',
        payload: { snapshot: { plans: [expect.objectContaining({ id: plan.id, lastRun: expect.objectContaining({ outcome }) })] } }
      });
    } finally {
      next.dispose();
    }
  });

  it('renders interrupted persisted running records as unknown and does not invent execution success', async () => {
    const f = await fixture();
    const plan = await save(f);
    f.state.set('opencodeUI.planRuns', {
      [plan.id]: { requestId: 'lost-host-run', startedAt: 10, sessionId: sourceSessionId, outcome: 'running' },
      invalid: { requestId: 'invalid', outcome: 'done' }
    });
    const next = new SidebarProvider({ fsPath: f.root } as never, f.workspaceState as never, 'local-windows') as any;
    try {
      const posted: any[] = [];
      await next.handlePlansListRequest({ postMessage: async (message: any) => { posted.push(message); return true; } }, 'unknown');
      expect(posted[0].payload.snapshot.plans[0].lastRun).toEqual({
        requestId: 'lost-host-run', startedAt: 10, sessionId: sourceSessionId, outcome: 'unknown'
      });
      expect(next.planRunRecords.has('invalid')).toBe(false);
      expect(posted[1].payload).not.toHaveProperty('terminalRun');
      expect(mocks.ensure).not.toHaveBeenCalled();
    } finally {
      next.dispose();
    }
  });
});
