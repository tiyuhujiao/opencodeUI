import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ResourceConfigurationSnapshot,
  ResourceConfigurationSource
} from '../src/shared/resourceConfiguration';

const mocks = vi.hoisted(() => ({
  trusted: true,
  folders: [] as Array<{ uri: { scheme: string; fsPath: string } }>,
  documents: [] as any[],
  open: vi.fn(),
  show: vi.fn(),
  ensure: vi.fn()
}));

vi.mock('vscode', () => {
  class Position {
    public constructor(public line: number, public character: number) {}
  }
  class Range {
    public constructor(public start: Position, public end: Position) {}
  }
  class Selection extends Range {
    public constructor(public anchor: Position, public active: Position) {
      super(anchor, active);
    }
  }
  return {
    workspace: {
      get isTrusted() { return mocks.trusted; },
      get workspaceFolders() { return mocks.folders; },
      get textDocuments() { return mocks.documents; },
      openTextDocument: mocks.open
    },
    window: { showTextDocument: mocks.show },
    Uri: { file: (fsPath: string) => ({ scheme: 'file', fsPath }) },
    Position,
    Range,
    Selection,
    TextEditorRevealType: { InCenterIfOutsideViewport: 2 }
  };
}, { virtual: true });
vi.mock('../src/bridge/serveManager', () => ({
  ensureServeRunning: mocks.ensure,
  restartServeForConfigChange: vi.fn()
}));

import { listResourceConfiguration } from '../src/resourceConfiguration';
import { SidebarProvider } from '../src/webview/SidebarProvider';

const prefix = 'opencode-ui-resource-host-';
const roots = new Set<string>();
const providers: any[] = [];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => { resolve = next; });
  return { promise, resolve };
}

function documentFor(filePath: string, contents: string, dirty = false, scheme = 'file') {
  const lines = contents.split(/\r?\n/);
  return {
    uri: { scheme, fsPath: filePath },
    version: 1,
    isDirty: dirty,
    isClosed: false,
    lineCount: lines.length,
    getText: vi.fn(() => contents),
    lineAt: (line: number) => ({ text: lines[line] ?? '' })
  };
}

async function fixture(contents = '{}\n') {
  const root = await mkdtemp(path.join(tmpdir(), prefix));
  roots.add(root);
  const home = path.join(root, 'home');
  const workspace = path.join(root, 'project');
  const global = path.join(home, '.config', 'opencode');
  await mkdir(global, { recursive: true });
  await mkdir(workspace, { recursive: true });
  const config = path.join(global, 'opencode.jsonc');
  await writeFile(config, contents, 'utf8');
  mocks.folders = [{ uri: { scheme: 'file', fsPath: workspace } }];
  const workspaceState = { get: () => undefined, update: vi.fn(async () => {}) };
  const provider = new SidebarProvider(
    { fsPath: root } as never, workspaceState as never, 'local-windows'
  ) as any;
  providers.push(provider);
  const originalPathContext = provider.getResourceConfigurationPathContext.bind(provider);
  const options = { homeDir: home, workspaceFolder: workspace, env: {} };
  provider.getResourceConfigurationPathContext = () => ({
    ...options,
    canCreate: mocks.trusted
  });
  provider.isV2Runtime = vi.fn(async () => false);
  provider.requestServeJson = vi.fn(async () => []);
  const posted: any[] = [];
  const webview = { postMessage: async (message: unknown) => { posted.push(message); return true; } };
  const editor = { selection: undefined as unknown, revealRange: vi.fn() };
  mocks.open.mockImplementation(async (uri: { fsPath: string }) =>
    documentFor(uri.fsPath, await readFile(uri.fsPath, 'utf8'))
  );
  mocks.show.mockResolvedValue(editor);
  return { provider, posted, webview, root, home, workspace, config, options, editor, workspaceState, originalPathContext };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

function response(f: Fixture, requestId: string) {
  const message = f.posted.find((entry) => entry.requestId === requestId);
  if (!message) throw new Error(`Missing response: ${requestId}`);
  return message;
}

function sourceFor(snapshot: ResourceConfigurationSnapshot, filePath: string): ResourceConfigurationSource {
  const source = snapshot.sources.find((entry) => entry.path === filePath);
  if (!source) throw new Error('Missing issued configuration source.');
  return source;
}

async function load(f: Fixture, kind: 'agents' | 'skills' | 'mcp' = 'mcp') {
  await f.provider.handleResourceConfigurationListRequest(f.webview, 'list', kind);
  return response(f, 'list').payload.snapshot as ResourceConfigurationSnapshot;
}

beforeEach(() => {
  mocks.trusted = true;
  mocks.folders = [];
  mocks.documents = [];
  mocks.open.mockReset();
  mocks.show.mockReset();
  mocks.ensure.mockReset();
});

afterEach(async () => {
  for (const provider of providers.splice(0)) {
    if (!provider.disposed) provider.dispose();
  }
  vi.restoreAllMocks();
  for (const root of roots) {
    const absolute = path.resolve(root);
    if (path.dirname(absolute) !== path.resolve(tmpdir()) || !path.basename(absolute).startsWith(prefix)) {
      throw new Error('Refusing to remove an unexpected test directory.');
    }
    await rm(absolute, { recursive: true, force: true });
  }
  roots.clear();
});

describe('resource configuration host integration', () => {
  it('keeps local files available when native discovery fails without leaking its error body', async () => {
    const f = await fixture();
    f.provider.isV2Runtime.mockResolvedValue(true);
    f.provider.requestServeJson.mockRejectedValue(new Error('native-private-body Authorization=private-token'));

    const snapshot = await load(f);

    expect(sourceFor(snapshot, f.config)).toMatchObject({ kind: 'config', scope: 'global', exists: true });
    expect(snapshot.errors).toContain('OpenCode configuration sources are unavailable.');
    expect(JSON.stringify(f.posted)).not.toContain('native-private-body');
    expect(JSON.stringify(f.posted)).not.toContain('private-token');
    expect(f.provider.requestServeJson).toHaveBeenCalledWith('/config/sources');
    expect(mocks.ensure).not.toHaveBeenCalled();
  });

  it('routes issued sources through the protocol and opens malformed global JSONC at the diagnostic location', async () => {
    const f = await fixture('{\n  "broken":,\n}\n');
    f.provider.handleWebviewMessage(f.webview, {
      type: 'resources.config.list', requestId: 'list', payload: { kind: 'mcp' }
    });
    await vi.waitFor(() => expect(f.posted.some((entry) => entry.requestId === 'list')).toBe(true));
    const source = sourceFor(response(f, 'list').payload.snapshot, f.config);
    await f.provider.handleResourceConfigurationValidateRequest(f.webview, 'check', 'mcp', source.id);
    const diagnostic = response(f, 'check').payload.diagnostics[0];
    expect(diagnostic).toMatchObject({ line: 2 });
    expect(diagnostic.column).toBeGreaterThan(1);

    f.provider.handleWebviewMessage(f.webview, {
      type: 'resources.config.open', requestId: 'open',
      payload: { kind: 'mcp', sourceId: source.id, line: diagnostic.line, column: diagnostic.column }
    });
    await vi.waitFor(() => expect(f.posted.some((entry) => entry.requestId === 'open')).toBe(true));

    expect(response(f, 'open')).toMatchObject({
      type: 'resources.config.open.response', ok: true, payload: { sourceId: source.id, path: f.config }
    });
    expect(mocks.open).toHaveBeenCalledWith({ scheme: 'file', fsPath: f.config });
    expect(mocks.show).toHaveBeenCalledWith(expect.anything(), { preview: false, preserveFocus: false });
    expect(f.editor.selection).toMatchObject({
      anchor: { line: diagnostic.line - 1, character: diagnostic.column - 1 },
      active: { line: diagnostic.line - 1, character: diagnostic.column - 1 }
    });
    expect(f.editor.revealRange).toHaveBeenCalledWith(expect.objectContaining({
      start: { line: diagnostic.line - 1, character: diagnostic.column - 1 }
    }), 2);
  });

  it('rejects unknown IDs and raw paths instead of opening an arbitrary host file', async () => {
    const f = await fixture();
    await load(f);

    await f.provider.handleResourceConfigurationOpenRequest(f.webview, 'unknown', 'mcp', 'a'.repeat(64));
    await f.provider.handleResourceConfigurationOpenRequest(f.webview, 'raw-path', 'mcp', f.config);

    for (const requestId of ['unknown', 'raw-path']) {
      expect(response(f, requestId)).toMatchObject({ type: 'webview.error', ok: false });
    }
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.show).not.toHaveBeenCalled();
  });

  it('checks an opened unsaved buffer rather than the valid file on disk', async () => {
    const f = await fixture();
    const source = sourceFor(await load(f), f.config);
    mocks.documents = [documentFor(f.config, '{\n  "broken":,\n}\n', true)];

    await f.provider.handleResourceConfigurationValidateRequest(f.webview, 'check-buffer', 'mcp', source.id);

    expect(response(f, 'check-buffer')).toMatchObject({
      type: 'resources.config.validate.response',
      payload: { sourceId: source.id, dirty: true, diagnostics: [expect.objectContaining({ line: 2 })] }
    });
    expect(await readFile(f.config, 'utf8')).toBe('{}\n');
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('ignores an untitled buffer even when its fsPath matches a listed file', async () => {
    const f = await fixture();
    const source = sourceFor(await load(f), f.config);
    mocks.documents = [documentFor(f.config, '{broken', true, 'untitled')];

    await f.provider.handleResourceConfigurationValidateRequest(f.webview, 'check-disk', 'mcp', source.id);

    expect(response(f, 'check-disk')).toMatchObject({
      type: 'resources.config.validate.response',
      payload: { dirty: false, diagnostics: [] }
    });
  });

  it('rejects a syntax-check result when the document version changes during the read', async () => {
    const f = await fixture();
    const source = sourceFor(await load(f), f.config);
    const document = documentFor(f.config, '{broken', true);
    document.getText.mockImplementation(() => { document.version += 1; return '{broken'; });
    mocks.documents = [document];

    await f.provider.handleResourceConfigurationValidateRequest(f.webview, 'changed', 'mcp', source.id);

    expect(response(f, 'changed')).toMatchObject({
      type: 'webview.error', ok: false, error: expect.stringContaining('document changed')
    });
    expect(f.posted.some((entry) => entry.type === 'resources.config.validate.response')).toBe(false);
  });

  it('rejects an old buffer when the editor document is closed and reopened at the same path', async () => {
    const f = await fixture();
    const source = sourceFor(await load(f), f.config);
    const document = documentFor(f.config, '{broken', true);
    document.getText.mockImplementation(() => {
      document.isClosed = true;
      mocks.documents = [documentFor(f.config, '{}\n', false)];
      return '{broken';
    });
    mocks.documents = [document];

    await f.provider.handleResourceConfigurationValidateRequest(f.webview, 'reopened', 'mcp', source.id);

    expect(response(f, 'reopened')).toMatchObject({ type: 'webview.error', ok: false });
    expect(f.posted.some((entry) => entry.type === 'resources.config.validate.response')).toBe(false);
  });

  it('updates the saved state when an unchanged buffer is saved while syntax checking is pending', async () => {
    const f = await fixture();
    const source = sourceFor(await load(f), f.config);
    const document = documentFor(f.config, '{}\n', true);
    document.getText.mockImplementation(() => {
      queueMicrotask(() => { document.isDirty = false; });
      return '{}\n';
    });
    mocks.documents = [document];

    await f.provider.handleResourceConfigurationValidateRequest(f.webview, 'saved', 'mcp', source.id);

    expect(response(f, 'saved')).toMatchObject({
      type: 'resources.config.validate.response', payload: { dirty: false, diagnostics: [] }
    });
  });

  it('makes a newly created definition immediately available without a manual list refresh', async () => {
    const f = await fixture();
    await load(f, 'agents');
    await f.provider.handleResourceConfigurationCreateRequest(
      f.webview, 'create-now', 'agent', 'workspace', 'immediate', 'primary'
    );
    const source = response(f, 'create-now').payload.source;

    await f.provider.handleResourceConfigurationOpenRequest(f.webview, 'open-now', 'agents', source.id);

    expect(response(f, 'open-now')).toMatchObject({
      type: 'resources.config.open.response', ok: true, payload: { sourceId: source.id, path: source.path }
    });
    expect(mocks.show).toHaveBeenCalledTimes(2);
  });

  it('replaces a missing config source in every loaded resource view after creation', async () => {
    const f = await fixture();
    for (const kind of ['agents', 'skills', 'mcp']) {
      await f.provider.handleResourceConfigurationListRequest(f.webview, `list-${kind}`, kind);
    }
    await f.provider.handleResourceConfigurationCreateRequest(f.webview, 'create-config', 'config', 'workspace');
    const source = response(f, 'create-config').payload.source;
    for (const kind of ['agents', 'skills', 'mcp']) {
      expect(f.provider.resourceConfigurationSnapshots.get(kind).sources.find(
        (entry: ResourceConfigurationSource) => entry.id === source.id
      )).toMatchObject({ exists: true });
    }

    await f.provider.handleResourceConfigurationOpenRequest(f.webview, 'open-config', 'mcp', source.id);
    await f.provider.handleResourceConfigurationValidateRequest(f.webview, 'check-config', 'skills', source.id);

    expect(response(f, 'open-config').ok).toBe(true);
    expect(response(f, 'check-config')).toMatchObject({
      type: 'resources.config.validate.response', payload: { diagnostics: [] }
    });
  });

  it('does not let an in-flight old list discard a source created after that list began', async () => {
    const f = await fixture();
    const older = await load(f, 'agents');
    const gate = deferred<ResourceConfigurationSnapshot>();
    f.provider.readResourceConfigurationSnapshot = () => gate.promise;
    const listing = f.provider.handleResourceConfigurationListRequest(f.webview, 'old-list', 'agents');
    await f.provider.handleResourceConfigurationCreateRequest(
      f.webview, 'create-after-list', 'agent', 'workspace', 'after-list'
    );
    const source = response(f, 'create-after-list').payload.source;
    gate.resolve(older);
    await listing;

    await f.provider.handleResourceConfigurationOpenRequest(f.webview, 'open-after-list', 'agents', source.id);

    expect(response(f, 'open-after-list').ok).toBe(true);
  });

  it('creates an exclusive native definition, opens it in the IDE, and never overwrites a duplicate', async () => {
    const f = await fixture();
    const target = path.join(f.workspace, '.opencode', 'agents', 'review.md');

    await f.provider.handleResourceConfigurationCreateRequest(f.webview, 'create', 'agent', 'workspace', 'review', 'subagent');
    const original = await readFile(target, 'utf8');

    expect(original).toContain('mode: subagent');
    expect(response(f, 'create')).toMatchObject({
      type: 'resources.config.create.response', ok: true,
      payload: { source: { kind: 'agent', scope: 'workspace', path: target, exists: true } }
    });
    expect(mocks.open).toHaveBeenCalledWith({ scheme: 'file', fsPath: target });
    expect(mocks.show).toHaveBeenCalledTimes(1);
    expect(f.provider.resourceConfigurationMutationPending).toBe(false);

    await f.provider.handleResourceConfigurationCreateRequest(f.webview, 'duplicate', 'agent', 'workspace', 'review', 'primary');

    expect(response(f, 'duplicate')).toMatchObject({ type: 'webview.error', ok: false });
    expect(await readFile(target, 'utf8')).toBe(original);
    expect(mocks.show).toHaveBeenCalledTimes(1);
    expect(f.provider.resourceConfigurationMutationPending).toBe(false);
  });

  it('refuses creation for untrusted workspaces, active tasks, and an existing creation lock', async () => {
    const f = await fixture();
    mocks.trusted = false;
    await f.provider.handleResourceConfigurationCreateRequest(f.webview, 'untrusted', 'agent', 'workspace', 'blocked');
    mocks.trusted = true;
    f.provider.currentRun = { requestId: 'active' };
    await f.provider.handleResourceConfigurationCreateRequest(f.webview, 'active', 'agent', 'workspace', 'blocked');
    f.provider.currentRun = undefined;
    f.provider.resourceConfigurationMutationPending = true;
    await f.provider.handleResourceConfigurationCreateRequest(f.webview, 'locked', 'agent', 'workspace', 'blocked');
    f.provider.resourceConfigurationMutationPending = false;

    for (const requestId of ['untrusted', 'active', 'locked']) {
      expect(response(f, requestId)).toMatchObject({ type: 'webview.error', ok: false });
    }
    await expect(readFile(path.join(f.workspace, '.opencode', 'agents', 'blocked.md'), 'utf8'))
      .rejects.toMatchObject({ code: 'ENOENT' });
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('holds the creation lock through IDE opening and rejects task starts and concurrent creation', async () => {
    const f = await fixture();
    const gate = deferred<ReturnType<typeof documentFor>>();
    const target = path.join(f.workspace, '.opencode', 'skills', 'review', 'SKILL.md');
    mocks.open.mockImplementationOnce(() => gate.promise);
    const creation = f.provider.handleResourceConfigurationCreateRequest(f.webview, 'create', 'skill', 'workspace', 'review');
    await vi.waitFor(() => expect(mocks.open).toHaveBeenCalled());

    await f.provider.handleRunStartRequest(f.webview, 'run', { message: 'Run', model: 'provider/model', agent: 'build' });
    await f.provider.handleResourceConfigurationCreateRequest(f.webview, 'second', 'skill', 'workspace', 'other');

    expect(response(f, 'run')).toMatchObject({ type: 'webview.error', ok: false, error: expect.stringContaining('creation') });
    expect(response(f, 'second')).toMatchObject({ type: 'webview.error', ok: false });
    expect(f.provider.currentRun).toBeUndefined();
    expect(f.provider.resourceConfigurationMutationPending).toBe(true);
    expect(mocks.ensure).not.toHaveBeenCalled();
    gate.resolve(documentFor(target, await readFile(target, 'utf8')));
    await creation;
    expect(response(f, 'create').ok).toBe(true);
    expect(f.provider.resourceConfigurationMutationPending).toBe(false);
  });

  it('reserves task startup during selection persistence and blocks file creation until cancellation', async () => {
    const f = await fixture();
    const persistence = deferred<void>();
    f.workspaceState.update.mockImplementation(() => persistence.promise);
    const run = f.provider.handleRunStartRequest(f.webview, 'run', { message: 'Run', model: 'provider/model', agent: 'build' });
    await vi.waitFor(() => expect(f.workspaceState.update).toHaveBeenCalledTimes(2));
    const target = path.join(f.workspace, '.opencode', 'agents', 'review.md');
    await f.provider.handleResourceConfigurationCreateRequest(f.webview, 'create', 'agent', 'workspace', 'review');

    expect(f.provider.runStartReservation?.requestId).toBe('run');
    expect(response(f, 'create')).toMatchObject({ type: 'webview.error', ok: false });
    expect(mocks.open).not.toHaveBeenCalled();
    await expect(readFile(target, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    await f.provider.handleRunStopRequest(f.webview, 'stop');

    persistence.resolve();
    await run;

    expect(response(f, 'run')).toMatchObject({ type: 'webview.error', ok: false, error: expect.stringContaining('cancelled') });
    expect(f.provider.currentRun).toBeUndefined();
    expect(f.provider.runStartReservation).toBeUndefined();
    expect(mocks.ensure).not.toHaveBeenCalled();
    await f.provider.handleResourceConfigurationCreateRequest(f.webview, 'create-after-cancel', 'agent', 'workspace', 'review');
    expect(response(f, 'create-after-cancel').ok).toBe(true);
  });

  it('keeps the latest issued snapshot when an older list finishes later', async () => {
    const f = await fixture();
    const older = await listResourceConfiguration('agents', { ...f.options, canCreate: true });
    const target = path.join(f.workspace, '.opencode', 'agents', 'fresh.md');
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, '---\ndescription: Fresh.\nmode: primary\n---\n\nFresh.\n', 'utf8');
    const latest = await listResourceConfiguration('agents', { ...f.options, canCreate: true });
    const freshSource = sourceFor(latest, target);
    const gate = deferred<ResourceConfigurationSnapshot>();
    f.provider.readResourceConfigurationSnapshot = vi.fn()
      .mockImplementationOnce(() => gate.promise)
      .mockResolvedValueOnce(latest);
    const first = f.provider.handleResourceConfigurationListRequest(f.webview, 'old', 'agents');
    await f.provider.handleResourceConfigurationListRequest(f.webview, 'new', 'agents');
    gate.resolve(older);
    await first;

    expect(f.provider.resourceConfigurationSnapshots.get('agents')).toBe(latest);
    await f.provider.handleResourceConfigurationOpenRequest(f.webview, 'open-fresh', 'agents', freshSource.id);
    expect(response(f, 'open-fresh')).toMatchObject({ type: 'resources.config.open.response', ok: true });
    expect(mocks.open).toHaveBeenCalledWith({ scheme: 'file', fsPath: target });
  });

  it('suppresses delayed list results after disposal', async () => {
    const f = await fixture();
    const snapshot = await listResourceConfiguration('mcp', f.options);
    const gate = deferred<ResourceConfigurationSnapshot>();
    f.provider.readResourceConfigurationSnapshot = () => gate.promise;
    const listing = f.provider.handleResourceConfigurationListRequest(f.webview, 'late', 'mcp');
    f.provider.dispose();
    gate.resolve(snapshot);
    await listing;

    expect(f.posted).toEqual([]);
    expect(f.provider.resourceConfigurationSnapshots.size).toBe(0);
  });

  it('does not reveal or acknowledge a created document after disposal while IDE opening is pending', async () => {
    const f = await fixture();
    const gate = deferred<ReturnType<typeof documentFor>>();
    const target = path.join(f.workspace, '.opencode', 'agents', 'review.md');
    mocks.open.mockImplementationOnce(() => gate.promise);
    const creation = f.provider.handleResourceConfigurationCreateRequest(f.webview, 'create', 'agent', 'workspace', 'review');
    await vi.waitFor(() => expect(mocks.open).toHaveBeenCalled());
    f.provider.dispose();
    gate.resolve(documentFor(target, await readFile(target, 'utf8')));
    await creation;

    expect(mocks.show).not.toHaveBeenCalled();
    expect(f.posted).toEqual([]);
    expect(f.provider.resourceConfigurationMutationPending).toBe(false);
  });

  it('limits project creation context to filesystem workspace URIs and honors workspace trust', async () => {
    const f = await fixture();
    expect(f.originalPathContext()).toMatchObject({ workspaceFolder: f.workspace, canCreate: true });
    mocks.folders = [{ uri: { scheme: 'vscode-vfs', fsPath: f.workspace } }];
    expect(f.originalPathContext()).toMatchObject({ workspaceFolder: undefined, canCreate: true });
    mocks.trusted = false;
    expect(f.originalPathContext().canCreate).toBe(false);
    mocks.trusted = true;
    f.provider.isSupportedHost = () => false;
    expect(f.originalPathContext().canCreate).toBe(false);
  });
});
