import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlanWorkflow, type VerifiedPlanSource } from '../src/planWorkflow';
import { PlanFileStore } from '../src/planFiles';
import { PLAN_REVIEW_TTL_MS, PLAN_TEXT_MAX_CHARS, type PlanExecutionOptions } from '../src/shared/plans';

const prefix = 'opencode-plan-workflow-';
const roots: string[] = [];
const workflows: PlanWorkflow[] = [];
const sourceSessionId = 'ses-source';
const sourceMessageId = 'msg-source';
const body = '  # Scope\r\n\r\n- Repair the cache.  \r\n\r\n## Acceptance\r\n- Observe the cache tests.\r\n';
const defaultOptions: PlanExecutionOptions = { model: 'fixture/model', agent: 'build', sessionMode: 'new' };

type EditorState = {
  text: string;
  dirty: boolean;
  version: number;
  closed: boolean;
};

function key(value: string): string {
  const absolute = path.resolve(value);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

function assertWithin(root: string, target: string): void {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('The test target is outside its owned temporary directory.');
  }
}

async function moveWithin(root: string, from: string, to: string): Promise<void> {
  assertWithin(root, from);
  assertWithin(root, to);
  await fs.rename(path.resolve(from), path.resolve(to));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => { resolve = next; });
  return { promise, resolve };
}

async function fixture() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), prefix)));
  roots.push(root);
  const workspace = path.join(root, 'workspace');
  const otherWorkspace = path.join(root, 'other-workspace');
  await fs.mkdir(workspace);
  await fs.mkdir(otherWorkspace);
  const state = {
    workspace: workspace as string | undefined,
    trusted: true,
    source: {
      sessionId: sourceSessionId,
      messageId: sourceMessageId,
      title: '  Repair cache invalidation  ',
      text: body
    } satisfies VerifiedPlanSource
  };
  const buffers = new Map<string, EditorState>();
  const readSource = vi.fn(async () => ({ ...state.source }));
  const readBuffer = vi.fn((filePath: string) => {
    const current = buffers.get(key(filePath));
    if (!current || current.closed) return undefined;
    const version = current.version;
    return {
      text: current.text,
      dirty: current.dirty,
      isCurrent: () => !current.closed && buffers.get(key(filePath)) === current && current.version === version
    };
  });
  const validateOptions = vi.fn(async (_options: PlanExecutionOptions, _plan: unknown) => {});
  const workflow = new PlanWorkflow({
    workspaceFolder: () => state.workspace,
    canCreate: () => state.trusted,
    readSource,
    readBuffer,
    validateOptions
  });
  workflows.push(workflow);
  const open = (filePath: string, text = body, dirty = false) => {
    const editor = { text, dirty, version: 1, closed: false };
    buffers.set(key(filePath), editor);
    return editor;
  };
  return { root, workspace, otherWorkspace, state, buffers, readSource, readBuffer, validateOptions, workflow, open };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function savedFixture() {
  const f = await fixture();
  const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
  const plan = await f.workflow.create(preview.sourceId, 'Approved cache repair');
  return { ...f, preview, plan };
}

function blockOptions(f: Fixture) {
  const entered = deferred<void>();
  const gate = deferred<void>();
  f.validateOptions.mockImplementationOnce(async () => {
    entered.resolve();
    await gate.promise;
  });
  return { entered, gate };
}

afterEach(async () => {
  for (const workflow of workflows.splice(0)) workflow.dispose();
  vi.restoreAllMocks();
  const temporaryRoot = await fs.realpath(tmpdir());
  for (const root of roots.splice(0)) {
    const absolute = path.resolve(root);
    const actual = await fs.realpath(absolute);
    assertWithin(temporaryRoot, actual);
    if (key(path.dirname(actual)) !== key(temporaryRoot) || !path.basename(actual).startsWith(prefix)) {
      throw new Error('Refusing to remove an unexpected test directory.');
    }
    await fs.rm(absolute, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
});

describe('plan workflow source review', () => {
  it.each(['workspace', 'dispose'] as const)('rejects a %s change while file creation finishes and retains the saved files', async (change) => {
    const f = await fixture();
    const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
    const original = PlanFileStore.prototype.create;
    vi.spyOn(PlanFileStore.prototype, 'create').mockImplementationOnce(async function (this: PlanFileStore, input) {
      const plan = await original.call(this, input);
      if (change === 'workspace') f.state.workspace = f.otherWorkspace;
      else f.workflow.dispose();
      return plan;
    });

    await expect(f.workflow.create(preview.sourceId, 'Saved before the transition'))
      .rejects.toThrow(change === 'workspace' ? 'workspace changed' : 'no longer available');
    const saved = await new PlanFileStore(f.workspace).list();
    expect(saved.plans).toHaveLength(1);
    expect(await fs.readFile(saved.plans[0].path, 'utf8')).toBe(body);
  });

  it.each(['workspace', 'dispose'] as const)('rejects a %s change while a saved file is being resolved', async (change) => {
    const f = await savedFixture();
    const original = PlanFileStore.prototype.resolve;
    vi.spyOn(PlanFileStore.prototype, 'resolve').mockImplementationOnce(async function (this: PlanFileStore, id) {
      const plan = await original.call(this, id);
      if (change === 'workspace') f.state.workspace = f.otherWorkspace;
      else f.workflow.dispose();
      return plan;
    });

    await expect(f.workflow.resolve(f.plan.id))
      .rejects.toThrow(change === 'workspace' ? 'workspace changed' : 'no longer available');
    expect(await fs.readFile(f.plan.path, 'utf8')).toBe(body);
  });

  it('requires a workspace and lists without creating files or reading native responses', async () => {
    const f = await fixture();
    expect(await f.workflow.list(false)).toEqual({
      workspaceAvailable: true, canCreate: false, plans: [], errors: [], truncated: false
    });
    await expect(fs.lstat(path.join(f.workspace, '.opencode'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(f.readSource).not.toHaveBeenCalled();
    f.state.workspace = undefined;
    expect(await f.workflow.list(true)).toEqual({
      workspaceAvailable: false, canCreate: false, plans: [], errors: [], truncated: false
    });
    await expect(f.workflow.source(sourceSessionId, sourceMessageId)).rejects.toThrow('Open a workspace');
  });

  it('does not override the storage safety gate with the caller trusted flag', async () => {
    const f = await fixture();
    await fs.mkdir(path.join(f.workspace, '.opencode'));
    const unsafeDirectory = path.join(f.workspace, '.opencode', 'ui-plans');
    await fs.writeFile(unsafeDirectory, 'This is a regular file, not a plan directory.', 'utf8');
    expect(await f.workflow.list(true)).toMatchObject({ canCreate: false, plans: [], errors: [expect.any(String)] });
    expect(await fs.readFile(unsafeDirectory, 'utf8')).toBe('This is a regular file, not a plan directory.');
  });

  it('reviews a canonical response, preserves exact body bytes and restores saved provenance', async () => {
    const f = await fixture();
    const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
    expect(preview).toMatchObject({
      sessionId: sourceSessionId, messageId: sourceMessageId, title: 'Repair cache invalidation', text: body
    });
    expect(preview.sourceId).toMatch(/^[0-9a-f-]{36}$/);
    const plan = await f.workflow.create(preview.sourceId, 'Approved cache repair');
    expect(await fs.readFile(plan.path, 'utf8')).toBe(body);
    expect(plan).toMatchObject({
      title: 'Approved cache repair', sourceSessionId, sourceMessageId
    });
    expect(f.readSource).toHaveBeenCalledTimes(2);
    expect(f.readSource).toHaveBeenLastCalledWith(sourceSessionId, sourceMessageId);
    expect((await f.workflow.list(true)).plans).toMatchObject([{ id: plan.id, title: plan.title }]);
    const restored = new PlanWorkflow({
      workspaceFolder: () => f.workspace,
      canCreate: () => f.state.trusted,
      readSource: f.readSource,
      readBuffer: f.readBuffer,
      validateOptions: f.validateOptions
    });
    workflows.push(restored);
    await restored.list(true);
    await expect(restored.resolve(plan.id)).resolves.toMatchObject({ id: plan.id, sourceSessionId, sourceMessageId });
  });

  it('clones source previews and bounds the suggested title without changing source text', async () => {
    const f = await fixture();
    f.state.source.title = `  ${'t'.repeat(200)}  `;
    const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
    expect(preview.title).toHaveLength(160);
    const sourceId = preview.sourceId;
    preview.text = 'Caller changed the preview DTO.';
    preview.sessionId = 'wrong-session';
    preview.messageId = 'wrong-message';
    const plan = await f.workflow.create(sourceId, 'User edited title');
    expect(await fs.readFile(plan.path, 'utf8')).toBe(body);
    expect(plan).toMatchObject({ sourceSessionId, sourceMessageId, title: 'User edited title' });
    f.state.source.title = ' ';
    expect((await f.workflow.source(sourceSessionId, sourceMessageId)).title).toBe('Plan');
  });

  it('rechecks creation permission after source I/O without writing a file', async () => {
    const f = await fixture();
    const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
    f.readSource.mockImplementationOnce(async () => {
      f.state.trusted = false;
      return { ...f.state.source };
    });
    await expect(f.workflow.create(preview.sourceId, 'No longer approved to save')).rejects.toThrow('trust');
    await expect(fs.lstat(path.join(f.workspace, '.opencode'))).rejects.toMatchObject({ code: 'ENOENT' });
    f.state.trusted = true;
    await expect(f.workflow.create(preview.sourceId, 'Cannot reuse the review')).rejects.toThrow('review expired');
  });

  it.each(['sessionId', 'messageId'] as const)('rejects a returned source with a mismatched %s', async (field) => {
    const f = await fixture();
    f.state.source[field] = 'different-native-identity';
    await expect(f.workflow.source(sourceSessionId, sourceMessageId)).rejects.toThrow('no longer available');
    expect((await f.workflow.list(true)).plans).toEqual([]);
  });

  it.each(['', ' ', 'x'.repeat(PLAN_TEXT_MAX_CHARS + 1), 'bad\0source'])('rejects an invalid canonical source body', async (text) => {
    const f = await fixture();
    f.state.source.text = text;
    await expect(f.workflow.source(sourceSessionId, sourceMessageId)).rejects.toThrow('must contain text');
    await expect(fs.lstat(path.join(f.workspace, '.opencode'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('expires source tokens at their deadline and never revives them from an edited DTO', async () => {
    const f = await fixture();
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
    expect(preview.expiresAt).toBe(1_000 + PLAN_REVIEW_TTL_MS);
    const deadline = preview.expiresAt;
    preview.expiresAt = Number.MAX_SAFE_INTEGER;
    now.mockReturnValue(deadline);
    await expect(f.workflow.create(preview.sourceId, 'Plan')).rejects.toThrow('review expired');
    now.mockReturnValue(1_000);
    await expect(f.workflow.create(preview.sourceId, 'Plan')).rejects.toThrow('review expired');
    expect(f.readSource).toHaveBeenCalledTimes(1);
  });

  it.each(['text', 'sessionId', 'messageId', 'read-error', 'invalid-title'] as const)(
    'consumes source tokens even when creation fails for %s', async (failure) => {
      const f = await fixture();
      const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
      if (failure === 'read-error') f.readSource.mockRejectedValueOnce(new Error('Source unavailable.'));
      else if (failure !== 'invalid-title') f.state.source[failure] += 'changed';
      await expect(f.workflow.create(preview.sourceId, failure === 'invalid-title' ? '' : 'Plan')).rejects.toThrow();
      f.state.source = { sessionId: sourceSessionId, messageId: sourceMessageId, title: 'Plan', text: body };
      await expect(f.workflow.create(preview.sourceId, 'Retry')).rejects.toThrow('review expired');
      expect((await f.workflow.list(true)).plans).toEqual([]);
    }
  );

  it('consumes a source synchronously before a concurrent creation can reuse it', async () => {
    const f = await fixture();
    const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
    const entered = deferred<void>();
    const gate = deferred<VerifiedPlanSource>();
    f.readSource.mockImplementationOnce(async () => {
      entered.resolve();
      return gate.promise;
    });
    const pending = f.workflow.create(preview.sourceId, 'First creation');
    await entered.promise;
    await expect(f.workflow.create(preview.sourceId, 'Duplicate creation')).rejects.toThrow('review expired');
    gate.resolve({ ...f.state.source });
    const plan = await pending;
    expect((await f.workflow.list(true)).plans.map((entry) => entry.id)).toEqual([plan.id]);
  });

  it.each(['workspace', 'dispose'] as const)('rejects a %s transition while rechecking a source for creation', async (change) => {
    const f = await fixture();
    const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
    const entered = deferred<void>();
    const gate = deferred<void>();
    f.readSource.mockImplementationOnce(async () => {
      entered.resolve();
      await gate.promise;
      return { ...f.state.source };
    });
    const pending = f.workflow.create(preview.sourceId, 'Plan');
    await entered.promise;
    if (change === 'workspace') f.state.workspace = f.otherWorkspace;
    else f.workflow.dispose();
    gate.resolve();
    await expect(pending).rejects.toThrow(change === 'workspace' ? 'workspace changed' : 'no longer available');
    await expect(f.workflow.create(preview.sourceId, 'Retry')).rejects.toThrow('review expired');
    await expect(fs.lstat(path.join(f.workspace, '.opencode'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.lstat(path.join(f.otherWorkspace, '.opencode'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('bounds issued source reviews and rejects guessed tokens without contacting the source adapter', async () => {
    const f = await fixture();
    await expect(f.workflow.create('unissued-token', 'Plan')).rejects.toThrow('review expired');
    expect(f.readSource).not.toHaveBeenCalled();
    const first = await f.workflow.source(sourceSessionId, sourceMessageId);
    let latest = first;
    for (let index = 0; index < 20; index += 1) latest = await f.workflow.source(sourceSessionId, sourceMessageId);
    await expect(f.workflow.create(first.sourceId, 'Evicted')).rejects.toThrow('review expired');
    await expect(f.workflow.create(latest.sourceId, 'Latest')).resolves.toMatchObject({ title: 'Latest' });
  });
});

describe('plan workflow preparation', () => {
  it('reviews the current unsaved buffer rather than the older saved body', async () => {
    const f = await savedFixture();
    const unsaved = '  # New approved scope\r\n\r\n- Preserve my current draft.  \r\n';
    f.open(f.plan.path, unsaved, true);
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    expect(prepared).toMatchObject({ text: unsaved, dirty: true, options: defaultOptions, plan: { id: f.plan.id } });
    expect(await fs.readFile(f.plan.path, 'utf8')).toBe(body);
    expect(f.validateOptions).toHaveBeenCalledWith(defaultOptions, expect.objectContaining({
      id: f.plan.id, sourceSessionId, sourceMessageId
    }));
    await expect(f.workflow.takePreparation(prepared.id).verify()).resolves.toBeUndefined();
  });

  it.each(['', ' ', 'x'.repeat(PLAN_TEXT_MAX_CHARS + 1), 'bad\0buffer'])(
    'rejects an invalid editor body before querying model metadata', async (text) => {
      const f = await savedFixture();
      f.open(f.plan.path, text, true);
      await expect(f.workflow.prepare(f.plan.id, defaultOptions)).rejects.toThrow('must contain text');
      expect(f.validateOptions).not.toHaveBeenCalled();
    }
  );

  it.each(['text', 'version', 'closed', 'reopened', 'opened'] as const)(
    'rejects a buffer %s transition across metadata validation', async (change) => {
      const f = await savedFixture();
      const editor = change === 'opened' ? undefined : f.open(f.plan.path, body, true);
      const { entered, gate } = blockOptions(f);
      const pending = f.workflow.prepare(f.plan.id, defaultOptions);
      await entered.promise;
      if (change === 'opened') f.open(f.plan.path, body, true);
      else if (change === 'text') editor!.text += '\nChanged during review.';
      else if (change === 'version') editor!.version++;
      else if (change === 'closed') editor!.closed = true;
      else { editor!.closed = true; f.open(f.plan.path, body, true); }
      gate.resolve();
      await expect(pending).rejects.toThrow('changed during review');
    }
  );

  it.each(['body', 'metadata'] as const)('rejects changed disk %s across metadata validation', async (file) => {
    const f = await savedFixture();
    const { entered, gate } = blockOptions(f);
    const pending = f.workflow.prepare(f.plan.id, defaultOptions);
    await entered.promise;
    if (file === 'body') await fs.writeFile(f.plan.path, `${body}\nDisk changed.`, 'utf8');
    else {
      const metadataPath = path.join(path.dirname(f.plan.path), `${f.plan.id}.json`);
      const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8'));
      metadata.title = 'Changed saved metadata';
      await fs.writeFile(metadataPath, JSON.stringify(metadata), 'utf8');
    }
    gate.resolve();
    await expect(pending).rejects.toThrow('changed');
  });

  it('captures options before any await and isolates copies supplied to metadata adapters', async () => {
    const f = await savedFixture();
    const selected = { ...defaultOptions };
    const entered = deferred<void>();
    const gate = deferred<void>();
    let validatedAgent: string | undefined;
    f.validateOptions.mockImplementationOnce(async (validated, plan) => {
      validatedAgent = validated.agent;
      entered.resolve();
      await gate.promise;
      validated.agent = 'adapter-mutated-agent';
      (plan as { title: string }).title = 'Adapter changed its copy';
    });
    const pending = f.workflow.prepare(f.plan.id, selected);
    selected.agent = 'changed-before-the-file-read';
    await entered.promise;
    selected.agent = 'caller-mutated-agent';
    selected.model = 'caller-mutated/model';
    selected.sessionMode = 'source';
    gate.resolve();
    const prepared = await pending;
    expect(validatedAgent).toBe('build');
    expect(prepared.options).toEqual(defaultOptions);
    expect(prepared.plan.title).toBe(f.plan.title);
    expect(f.workflow.takePreparation(prepared.id).preparation.options).toEqual(defaultOptions);
  });

  it('keeps independently reviewed model, agent and session choices bound to their own tokens', async () => {
    const f = await savedFixture();
    const first = await f.workflow.prepare(f.plan.id, defaultOptions);
    const otherOptions: PlanExecutionOptions = {
      model: 'fixture/other', agent: 'custom-build', sessionMode: 'source', thinking: false, variant: 'low'
    };
    const second = await f.workflow.prepare(f.plan.id, otherOptions);
    expect(second.id).not.toBe(first.id);
    expect(second.revision).not.toBe(first.revision);
    const firstExecution = f.workflow.takePreparation(first.id);
    const secondExecution = f.workflow.takePreparation(second.id);
    expect(firstExecution.preparation.options).toEqual(defaultOptions);
    expect(secondExecution.preparation.options).toEqual(otherOptions);
    await expect(firstExecution.verify()).resolves.toBeUndefined();
    await expect(secondExecution.verify()).resolves.toBeUndefined();
    expect(f.validateOptions).toHaveBeenLastCalledWith(otherOptions, expect.objectContaining({ id: f.plan.id }));
  });

  it('rejects unissued plans and malformed options before metadata calls', async () => {
    const f = await savedFixture();
    await expect(f.workflow.prepare('unknown-plan', defaultOptions)).rejects.toThrow('Unknown plan');
    await expect(f.workflow.prepare(f.plan.id, {
      ...defaultOptions, sessionMode: 'current'
    } as unknown as PlanExecutionOptions)).rejects.toThrow('Choose a valid');
    await expect(f.workflow.prepare(f.plan.id, {
      ...defaultOptions, path: '/unapproved.md'
    } as unknown as PlanExecutionOptions)).rejects.toThrow('Choose a valid');
    expect(f.validateOptions).not.toHaveBeenCalled();
  });
});

describe('plan workflow approval and lifetime', () => {
  it('consumes approval synchronously and isolates returned DTOs from the reviewed body and options', async () => {
    const f = await savedFixture();
    f.open(f.plan.path, body, true);
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    const id = prepared.id;
    const revision = prepared.revision;
    prepared.text = 'Caller changed the DTO.';
    prepared.dirty = false;
    prepared.revision = 'caller-revision';
    prepared.plan.title = 'Caller title';
    prepared.plan.path = '/unapproved.md';
    prepared.options.agent = 'caller-agent';
    const execution = f.workflow.takePreparation(id);
    expect(execution.preparation).toMatchObject({
      text: body, dirty: true, revision, plan: { title: f.plan.title, path: f.plan.path }, options: defaultOptions
    });
    expect(() => f.workflow.takePreparation(id)).toThrow('review expired');
    execution.preparation.options.agent = 'executor-mutated-agent';
    execution.preparation.plan.title = 'Executor title';
    await expect(execution.verify()).resolves.toBeUndefined();
    expect(f.validateOptions).toHaveBeenLastCalledWith(defaultOptions, expect.objectContaining({ title: f.plan.title }));
  });

  it.each(['text', 'version', 'closed', 'reopened', 'opened'] as const)(
    'rejects a buffer %s transition after approval even when some text stays identical', async (change) => {
      const f = await savedFixture();
      const editor = change === 'opened' ? undefined : f.open(f.plan.path, body, true);
      const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
      const execution = f.workflow.takePreparation(prepared.id);
      if (change === 'opened') f.open(f.plan.path, body, true);
      else if (change === 'text') editor!.text += '\nChanged after approval.';
      else if (change === 'version') editor!.version++;
      else if (change === 'closed') editor!.closed = true;
      else { editor!.closed = true; f.open(f.plan.path, body, true); }
      await expect(execution.verify()).rejects.toThrow('changed after approval');
      expect(() => f.workflow.takePreparation(prepared.id)).toThrow('review expired');
    }
  );

  it('rejects a replacement disk file even when its Markdown bytes are unchanged', async () => {
    const f = await savedFixture();
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    const execution = f.workflow.takePreparation(prepared.id);
    const replacement = `${f.plan.path}.replacement`;
    const backup = `${f.plan.path}.original`;
    await fs.writeFile(replacement, body, 'utf8');
    await moveWithin(f.root, f.plan.path, backup);
    await moveWithin(f.root, replacement, f.plan.path);
    await expect(execution.verify()).rejects.toThrow('changed');
    expect(await fs.readFile(backup, 'utf8')).toBe(body);
    expect(() => f.workflow.takePreparation(prepared.id)).toThrow('review expired');
  });

  it('checks the plan again after an admission await instead of treating the first verification as permanent', async () => {
    const f = await savedFixture();
    const editor = f.open(f.plan.path, body, true);
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    const execution = f.workflow.takePreparation(prepared.id);
    await expect(execution.verify()).resolves.toBeUndefined();
    editor.version++;
    editor.text += '\nEdited while admission was pending.';
    await expect(execution.verify()).rejects.toThrow('changed after approval');
    expect(f.validateOptions).toHaveBeenCalledTimes(3);
  });

  it('revalidates metadata after approval and does not restore a token when validation fails', async () => {
    const f = await savedFixture();
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    const execution = f.workflow.takePreparation(prepared.id);
    f.validateOptions.mockRejectedValueOnce(new Error('The selected model is unavailable.'));
    await expect(execution.verify()).rejects.toThrow('selected model is unavailable');
    expect(() => f.workflow.takePreparation(prepared.id)).toThrow('review expired');
    const replacement = await f.workflow.prepare(f.plan.id, defaultOptions);
    await expect(f.workflow.takePreparation(replacement.id).verify()).resolves.toBeUndefined();
  });

  it('expires approval tokens exactly at their deadline and consumes expired tokens', async () => {
    const f = await savedFixture();
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    expect(prepared.expiresAt).toBe(10_000 + PLAN_REVIEW_TTL_MS);
    now.mockReturnValue(prepared.expiresAt);
    expect(() => f.workflow.takePreparation(prepared.id)).toThrow('review expired');
    now.mockReturnValue(10_000);
    expect(() => f.workflow.takePreparation(prepared.id)).toThrow('review expired');
  });

  it('bounds pending approval tokens while keeping the latest review usable', async () => {
    const f = await savedFixture();
    const first = await f.workflow.prepare(f.plan.id, defaultOptions);
    let latest = first;
    for (let index = 0; index < 20; index += 1) latest = await f.workflow.prepare(f.plan.id, defaultOptions);
    expect(() => f.workflow.takePreparation(first.id)).toThrow('review expired');
    await expect(f.workflow.takePreparation(latest.id).verify()).resolves.toBeUndefined();
  });

  it('rechecks expiry after asynchronous metadata verification crosses the review deadline', async () => {
    const f = await savedFixture();
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    const execution = f.workflow.takePreparation(prepared.id);
    const { entered, gate } = blockOptions(f);
    const pending = execution.verify();
    await entered.promise;
    now.mockReturnValue(prepared.expiresAt);
    gate.resolve();
    await expect(pending).rejects.toThrow('review expired');
    expect(() => f.workflow.takePreparation(prepared.id)).toThrow('review expired');
  });

  it.each(['source', 'prepare'] as const)('rejects workspace changes across an asynchronous %s read', async (operation) => {
    const f = await savedFixture();
    const entered = deferred<void>();
    const gate = deferred<void>();
    let pending: Promise<unknown>;
    if (operation === 'source') {
      f.readSource.mockImplementationOnce(async () => {
        entered.resolve();
        await gate.promise;
        return { ...f.state.source };
      });
      pending = f.workflow.source(sourceSessionId, sourceMessageId);
    } else {
      f.validateOptions.mockImplementationOnce(async () => {
        entered.resolve();
        await gate.promise;
      });
      pending = f.workflow.prepare(f.plan.id, defaultOptions);
    }
    await entered.promise;
    f.state.workspace = f.otherWorkspace;
    gate.resolve();
    await expect(pending).rejects.toThrow('workspace changed');
    expect((await f.workflow.list(true)).plans).toEqual([]);
    expect(await fs.readFile(f.plan.path, 'utf8')).toBe(body);
  });

  it('clears source and approval tokens when switching workspaces without deleting saved plans', async () => {
    const f = await savedFixture();
    const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    f.state.workspace = f.otherWorkspace;
    expect((await f.workflow.list(true)).plans).toEqual([]);
    await expect(f.workflow.create(preview.sourceId, 'Wrong workspace')).rejects.toThrow('review expired');
    expect(() => f.workflow.takePreparation(prepared.id)).toThrow('review expired');
    await expect(f.workflow.resolve(f.plan.id)).rejects.toThrow('Unknown plan');
    f.state.workspace = f.workspace;
    expect((await f.workflow.list(true)).plans.map((entry) => entry.id)).toEqual([f.plan.id]);
    await expect(f.workflow.resolve(f.plan.id)).resolves.toMatchObject({ id: f.plan.id });
    await expect(f.workflow.create(preview.sourceId, 'Still expired')).rejects.toThrow('review expired');
    expect(() => f.workflow.takePreparation(prepared.id)).toThrow('review expired');
  });

  it.skipIf(process.platform !== 'win32')('keeps the same Windows workspace review across casing-only changes', async () => {
    const f = await savedFixture();
    const preview = await f.workflow.source(sourceSessionId, sourceMessageId);
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    f.state.workspace = f.workspace.toUpperCase();
    await expect(f.workflow.takePreparation(prepared.id).verify()).resolves.toBeUndefined();
    await expect(f.workflow.create(preview.sourceId, 'Casing-safe creation')).resolves.toMatchObject({
      sourceSessionId, sourceMessageId
    });
    expect((await f.workflow.list(true)).plans).toHaveLength(2);
  });

  it('consumes approval before rejecting a workspace change and rechecks changes inside verify awaits', async () => {
    const f = await savedFixture();
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    f.state.workspace = f.otherWorkspace;
    expect(() => f.workflow.takePreparation(prepared.id)).toThrow('workspace changed');
    f.state.workspace = f.workspace;
    await f.workflow.list(true);
    expect(() => f.workflow.takePreparation(prepared.id)).toThrow('review expired');
    const fresh = await f.workflow.prepare(f.plan.id, defaultOptions);
    const execution = f.workflow.takePreparation(fresh.id);
    const { entered, gate } = blockOptions(f);
    const pending = execution.verify();
    await entered.promise;
    f.state.workspace = f.otherWorkspace;
    gate.resolve();
    await expect(pending).rejects.toThrow('workspace changed');
  });

  it('invalidates pending reviews and issued executions when the workflow is disposed', async () => {
    const f = await savedFixture();
    const prepared = await f.workflow.prepare(f.plan.id, defaultOptions);
    const execution = f.workflow.takePreparation(prepared.id);
    const { entered, gate } = blockOptions(f);
    const pending = f.workflow.prepare(f.plan.id, defaultOptions);
    await entered.promise;
    f.workflow.dispose();
    gate.resolve();
    await expect(pending).rejects.toThrow('no longer available');
    await expect(execution.verify()).rejects.toThrow('no longer available');
    await expect(f.workflow.list(true)).rejects.toThrow('no longer available');
    await expect(f.workflow.source(sourceSessionId, sourceMessageId)).rejects.toThrow('no longer available');
    await expect(f.workflow.resolve(f.plan.id)).rejects.toThrow('no longer available');
    expect(() => f.workflow.takePreparation(prepared.id)).toThrow('review expired');
    expect(await fs.readFile(f.plan.path, 'utf8')).toBe(body);
  });
});
