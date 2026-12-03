import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlanFileStore } from '../src/planFiles';
import { isPlanListSnapshot, PLAN_TEXT_MAX_CHARS } from '../src/shared/plans';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, open: vi.fn(actual.open) };
});

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomUUID: vi.fn(actual.randomUUID) };
});

const roots: string[] = [];
const source = { sourceSessionId: 'session-plan', sourceMessageId: 'msg-plan' };
const body = '# Scope\n\n- [ ] Apply the change.\n- [ ] Run the checks.\n';

afterEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  const temporaryRoot = await fs.realpath(tmpdir());
  for (const root of roots.splice(0)) {
    assertWithin(temporaryRoot, root);
    if (!path.basename(root).startsWith('opencode-plan-files-')) {
      throw new Error('Refusing to remove an unexpected test directory.');
    }
    await fs.rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
});

async function fixture() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'opencode-plan-files-')));
  roots.push(root);
  const workspace = path.join(root, 'workspace');
  await fs.mkdir(workspace);
  const directory = path.join(workspace, '.opencode', 'ui-plans');
  const store = new PlanFileStore(workspace);
  return { root, workspace, directory, store };
}

function assertWithin(root: string, target: string): void {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('The test target is outside its temporary directory.');
  }
}

async function moveWithin(root: string, from: string, to: string): Promise<void> {
  assertWithin(root, from);
  assertWithin(root, to);
  await fs.rename(from, to);
}

function metadataPath(plan: { id: string; path: string }): string {
  return path.join(path.dirname(plan.path), `${plan.id}.json`);
}

async function create(store: PlanFileStore, text = body) {
  return store.create({ ...source, title: 'Plan example', text });
}

describe('plan file storage', () => {
  it('lists an empty filesystem workspace without creating its storage directory', async () => {
    const f = await fixture();
    expect(await f.store.list()).toEqual({
      workspaceAvailable: true, canCreate: true, plans: [], errors: [], truncated: false
    });
    await expect(fs.lstat(f.directory)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('preserves Markdown bytes and stores provenance separately without execution state', async () => {
    const f = await fixture();
    const text = '\uFEFF# Review\r\n\r\n- [ ] Keep `x`.\r\n\r\n```ts\r\nconst x = "\u4e2d\u6587"\r\n```\r\n';
    const plan = await create(f.store, text);
    expect(path.dirname(plan.path)).toBe(f.directory);
    expect(path.basename(plan.path)).toBe(`${plan.id}.md`);
    expect(plan.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await fs.readFile(plan.path, 'utf8')).toBe(text);
    const metadata = JSON.parse(await fs.readFile(metadataPath(plan), 'utf8'));
    expect(metadata).toEqual({
      version: 1, id: plan.id, title: plan.title, ...source, createdAt: plan.createdAt
    });
    expect(metadata).not.toHaveProperty('lastRun');
    expect(metadata).not.toHaveProperty('text');
    const read = await f.store.read(plan.id);
    expect(read.text).toBe(text);
    expect(read.revision).toMatch(/^[a-f0-9]{64}$/);
    await expect(f.store.assertUnchanged(read)).resolves.toBeUndefined();
  });

  it('requires issuance by the current store and only reads metadata when listing', async () => {
    const f = await fixture();
    const plan = await create(f.store);
    const restored = new PlanFileStore(f.workspace);
    await expect(restored.resolve(plan.id)).rejects.toThrow('Unknown plan');
    vi.mocked(fs.open).mockClear();
    const listed = await restored.list();
    expect(listed.plans.map((entry) => entry.id)).toEqual([plan.id]);
    expect(vi.mocked(fs.open).mock.calls.some(([file, mode]) =>
      String(file).endsWith('.md') && mode === 'r'
    )).toBe(false);
    expect(await restored.resolve(plan.id)).toMatchObject({ id: plan.id, ...source });
    expect((await restored.read(plan.id)).text).toBe(body);
  });

  it('rejects paths, unissued IDs, and snapshots cloned by another caller', async () => {
    const f = await fixture();
    const plan = await create(f.store);
    vi.mocked(fs.open).mockClear();
    const uppercase = plan.id.toUpperCase();
    for (const id of [plan.path, '../outside', randomUUID(), ...(uppercase === plan.id ? [] : [uppercase])]) {
      await expect(f.store.resolve(id)).rejects.toThrow('Unknown plan');
    }
    expect(fs.open).not.toHaveBeenCalled();
    const snapshot = await f.store.read(plan.id);
    await expect(f.store.assertUnchanged(structuredClone(snapshot))).rejects.toThrow('review is invalid');
    await expect(new PlanFileStore(f.workspace).assertUnchanged(snapshot)).rejects.toThrow('review is invalid');
    snapshot.text += 'changed';
    await expect(f.store.assertUnchanged(snapshot)).rejects.toThrow('review is invalid');
  });

  it('rejects invalid creation data before writing files', async () => {
    const f = await fixture();
    for (const input of [
      { title: '', text: body },
      { title: 'x'.repeat(161), text: body },
      { title: 'Plan', text: ' ' },
      { title: 'Plan', text: 'x'.repeat(PLAN_TEXT_MAX_CHARS + 1) },
      { title: 'Plan', text: body, sourceSessionId: '' },
      { title: 'Plan', text: body, sourceMessageId: 'x'.repeat(257) }
    ]) {
      await expect(f.store.create({ ...source, ...input })).rejects.toThrow('invalid or too large');
    }
    await expect(fs.lstat(f.directory)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(() => new PlanFileStore('relative/workspace')).toThrow('filesystem workspace');
    expect(() => new PlanFileStore('')).toThrow('filesystem workspace');
  });

  it.each(['title', 'text', 'sourceSessionId', 'sourceMessageId'] as const)(
    'rejects NUL in the accepted creation %s before writing',
    async (field) => {
      const f = await fixture();
      const input = { ...source, title: 'Plan example', text: body };
      input[field] += '\0private-value';
      await expect(f.store.create(input)).rejects.toThrow('invalid or too large');
      await expect(fs.lstat(f.directory)).rejects.toMatchObject({ code: 'ENOENT' });
    }
  );

  it('uses exclusive writes and leaves an existing plan usable after an identity collision', async () => {
    const f = await fixture();
    const plan = await create(f.store);
    const original = await fs.readFile(metadataPath(plan), 'utf8');
    vi.mocked(randomUUID).mockReturnValueOnce(plan.id as ReturnType<typeof randomUUID>);
    await expect(create(f.store, 'Different plan')).rejects.toThrow('already exists');
    expect(await fs.readFile(plan.path, 'utf8')).toBe(body);
    expect(await fs.readFile(metadataPath(plan), 'utf8')).toBe(original);
    await expect(f.store.resolve(plan.id)).resolves.toMatchObject({ id: plan.id });
  });

  it('freezes accepted creation fields before asynchronous filesystem work', async () => {
    const f = await fixture();
    const input = { ...source, title: 'Plan example', text: body };
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    vi.spyOn(fs, 'mkdir').mockImplementationOnce(async (target, options) => {
      input.text = 'Changed caller input.';
      input.title = 'Changed title';
      input.sourceMessageId = 'different-message';
      return actual.mkdir(target, options);
    });
    const plan = await f.store.create(input);
    expect(plan).toMatchObject({ title: 'Plan example', ...source });
    expect((await f.store.read(plan.id)).text).toBe(body);
  });

  it('bounds metadata and hides malformed metadata values from list errors', async () => {
    const f = await fixture();
    const plan = await create(f.store);
    await fs.writeFile(metadataPath(plan), '{"title":"native-private-token",', 'utf8');
    const bad = await f.store.list();
    expect(bad.plans).toEqual([]);
    expect(bad.errors).toHaveLength(1);
    expect(JSON.stringify(bad)).not.toContain('native-private-token');
    await fs.writeFile(metadataPath(plan), 'private-token'.repeat(2000), 'utf8');
    const large = await f.store.list();
    expect(large.plans).toEqual([]);
    expect(JSON.stringify(large)).not.toContain('private-token');
  });

  it.each(['title', 'sourceSessionId', 'sourceMessageId'] as const)(
    'skips NUL in metadata %s without invalidating the remaining list',
    async (field) => {
      const f = await fixture();
      const damaged = await create(f.store);
      const healthy = await create(f.store);
      const metadata = JSON.parse(await fs.readFile(metadataPath(damaged), 'utf8'));
      metadata[field] = 'private-token\0value';
      await fs.writeFile(metadataPath(damaged), JSON.stringify(metadata), 'utf8');
      const listed = await f.store.list();
      expect(listed.plans.map((plan) => plan.id)).toEqual([healthy.id]);
      expect(listed.errors).toHaveLength(1);
      expect(isPlanListSnapshot(listed)).toBe(true);
      expect(JSON.stringify(listed)).not.toContain('private-token');
      await expect(f.store.resolve(damaged.id)).rejects.toThrow('metadata is invalid');
    }
  );

  it.each(['id', 'version', 'source', 'state'] as const)('rejects invalid metadata %s', async (field) => {
    const f = await fixture();
    const plan = await create(f.store);
    const metadata = JSON.parse(await fs.readFile(metadataPath(plan), 'utf8'));
    if (field === 'id') metadata.id = randomUUID();
    if (field === 'version') metadata.version = 2;
    if (field === 'source') metadata.sourceMessageId = '';
    if (field === 'state') metadata.lastRun = { outcome: 'done' };
    await fs.writeFile(metadataPath(plan), JSON.stringify(metadata), 'utf8');
    expect((await f.store.list()).plans).toEqual([]);
    await expect(f.store.resolve(plan.id)).rejects.toThrow('metadata is invalid');
  });

  it('bounds Markdown by characters as well as bytes and rejects invalid UTF-8', async () => {
    const f = await fixture();
    const maximum = '\u4e2d'.repeat(PLAN_TEXT_MAX_CHARS);
    const plan = await create(f.store, maximum);
    expect((await f.store.read(plan.id)).text).toBe(maximum);
    await fs.writeFile(plan.path, 'x'.repeat(PLAN_TEXT_MAX_CHARS + 1), 'utf8');
    await expect(f.store.read(plan.id)).rejects.toThrow('size limit');
    await fs.writeFile(plan.path, Buffer.alloc(PLAN_TEXT_MAX_CHARS * 4 + 1));
    expect((await f.store.list()).plans).toEqual([]);
    await fs.writeFile(plan.path, Buffer.from([0xff]));
    await expect(f.store.read(plan.id)).rejects.toThrow('valid UTF-8');
  });

  it('rejects NUL introduced into an existing Markdown file without exposing its contents', async () => {
    const f = await fixture();
    const plan = await create(f.store);
    const review = await f.store.read(plan.id);
    const changed = 'Plan text\0private-token';
    await fs.writeFile(plan.path, changed, 'utf8');
    await expect(f.store.read(plan.id)).rejects.toThrow('The plan text');
    await expect(f.store.assertUnchanged(review)).rejects.toThrow('The plan text');
    expect(await fs.readFile(plan.path, 'utf8')).toBe(changed);
  });

  it.each(['.opencode', 'ui-plans'] as const)('rejects an internal %s directory link', async (name) => {
    const f = await fixture();
    const outside = path.join(f.root, 'outside');
    await fs.mkdir(outside);
    if (name === 'ui-plans') await fs.mkdir(path.dirname(f.directory));
    const link = name === '.opencode' ? path.join(f.workspace, name) : f.directory;
    await fs.symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    expect(await f.store.list()).toMatchObject({ canCreate: false, plans: [], errors: [expect.any(String)] });
    await expect(create(f.store)).rejects.toThrow('Symbolic links');
    expect(await fs.readdir(outside)).toEqual([]);
  });

  it('allows the selected workspace itself to resolve through a directory alias', async () => {
    const f = await fixture();
    const alias = path.join(f.root, 'selected-workspace');
    await fs.symlink(f.workspace, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const store = new PlanFileStore(alias);
    const plan = await create(store);
    expect(plan.path).toBe(path.join(alias, '.opencode', 'ui-plans', `${plan.id}.md`));
    expect((await store.read(plan.id)).text).toBe(body);
  });

  it('rejects a previously issued plan after its internal directory becomes a junction', async () => {
    const f = await fixture();
    const plan = await create(f.store);
    const previous = path.join(f.workspace, 'old-ui-plans');
    await moveWithin(f.root, f.directory, previous);
    await fs.symlink(previous, f.directory, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(f.store.resolve(plan.id)).rejects.toThrow('Symbolic links');
    await expect(f.store.read(plan.id)).rejects.toThrow('Symbolic links');
    expect(await fs.readFile(path.join(previous, `${plan.id}.md`), 'utf8')).toBe(body);
  });

  it.each(['body', 'metadata'] as const)('rejects an internal %s file link', async (kind) => {
    const f = await fixture();
    const plan = await create(f.store);
    const file = kind === 'body' ? plan.path : metadataPath(plan);
    const outside = path.join(f.root, `outside-${kind}`);
    if (process.platform === 'win32') {
      await fs.mkdir(outside);
      await fs.writeFile(path.join(outside, 'contents'), await fs.readFile(file));
    } else {
      await fs.writeFile(outside, await fs.readFile(file));
    }
    await fs.unlink(file);
    await fs.symlink(outside, file, process.platform === 'win32' ? 'junction' : 'file');
    await expect(f.store.resolve(plan.id)).rejects.toThrow('Symbolic links');
    expect((await f.store.list()).plans).toEqual([]);
  });

  it('pins the selected workspace target and refuses an alias retarget even after listing', async () => {
    const f = await fixture();
    const alias = path.join(f.root, 'selected-workspace');
    await fs.symlink(f.workspace, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const store = new PlanFileStore(alias);
    const plan = await create(store);
    const reviewed = await store.read(plan.id);
    const replacement = path.join(f.root, 'replacement');
    await fs.mkdir(replacement);
    await fs.unlink(alias);
    await fs.symlink(replacement, alias, process.platform === 'win32' ? 'junction' : 'dir');
    expect(await store.list()).toMatchObject({ plans: [], canCreate: false, errors: [expect.stringContaining('workspace changed')] });
    await expect(store.resolve(plan.id)).rejects.toThrow('workspace changed');
    await expect(store.assertUnchanged(reviewed)).rejects.toThrow('workspace changed');
    await expect(create(store)).rejects.toThrow('workspace changed');
    expect(await fs.readdir(replacement)).toEqual([]);
    expect(await fs.readFile(path.join(f.directory, `${plan.id}.md`), 'utf8')).toBe(body);
  });

  it('rejects equal-length text and metadata changes after a review', async () => {
    const f = await fixture();
    const plan = await create(f.store, 'Original plan');
    const initial = await f.store.read(plan.id);
    await fs.writeFile(plan.path, 'Modified plan', 'utf8');
    await expect(f.store.assertUnchanged(initial)).rejects.toThrow('changed');
    const next = await f.store.read(plan.id);
    const metadata = JSON.parse(await fs.readFile(metadataPath(plan), 'utf8'));
    metadata.title = 'Plan changed';
    await fs.writeFile(metadataPath(plan), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
    await expect(f.store.assertUnchanged(next)).rejects.toThrow('changed');
  });

  it('rejects replacing a file with the same contents after a review', async () => {
    const f = await fixture();
    const plan = await create(f.store);
    const review = await f.store.read(plan.id);
    await moveWithin(f.root, plan.path, `${plan.path}.old`);
    await fs.writeFile(plan.path, body, 'utf8');
    await expect(f.store.assertUnchanged(review)).rejects.toThrow('changed');
  });

  it.each(['body', 'metadata'] as const)('rejects equal-length %s changes during reading', async (target) => {
    const f = await fixture();
    const plan = await create(f.store, 'Original plan');
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    let changed = false;
    vi.spyOn(fs, 'open').mockImplementation(async (file, flags, mode) => {
      const handle = await actual.open(file, flags, mode);
      if (String(file) === plan.path && flags === 'r' && !changed) {
        const originalRead = handle.read;
        vi.spyOn(handle, 'read').mockImplementationOnce(async (...args) => {
          const read = await Reflect.apply(originalRead, handle, args);
          changed = true;
          const changedPath = target === 'body' ? plan.path : metadataPath(plan);
          if (target === 'body') {
            await actual.writeFile(changedPath, 'Modified plan', 'utf8');
          } else {
            const metadata = JSON.parse(await actual.readFile(changedPath, 'utf8'));
            metadata.title = 'Plan changed';
            await actual.writeFile(changedPath, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
          }
          const date = new Date(Date.now() + 2000);
          await actual.utimes(changedPath, date, date);
          return read;
        });
      }
      return handle;
    });
    await expect(f.store.read(plan.id)).rejects.toThrow('changed');
    expect(changed).toBe(true);
  });

  it.each([false, true])('rolls back only untouched owned files after a metadata write failure (changed=%s)', async (changed) => {
    const f = await fixture();
    const id = '12345678-1234-4123-8123-123456789abc';
    vi.mocked(randomUUID).mockReturnValueOnce(id);
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    const file = path.join(f.directory, `${id}.md`);
    vi.spyOn(fs, 'open').mockImplementation(async (target, flags, mode) => {
      if (String(target) === path.join(f.directory, `${id}.json`) && flags === 'wx') {
        if (changed) await actual.writeFile(file, 'User changed this plan.', 'utf8');
        throw new Error('private-storage-error');
      }
      return actual.open(target, flags, mode);
    });
    await expect(create(f.store)).rejects.toThrow('could not be saved');
    if (changed) {
      expect(await actual.readFile(file, 'utf8')).toBe('User changed this plan.');
    } else {
      await expect(actual.lstat(file)).rejects.toMatchObject({ code: 'ENOENT' });
    }
    await expect(f.store.resolve(id)).rejects.toThrow('Unknown plan');
  });

  it('limits listed plans to 100 and issues only the returned plans in a fresh store', async () => {
    const f = await fixture();
    await fs.mkdir(f.directory, { recursive: true });
    const ids = Array.from({ length: 101 }, () => randomUUID());
    await Promise.all(ids.map(async (id, index) => {
      await fs.writeFile(path.join(f.directory, `${id}.md`), body, 'utf8');
      await fs.writeFile(path.join(f.directory, `${id}.json`), JSON.stringify({
        version: 1, id, title: `Plan ${index}`, ...source, createdAt: index
      }), 'utf8');
    }));
    const listed = await f.store.list();
    expect(listed.plans).toHaveLength(100);
    expect(listed.truncated).toBe(true);
    expect(listed.errors).toEqual([]);
    const omitted = ids.find((id) => !listed.plans.some((plan) => plan.id === id))!;
    await expect(f.store.resolve(omitted)).rejects.toThrow('Unknown plan');
    await expect(f.store.resolve(listed.plans[0].id)).resolves.toMatchObject({ id: listed.plans[0].id });
  });

  it('bounds scanning even when the directory contains unrelated files', async () => {
    const f = await fixture();
    await fs.mkdir(f.directory, { recursive: true });
    await Promise.all(Array.from({ length: 550 }, (_, index) =>
      fs.writeFile(path.join(f.directory, `unrelated-${index}.txt`), '')
    ));
    const listed = await f.store.list();
    expect(listed).toMatchObject({ plans: [], truncated: true, errors: [] });
  });

  it.skipIf(process.platform !== 'win32')('accepts workspace drive-letter and directory casing differences', async () => {
    const f = await fixture();
    const plan = await create(f.store);
    const differentCase = new PlanFileStore(f.workspace.toUpperCase());
    expect((await differentCase.list()).plans.map((item) => item.id)).toEqual([plan.id]);
    const reviewed = await differentCase.read(plan.id);
    expect(reviewed.text).toBe(body);
    await expect(differentCase.assertUnchanged(reviewed)).resolves.toBeUndefined();
  });
});
