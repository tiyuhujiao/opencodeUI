import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertResourceConfigurationSource,
  createResourceDefinition,
  listResourceConfiguration,
  resolveResourceConfigurationSource,
  validateResourceConfiguration,
  type NativeResourceConfigSource,
  type ResourceConfigurationOptions
} from '../src/resourceConfiguration';
import type { ResourceConfigurationSource } from '../src/shared/resourceConfiguration';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, open: vi.fn(actual.open) };
});

const directories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  const temporaryRoot = await fs.realpath(tmpdir());
  for (const directory of directories.splice(0)) {
    const relative = path.relative(temporaryRoot, directory);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)
      || !path.basename(directory).startsWith('opencode-resource-config-')) {
      throw new Error('Refusing to remove an unexpected test directory.');
    }
    await fs.rm(directory, { recursive: true, force: true });
  }
});

async function fixture() {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'opencode-resource-config-')));
  directories.push(directory);
  const home = path.join(directory, 'home');
  const workspace = path.join(directory, 'workspace');
  await fs.mkdir(home);
  await fs.mkdir(workspace);
  const options: ResourceConfigurationOptions = {
    homeDir: home,
    workspaceFolder: workspace,
    env: {},
    canCreate: true
  };
  return { directory, home, workspace, options };
}

async function write(filePath: string, contents = '{}\n'): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, contents, 'utf8');
}

function sourceAt(sources: ResourceConfigurationSource[], filePath: string): ResourceConfigurationSource {
  const source = sources.find((entry) => entry.path === filePath);
  if (!source) {
    throw new Error('Expected a resource source in the fixture.');
  }
  return source;
}

describe('resource configuration discovery', () => {
  it('uses OPENCODE_CONFIG_DIR before XDG and home roots and exposes only metadata', async () => {
    const f = await fixture();
    const configuredRoot = path.join(f.directory, 'configured');
    const xdg = path.join(f.directory, 'xdg');
    const secret = 'fixture-secret-do-not-publish';
    const file = path.join(configuredRoot, 'opencode.jsonc');
    await write(file, `{"providers":{"demo":{"settings":{"apiKey":"${secret}"}}}}\n`);
    await write(path.join(xdg, 'opencode', 'opencode.json'));
    await write(path.join(f.home, '.config', 'opencode', 'opencode.json'));
    const snapshot = await listResourceConfiguration('mcp', {
      ...f.options,
      env: { OPENCODE_CONFIG_DIR: configuredRoot, XDG_CONFIG_HOME: xdg, OPENCODE_CONFIG_CONTENT: secret }
    });

    expect(sourceAt(snapshot.sources, file)).toMatchObject({ kind: 'config', scope: 'global', exists: true });
    expect(snapshot.sources.some((entry) => entry.path?.startsWith(xdg))).toBe(false);
    expect(snapshot.sources.some((entry) => entry.path?.startsWith(path.join(f.home, '.config')))).toBe(false);
    const inline = snapshot.sources.find((entry) => entry.name === 'OPENCODE_CONFIG_CONTENT')!;
    expect(inline).toMatchObject({ kind: 'config', scope: 'other', exists: true });
    expect(inline.path).toBeUndefined();
    expect(() => resolveResourceConfigurationSource(inline.id, snapshot)).toThrow('unavailable');
    expect(JSON.stringify(snapshot)).not.toContain(secret);
    expect(snapshot.canCreate).toBe(true);
  });

  it('keeps both JSON and JSONC and does not create a missing row for an existing scope', async () => {
    const f = await fixture();
    const workspaceJson = path.join(f.workspace, 'opencode.json');
    const workspaceJsonc = path.join(f.workspace, '.opencode', 'opencode.jsonc');
    const globalRoot = path.join(f.home, '.config', 'opencode');
    const globalJson = path.join(globalRoot, 'opencode.json');
    const globalJsonc = path.join(globalRoot, 'opencode.jsonc');
    await Promise.all([workspaceJson, workspaceJsonc, globalJson, globalJsonc].map((file) => write(file)));
    const snapshot = await listResourceConfiguration('agents', f.options);

    expect(snapshot.sources.map((entry) => entry.path).sort()).toEqual([
      workspaceJson, workspaceJsonc, globalJson, globalJsonc
    ].sort());
    expect(snapshot.sources.every((entry) => entry.exists)).toBe(true);
    await expect(createResourceDefinition('config', 'workspace', undefined, undefined, f.options)).rejects.toThrow('already exists');
    await expect(createResourceDefinition('config', 'global', undefined, undefined, f.options)).rejects.toThrow('already exists');
  });

  it('shows fixed missing targets and supports XDG when no config directory override exists', async () => {
    const f = await fixture();
    const xdg = path.join(f.directory, 'xdg');
    const snapshot = await listResourceConfiguration('skills', { ...f.options, env: { XDG_CONFIG_HOME: xdg } });
    expect(snapshot.sources).toHaveLength(2);
    expect(sourceAt(snapshot.sources, path.join(f.workspace, '.opencode', 'opencode.jsonc'))).toMatchObject({
      scope: 'workspace', kind: 'config', exists: false
    });
    expect(sourceAt(snapshot.sources, path.join(xdg, 'opencode', 'opencode.jsonc'))).toMatchObject({
      scope: 'global', kind: 'config', exists: false
    });
    const noWorkspace = await listResourceConfiguration('mcp', { homeDir: f.home, env: {} });
    expect(noWorkspace.workspaceAvailable).toBe(false);
    expect(noWorkspace.canCreate).toBe(false);
    expect(noWorkspace.sources).toHaveLength(1);
  });

  it('keeps global configuration global when the home directory is opened as the workspace', async () => {
    const f = await fixture();
    const global = path.join(f.home, '.config', 'opencode', 'opencode.jsonc');
    await write(global, '{"mcp":{}}\n');
    const options = { ...f.options, workspaceFolder: f.home };
    const snapshot = await listResourceConfiguration('mcp', options);
    expect(sourceAt(snapshot.sources, global)).toMatchObject({ scope: 'global', exists: true });
    const projectTarget = path.join(f.home, '.opencode', 'opencode.jsonc');
    expect(sourceAt(snapshot.sources, projectTarget)).toMatchObject({ scope: 'workspace', exists: false });
    const created = await createResourceDefinition('config', 'workspace', undefined, undefined, options);
    expect(created).toMatchObject({ path: projectTarget, scope: 'workspace', exists: true });
    expect(await fs.readFile(global, 'utf8')).toBe('{"mcp":{}}\n');
  });

  it('does not relabel an existing global file as a missing project target when roots overlap', async () => {
    const f = await fixture();
    const globalRoot = path.join(f.workspace, '.opencode');
    const global = path.join(globalRoot, 'opencode.jsonc');
    await write(global, '{"mcp":{}}\n');
    const options = { ...f.options, env: { OPENCODE_CONFIG_DIR: globalRoot } };
    const snapshot = await listResourceConfiguration('mcp', options);
    expect(snapshot.sources).toHaveLength(1);
    expect(sourceAt(snapshot.sources, global)).toMatchObject({ scope: 'global', exists: true });
    expect(snapshot.sources.some((entry) => entry.scope === 'workspace' && !entry.exists)).toBe(false);
    await assertResourceConfigurationSource(sourceAt(snapshot.sources, global));
    await expect(createResourceDefinition('config', 'workspace', undefined, undefined, options)).rejects.toThrow('overlap');
    await expect(createResourceDefinition('agent', 'workspace', 'review', undefined, options)).rejects.toThrow('overlap');
    const createdGlobal = await createResourceDefinition('agent', 'global', 'review', undefined, options);
    expect(createdGlobal.scope).toBe('global');
    expect(await fs.readFile(global, 'utf8')).toBe('{"mcp":{}}\n');
  });

  it.skipIf(process.platform !== 'win32')('accepts native file paths whose casing differs from the workspace path', async () => {
    const f = await fixture();
    const file = path.join(f.workspace, 'native-custom.jsonc');
    await write(file);
    const nativePath = path.join(f.workspace.toUpperCase(), 'native-custom.jsonc');
    const snapshot = await listResourceConfiguration('mcp', {
      ...f.options,
      workspaceFolder: f.workspace.toLowerCase(),
      nativeSources: [{ type: 'document', path: nativePath }]
    });
    const source = sourceAt(snapshot.sources, nativePath);
    expect(source).toMatchObject({ scope: 'workspace', exists: true });
    await assertResourceConfigurationSource(source);
  });

  it('discovers native documents and directories without reading unknown source types', async () => {
    const f = await fixture();
    const nativeRoot = path.join(f.directory, 'native');
    const custom = path.join(f.directory, 'explicit.jsonc');
    const ignored = path.join(f.directory, 'native-info.json');
    const nativeJson = path.join(nativeRoot, 'opencode.json');
    const nativeJsonc = path.join(nativeRoot, 'opencode.jsonc');
    await Promise.all([custom, ignored, nativeJson, nativeJsonc].map((file) => write(file)));
    const nativeSources = [
      { type: 'directory', path: nativeRoot },
      { type: 'document', path: nativeJsonc },
      { type: 'document', path: nativeJsonc },
      { type: 'info', path: ignored },
      { type: 'document', path: 'https://example.test/config.json' },
      { type: 'directory', path: 'relative/native' }
    ] as NativeResourceConfigSource[];
    const snapshot = await listResourceConfiguration('mcp', {
      ...f.options, env: { OPENCODE_CONFIG: custom }, nativeSources
    });

    for (const file of [custom, nativeJson, nativeJsonc]) {
      expect(sourceAt(snapshot.sources, file)).toMatchObject({ scope: 'other', kind: 'config', exists: true });
      expect(snapshot.sources.filter((entry) => entry.path === file)).toHaveLength(1);
    }
    expect(snapshot.sources.some((entry) => entry.path === ignored)).toBe(false);
  });

  it('does not infer a resource directory or sibling config from a single native document', async () => {
    const f = await fixture();
    const nativeRoot = path.join(f.directory, 'document-only');
    const nativeDocument = path.join(nativeRoot, 'opencode.jsonc');
    const siblingConfig = path.join(nativeRoot, 'opencode.json');
    const agent = path.join(nativeRoot, 'agents', 'review.md');
    const skill = path.join(nativeRoot, 'skills', 'review', 'SKILL.md');
    await Promise.all([nativeDocument, siblingConfig, agent, skill].map((file) => write(file)));
    const options = {
      ...f.options,
      nativeSources: [{ type: 'document' as const, path: nativeDocument }]
    };
    for (const kind of ['agents', 'skills'] as const) {
      const snapshot = await listResourceConfiguration(kind, options);
      expect(sourceAt(snapshot.sources, nativeDocument)).toMatchObject({ kind: 'config', exists: true });
      expect(snapshot.sources.some((entry) => entry.path === siblingConfig || entry.path === agent || entry.path === skill)).toBe(false);
    }
  });

  it('finds legacy agent folders and uses exact runtime skill locations instead of names', async () => {
    const f = await fixture();
    const root = path.join(f.workspace, '.opencode');
    const agentFiles = ['agent', 'agents', 'mode', 'modes'].map((folder) => path.join(root, folder, 'nested', 'review.md'));
    await Promise.all(agentFiles.map((file) => write(file, '---\ndescription: Review.\nmode: subagent\n---\n\nReview.\n')));
    const canonicalSkill = path.join(root, 'skills', 'directory-name', 'SKILL.md');
    const legacySkill = path.join(root, 'skill', 'legacy', 'SKILL.md');
    const externalSkill = path.join(f.directory, 'external', 'unrelated-folder', 'SKILL.md');
    await Promise.all([canonicalSkill, legacySkill, externalSkill].map((file) => write(file, '---\nname: test\n---\n')));
    const agents = await listResourceConfiguration('agents', f.options);
    expect(agents.sources.filter((entry) => entry.kind === 'agent').map((entry) => entry.path).sort()).toEqual(agentFiles.sort());
    const skills = await listResourceConfiguration('skills', {
      ...f.options,
      skills: [
        { name: 'actual-runtime-name', location: canonicalSkill },
        { name: 'external-runtime-name', location: externalSkill },
        { name: 'built-in', location: '<built-in>' },
        { name: 'uri', location: 'file:///SKILL.md' },
        { name: 'relative', location: 'skills/test/SKILL.md' },
        { name: 'directory', location: path.dirname(externalSkill) }
      ]
    });
    expect(sourceAt(skills.sources, canonicalSkill)).toMatchObject({ name: 'actual-runtime-name', scope: 'workspace' });
    expect(sourceAt(skills.sources, externalSkill)).toMatchObject({ name: 'external-runtime-name', scope: 'other' });
    expect(sourceAt(skills.sources, legacySkill)).toMatchObject({ kind: 'skill', scope: 'workspace' });
    expect(skills.sources.filter((entry) => entry.kind === 'skill')).toHaveLength(3);
  });

  it('lists flat skill Markdown only at the resource root and keeps runtime locations authoritative', async () => {
    const f = await fixture();
    const skillRoot = path.join(f.workspace, '.opencode', 'skills');
    const flat = path.join(skillRoot, 'flat-skill.md');
    const readme = path.join(skillRoot, 'README.md');
    const nested = path.join(skillRoot, 'nested', 'notes.md');
    const nestedReadme = path.join(skillRoot, 'nested', 'README.md');
    const canonical = path.join(skillRoot, 'canonical', 'SKILL.md');
    await Promise.all([flat, readme, nested, nestedReadme, canonical].map((file) => write(file, 'Skill.\n')));
    const snapshot = await listResourceConfiguration('skills', f.options);
    expect(sourceAt(snapshot.sources, flat)).toMatchObject({ kind: 'skill', name: 'flat-skill.md' });
    expect(sourceAt(snapshot.sources, canonical)).toMatchObject({ kind: 'skill' });
    expect(snapshot.sources.some((entry) => entry.path === readme || entry.path === nested || entry.path === nestedReadme)).toBe(false);
    const runtime = await listResourceConfiguration('skills', {
      ...f.options, skills: [{ name: 'native-nested', location: nested }]
    });
    expect(sourceAt(runtime.sources, nested)).toMatchObject({ kind: 'skill', name: 'native-nested' });
  });

  it('bounds source counts and directory recursion', async () => {
    const f = await fixture();
    const agents = path.join(f.workspace, '.opencode', 'agents');
    await fs.mkdir(agents, { recursive: true });
    await Promise.all(Array.from({ length: 510 }, (_, index) => fs.writeFile(path.join(agents, `agent-${index}.md`), 'Agent.\n')));
    const limited = await listResourceConfiguration('agents', f.options);
    expect(limited.truncated).toBe(true);
    expect(limited.sources.length).toBeLessThanOrEqual(500);

    const nested = path.join(f.directory, 'native', 'agents', ...Array.from({ length: 7 }, () => 'nested'), 'deep.md');
    await write(nested, 'Agent.\n');
    const depthLimited = await listResourceConfiguration('agents', {
      homeDir: f.home, env: {}, nativeSources: [{ type: 'directory', path: path.join(f.directory, 'native') }]
    });
    expect(depthLimited.truncated).toBe(true);
    expect(depthLimited.sources.some((entry) => entry.path === nested)).toBe(false);
  });
});

describe('resource configuration creation and path authority', () => {
  it('creates native agent, skill and config templates without overwriting existing resources', async () => {
    const f = await fixture();
    const agent = await createResourceDefinition('agent', 'workspace', 'review-code', 'subagent', f.options);
    expect(agent.path).toBe(path.join(f.workspace, '.opencode', 'agents', 'review-code.md'));
    expect(await fs.readFile(agent.path!, 'utf8')).toContain('mode: subagent');
    await assertResourceConfigurationSource(agent);
    const skill = await createResourceDefinition('skill', 'global', 'review-code', undefined, f.options);
    expect(skill.path).toBe(path.join(f.home, '.config', 'opencode', 'skills', 'review-code', 'SKILL.md'));
    expect(await fs.readFile(skill.path!, 'utf8')).toContain('name: review-code');
    const config = await createResourceDefinition('config', 'workspace', undefined, undefined, f.options);
    expect(config.path).toBe(path.join(f.workspace, '.opencode', 'opencode.jsonc'));
    expect((await validateResourceConfiguration(config)).diagnostics).toEqual([]);
    await fs.writeFile(agent.path!, 'External edit.\n');
    await expect(createResourceDefinition('agent', 'workspace', 'review-code', 'primary', f.options)).rejects.toThrow('already exists');
    expect(await fs.readFile(agent.path!, 'utf8')).toBe('External edit.\n');
    await expect(createResourceDefinition('skill', 'global', 'review-code', undefined, f.options)).rejects.toThrow('already exists');
    await expect(createResourceDefinition('config', 'workspace', undefined, undefined, f.options)).rejects.toThrow('already exists');
  });

  it('rejects untrusted creation, missing workspaces, unsafe names and invalid modes', async () => {
    const f = await fixture();
    await expect(createResourceDefinition('agent', 'workspace', 'review', undefined, { ...f.options, canCreate: false })).rejects.toThrow('trusted');
    await expect(createResourceDefinition('config', 'global', undefined, undefined, { ...f.options, canCreate: undefined })).rejects.toThrow('trusted');
    await expect(createResourceDefinition('agent', 'workspace', 'review', undefined, { ...f.options, workspaceFolder: undefined })).rejects.toThrow('filesystem workspace');
    for (const name of ['', '..', '../escape', 'folder/agent', 'folder\\agent', 'D:\\escape', 'con', 'nul', 'lpt1', 'test.', ' test ', 'Upper', 'foo_bar', 'x'.repeat(65)]) {
      await expect(createResourceDefinition('agent', 'workspace', name, undefined, f.options)).rejects.toThrow('ASCII');
    }
    await expect(createResourceDefinition('agent', 'workspace', 'review', 'invalid' as never, f.options)).rejects.toThrow('mode');
    await expect(fs.stat(path.join(f.workspace, '.opencode'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects unknown source ids, forged metadata and directories pretending to be files', async () => {
    const f = await fixture();
    const config = await createResourceDefinition('config', 'workspace', undefined, undefined, f.options);
    const snapshot = await listResourceConfiguration('mcp', f.options);
    expect(resolveResourceConfigurationSource(config.id, snapshot).path).toBe(config.path);
    expect(() => resolveResourceConfigurationSource('unknown', snapshot)).toThrow('unavailable');
    await expect(assertResourceConfigurationSource({ ...config, id: 'forged' })).rejects.toThrow('invalid');
    await expect(assertResourceConfigurationSource({ ...config, path: path.join(f.directory, 'outside.jsonc') })).rejects.toThrow('invalid');
    await expect(assertResourceConfigurationSource({ ...config, scope: 'global' })).rejects.toThrow('invalid');
    await fs.unlink(config.path!);
    await fs.mkdir(config.path!);
    await expect(assertResourceConfigurationSource(config)).rejects.toThrow('regular file');
  });

  it('does not traverse symlink or junction resource directories during listing or creation', async () => {
    const f = await fixture();
    const outside = path.join(f.directory, 'outside');
    await write(path.join(outside, 'escape.md'), 'Outside.\n');
    const opencode = path.join(f.workspace, '.opencode');
    await fs.mkdir(opencode);
    await fs.symlink(outside, path.join(opencode, 'agents'), process.platform === 'win32' ? 'junction' : 'dir');
    const snapshot = await listResourceConfiguration('agents', f.options);
    expect(snapshot.sources.some((entry) => entry.kind === 'agent')).toBe(false);
    expect(snapshot.errors.length).toBeGreaterThan(0);
    await expect(createResourceDefinition('agent', 'workspace', 'escape', undefined, f.options)).rejects.toThrow('Symbolic');
    expect(await fs.readFile(path.join(outside, 'escape.md'), 'utf8')).toBe('Outside.\n');
    await expect(fs.stat(path.join(outside, 'new-agent.md'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rechecks a previously listed directory after it is replaced with a junction', async () => {
    const f = await fixture();
    const config = await createResourceDefinition('config', 'global', undefined, undefined, f.options);
    const outside = path.join(f.directory, 'outside');
    await write(path.join(outside, 'opencode.jsonc'), '{"secret":"not-authorized"}\n');
    const configDirectory = path.dirname(config.path!);
    await fs.rename(configDirectory, `${configDirectory}-before`);
    await fs.symlink(outside, configDirectory, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(assertResourceConfigurationSource(config)).rejects.toThrow('Symbolic');
    await expect(validateResourceConfiguration(config)).rejects.toThrow('Symbolic');
  });
});

describe('resource JSONC validation', () => {
  it('can resolve invalid JSONC and validates an unsaved buffer without modifying disk', async () => {
    const f = await fixture();
    const file = path.join(f.workspace, 'opencode.jsonc');
    const invalid = '{\r\n  "mcp": {},\r\n  broken: true\r\n}\r\n';
    await write(file, invalid);
    const snapshot = await listResourceConfiguration('mcp', f.options);
    const source = sourceAt(snapshot.sources, file);
    await assertResourceConfigurationSource(resolveResourceConfigurationSource(source.id, snapshot));
    const validation = await validateResourceConfiguration(source);
    expect(validation.diagnostics[0]).toMatchObject({ line: 3, column: 3 });
    expect(validation.dirty).toBe(false);
    expect(validation.diagnostics[0].message).not.toContain('broken');
    const unsaved = await validateResourceConfiguration(source, '// unsaved buffer\n{\n  "mcp": {},\n}\n', true);
    expect(unsaved).toMatchObject({ sourceId: source.id, path: file, dirty: true, diagnostics: [] });
    expect(await fs.readFile(file, 'utf8')).toBe(invalid);
  });

  it('checks root objects, allows comments and BOM, and never exposes secret source values', async () => {
    const f = await fixture();
    const source = await createResourceDefinition('config', 'workspace', undefined, undefined, f.options);
    for (const raw of ['[]', 'null', '42', '"text"']) {
      expect((await validateResourceConfiguration(source, raw)).diagnostics).toEqual([{
        line: 1, column: 1, message: 'The configuration root must be an object.'
      }]);
    }
    expect((await validateResourceConfiguration(source, '')).diagnostics[0].message).toContain('ValueExpected');
    const secret = 'private-fixture-api-token';
    expect((await validateResourceConfiguration(source, `\uFEFF// comment\n{"key":"${secret}",}\n`)).diagnostics).toEqual([]);
    const invalid = await validateResourceConfiguration(source, `{"key":"${secret}" "bad": }\n`);
    expect(invalid.diagnostics.length).toBeGreaterThan(0);
    expect(JSON.stringify(invalid)).not.toContain(secret);
    expect(JSON.stringify(invalid)).not.toContain('"bad"');
  });

  it('bounds diagnostics and validates neither oversized disk files nor oversized buffers', async () => {
    const f = await fixture();
    const source = await createResourceDefinition('config', 'workspace', undefined, undefined, f.options);
    const manyErrors = await validateResourceConfiguration(source, `{\n${Array.from({ length: 100 }, () => ' broken: ,').join('\n')}\n}\n`);
    expect(manyErrors.diagnostics).toHaveLength(20);
    expect(manyErrors.diagnostics[19].message).toContain('omitted');
    const oversized = 'x'.repeat(5 * 1024 * 1024 + 1);
    expect((await validateResourceConfiguration(source, oversized)).diagnostics).toEqual([{
      line: 1, column: 1, message: 'The configuration exceeds the 5 MB validation limit.'
    }]);
    await fs.writeFile(source.path!, oversized);
    expect((await validateResourceConfiguration(source)).diagnostics[0].message).toContain('5 MB');
  });

  it('rejects same-inode disk changes during reading, including equal-length rewrites', async () => {
    const f = await fixture();
    const source = await createResourceDefinition('config', 'workspace', undefined, undefined, f.options);
    const originalContents = `{"value":"${'a'.repeat(70_000)}"}\n`;
    const open = (await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')).open;
    const openMock = vi.mocked(fs.open);
    for (const changedContents of [`${originalContents}\n`, originalContents.replace(/a/g, 'b')]) {
      await fs.writeFile(source.path!, originalContents);
      const original = await fs.stat(source.path!);
      openMock.mockImplementation(async (file, flags, mode) => {
        const handle = await open(file, flags, mode);
        const read = handle.read;
        vi.spyOn(handle, 'read').mockImplementationOnce(async (...args: Parameters<typeof handle.read>) => {
          const result = await Reflect.apply(read, handle, args);
          await fs.writeFile(source.path!, changedContents);
          const timestamp = new Date(Date.now() + 10_000);
          await fs.utimes(source.path!, timestamp, timestamp);
          return result;
        });
        return handle;
      });
      try {
        await expect(validateResourceConfiguration(source)).rejects.toThrow('changed during validation');
        const changed = await fs.stat(source.path!);
        expect(changed.dev).toBe(original.dev);
        expect(changed.ino).toBe(original.ino);
      } finally {
        openMock.mockImplementation(open);
      }
    }
  });
});
