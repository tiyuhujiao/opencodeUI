import { describe, expect, it } from 'vitest';
import type { ResourceConfigurationKind, ResourceConfigurationSnapshot } from '../src/shared/resourceConfiguration';
import { ResourceConfigurationStateController } from '../webview-ui/src/resourceConfigurationState';

const snapshot: ResourceConfigurationSnapshot = {
  workspaceAvailable: true,
  canCreate: true,
  truncated: false,
  errors: [],
  sources: [
    { id: 'project-config', kind: 'config', scope: 'workspace', name: 'opencode.jsonc', path: '/project/opencode.jsonc', exists: true },
    { id: 'project-skill', kind: 'skill', scope: 'workspace', name: 'review', path: '/project/.opencode/skills/review/SKILL.md', exists: true },
    { id: 'global-config', kind: 'config', scope: 'global', name: 'opencode.json', path: '/global/opencode.json', exists: false },
    { id: 'inline', kind: 'config', scope: 'other', name: 'OPENCODE_CONFIG_CONTENT', exists: true }
  ]
};

function deliverList(
  controller: ResourceConfigurationStateController,
  requestId: string,
  incoming = snapshot,
  kind: ResourceConfigurationKind = 'agents'
) {
  return controller.receive({
    type: 'resources.config.list.response', requestId, ok: true,
    payload: { kind, snapshot: incoming }
  });
}

function loadedController() {
  const controller = new ResourceConfigurationStateController(() => {});
  controller.activate('agents');
  controller.list('list-initial');
  deliverList(controller, 'list-initial');
  return controller;
}

function deliverValidation(controller: ResourceConfigurationStateController, requestId: string) {
  return controller.receive({
    type: 'resources.config.validate.response', requestId, ok: true,
    payload: {
      sourceId: 'project-config', path: '/project/opencode.jsonc',
      dirty: true, diagnostics: [{ line: 4, column: 3, message: 'Expected a property name.' }]
    }
  });
}

describe('resource configuration request state', () => {
  it('uses the new typed protocol with opaque source IDs and no caller supplied paths', () => {
    const controller = loadedController();
    expect(controller.open('open', 'project-config', 4, 3)).toEqual({
      type: 'resources.config.open', requestId: 'open',
      payload: { kind: 'agents', sourceId: 'project-config', line: 4, column: 3 }
    });
    controller.receive({
      type: 'resources.config.open.response', requestId: 'open', ok: true,
      payload: { sourceId: 'project-config', path: '/project/opencode.jsonc' }
    });
    expect(controller.validate('validate', 'project-config')).toEqual({
      type: 'resources.config.validate', requestId: 'validate',
      payload: { kind: 'agents', sourceId: 'project-config' }
    });
  });

  it('falls back to global scope when no workspace is available', () => {
    const controller = new ResourceConfigurationStateController(() => {});
    controller.activate('skills');
    expect(controller.list('list')).toEqual({
      type: 'resources.config.list', requestId: 'list', payload: { kind: 'skills' }
    });
    deliverList(controller, 'list', { ...snapshot, workspaceAvailable: false }, 'skills');
    expect(controller.state.scope).toBe('global');
    expect(controller.selectScope('workspace')).toBe(false);
    expect(controller.create('create', 'skill', 'review')).toEqual({
      type: 'resources.config.create', requestId: 'create',
      payload: { kind: 'skill', scope: 'global', name: 'review' }
    });
  });

  it('ignores a closed view response without clearing a new view loading state', () => {
    const controller = new ResourceConfigurationStateController(() => {});
    controller.activate('agents');
    controller.list('old');
    controller.activate(null);
    controller.activate('skills');
    controller.list('new');
    expect(deliverList(controller, 'old')).toBe(true);
    expect(controller.state.kind).toBe('skills');
    expect(controller.state.loading).toBe(true);
    expect(controller.state.snapshot).toBeNull();
    deliverList(controller, 'new', snapshot, 'skills');
    expect(controller.state.loading).toBe(false);
    expect(controller.state.snapshot).toBe(snapshot);
  });

  it('isolates a late validation or timeout after scope changes', () => {
    const controller = loadedController();
    controller.validate('old-validate', 'project-config');
    expect(controller.selectScope('global')).toBe(true);
    controller.list('new-list');
    expect(deliverValidation(controller, 'old-validate')).toBe(true);
    expect(controller.state.validations).toEqual({});
    expect(controller.state.scope).toBe('global');
    expect(controller.state.loading).toBe(true);
    controller.selectScope('other');
    expect(controller.fail('new-list', 'Configuration request timed out.')).toBe(true);
    expect(controller.state.error).toBeNull();
    expect(controller.state.scope).toBe('other');
  });

  it('preserves loaded sources when a later refresh fails', () => {
    const controller = loadedController();
    controller.list('refresh');
    expect(controller.state.loading).toBe(true);
    controller.fail('refresh', 'OpenCode configuration sources are unavailable.');
    expect(controller.state.snapshot).toBe(snapshot);
    expect(controller.state.loading).toBe(false);
    expect(controller.state.error).toBe('OpenCode configuration sources are unavailable.');
  });

  it('does not consume mismatched response types or source IDs', () => {
    const controller = loadedController();
    controller.validate('check', 'project-config');
    expect(controller.receive({
      type: 'resources.config.open.response', requestId: 'check', ok: true,
      payload: { sourceId: 'project-config', path: '/project/opencode.jsonc' }
    })).toBe(false);
    expect(controller.receive({
      type: 'resources.config.validate.response', requestId: 'check', ok: true,
      payload: { sourceId: 'different', path: '/different', dirty: false, diagnostics: [] }
    })).toBe(false);
    expect(controller.state.action?.requestId).toBe('check');
    expect(deliverValidation(controller, 'check')).toBe(true);
    expect(controller.state.validations['project-config']?.dirty).toBe(true);
    expect(controller.state.action).toBeNull();
  });

  it('blocks duplicate creation synchronously and permits retry after failure', () => {
    const controller = loadedController();
    expect(controller.create('first', 'agent', ' reviewer ', 'subagent')).toEqual({
      type: 'resources.config.create', requestId: 'first',
      payload: { kind: 'agent', scope: 'workspace', name: 'reviewer', mode: 'subagent' }
    });
    expect(controller.create('duplicate', 'agent', 'reviewer', 'subagent')).toBeNull();
    expect(controller.state.creating).toBe(true);
    controller.fail('first', 'Configuration file creation is already in progress.');
    expect(controller.state.creating).toBe(false);
    expect(controller.state.error).toBe('Configuration file creation is already in progress.');
    expect(controller.create('retry', 'agent', 'reviewer', 'subagent')).not.toBeNull();
  });

  it('does not reopen or report an old creation in a new scope', () => {
    const controller = loadedController();
    controller.create('old-create', 'agent', 'reviewer', 'primary');
    controller.activate(null);
    controller.activate('agents');
    controller.selectScope('global');
    controller.list('current-list');
    deliverList(controller, 'current-list');
    expect(controller.state.creating).toBe(true);
    controller.receive({
      type: 'resources.config.create.response', requestId: 'old-create', ok: true,
      payload: {
        source: { id: 'new-agent', kind: 'agent', scope: 'workspace', name: 'reviewer', path: '/project/reviewer.md', exists: true }
      }
    });
    expect(controller.state.scope).toBe('global');
    expect(controller.state.creating).toBe(false);
    expect(controller.state.createdSource).toBeNull();
    expect(controller.state.snapshot).toBe(snapshot);
    expect(controller.state.error).toBeNull();
  });

  it('requires an existing listed file and never creates in the other scope', () => {
    const controller = loadedController();
    expect(controller.open('unknown', 'not-listed')).toBeNull();
    expect(controller.open('wrong-scope', 'global-config')).toBeNull();
    expect(controller.validate('skill', 'project-skill')).toBeNull();
    controller.selectScope('other');
    expect(controller.open('inline', 'inline')).toBeNull();
    expect(controller.create('inline-create', 'config')).toBeNull();
    controller.selectScope('global');
    expect(controller.open('missing', 'global-config')).toBeNull();
    expect(controller.create('empty', 'skill', ' ')).toBeNull();
  });

  it('replaces a missing configuration entry after creation without mutating the snapshot', () => {
    const controller = loadedController();
    controller.selectScope('global');
    const before = structuredClone(snapshot);
    controller.create('create-config', 'config');
    const source = {
      id: 'created-global-config', kind: 'config' as const, scope: 'global' as const,
      name: 'opencode.json', path: '/global/opencode.json', exists: true
    };
    controller.receive({
      type: 'resources.config.create.response', requestId: 'create-config', ok: true, payload: { source }
    });
    expect(controller.state.createdSource).toBe(source);
    expect(controller.state.snapshot?.sources).toHaveLength(snapshot.sources.length);
    expect(controller.state.snapshot?.sources.find((entry) => entry.path === source.path)).toBe(source);
    expect(snapshot).toEqual(before);
  });

  it('invalidates previous syntax results when refreshing a source list', () => {
    const controller = loadedController();
    controller.validate('check', 'project-config');
    deliverValidation(controller, 'check');
    expect(controller.state.validations['project-config']?.diagnostics[0]?.line).toBe(4);
    controller.list('refresh');
    expect(controller.state.validations).toEqual({});
    deliverList(controller, 'refresh');
    controller.validate('new-check', 'project-config');
    controller.receive({
      type: 'resources.config.validate.response', requestId: 'new-check', ok: true,
      payload: { sourceId: 'project-config', path: '/project/opencode.jsonc', dirty: false, diagnostics: [] }
    });
    expect(controller.state.validations['project-config']).toEqual({
      sourceId: 'project-config', path: '/project/opencode.jsonc', dirty: false, diagnostics: []
    });
  });

  it('rejects creation when the host reports a read-only workspace', () => {
    const controller = new ResourceConfigurationStateController(() => {});
    controller.activate('agents');
    controller.list('list');
    deliverList(controller, 'list', { ...snapshot, canCreate: false });
    expect(controller.create('create', 'agent', 'reviewer')).toBeNull();
  });
});
