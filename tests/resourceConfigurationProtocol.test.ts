import { describe, expect, it } from 'vitest';
import { isExtensionResponseMessage, isWebviewRequestMessage } from '../src/shared/protocol';

const request = (type: string, payload: unknown) => ({ type, requestId: 'config-request', payload });
const response = (type: string, payload: unknown) => ({
  type, requestId: 'config-request', ok: true, payload
});
const source = {
  id: 'source-1',
  kind: 'config',
  scope: 'global',
  name: 'opencode.jsonc',
  path: '/home/user/.config/opencode/opencode.jsonc',
  exists: true
};
const snapshot = {
  sources: [source],
  workspaceAvailable: true,
  canCreate: true,
  truncated: false,
  errors: []
};

describe('resource configuration protocol', () => {
  it('restricts resource list requests to the three configurable resource kinds', () => {
    for (const kind of ['agents', 'skills', 'mcp']) {
      expect(isWebviewRequestMessage(request('resources.config.list', { kind }))).toBe(true);
    }
    for (const payload of [undefined, [], { kind: 'thinking' }, { kind: 'config' }]) {
      expect(isWebviewRequestMessage(request('resources.config.list', payload))).toBe(false);
    }
  });

  it('requires a bounded source identity for opening and checking files', () => {
    for (const type of ['resources.config.open', 'resources.config.validate']) {
      expect(isWebviewRequestMessage(request(type, { kind: 'mcp', sourceId: 'source-1' }))).toBe(true);
      for (const sourceId of ['', ' ', 'source\0file', 'a'.repeat(257), 42]) {
        expect(isWebviewRequestMessage(request(type, { kind: 'mcp', sourceId }))).toBe(false);
      }
      expect(isWebviewRequestMessage(request(type, { kind: 'mcp', path: '/arbitrary/file' }))).toBe(false);
      expect(isWebviewRequestMessage(request(type, { kind: 'thinking', sourceId: 'source-1' }))).toBe(false);
    }
  });

  it('bounds diagnostic jump positions and requires a line when a column is supplied', () => {
    const payload = { kind: 'mcp', sourceId: 'source-1' };
    expect(isWebviewRequestMessage(request('resources.config.open', { ...payload, line: 2, column: 3 }))).toBe(true);
    for (const line of [0, -1, 1.5, Number.POSITIVE_INFINITY, 10_000_001, '2']) {
      expect(isWebviewRequestMessage(request('resources.config.open', { ...payload, line }))).toBe(false);
    }
    expect(isWebviewRequestMessage(request('resources.config.open', { ...payload, column: 1 }))).toBe(false);
    expect(isWebviewRequestMessage(request('resources.config.open', { ...payload, line: 1, column: 0 }))).toBe(false);
  });

  it('keeps creation on explicit writable scopes and separates definition fields', () => {
    for (const scope of ['workspace', 'global']) {
      expect(isWebviewRequestMessage(request('resources.config.create', {
        kind: 'config', scope
      }))).toBe(true);
      expect(isWebviewRequestMessage(request('resources.config.create', {
        kind: 'skill', scope, name: 'review'
      }))).toBe(true);
      for (const mode of ['primary', 'subagent', 'all', undefined]) {
        expect(isWebviewRequestMessage(request('resources.config.create', {
          kind: 'agent', scope, name: 'review', mode
        }))).toBe(true);
      }
    }
    for (const payload of [
      { kind: 'agent', scope: 'other', name: 'review' },
      { kind: 'mcp', scope: 'workspace', name: 'review' },
      { kind: 'agent', scope: 'global', name: '' },
      { kind: 'agent', scope: 'global', name: 'a'.repeat(65) },
      { kind: 'agent', scope: 'global', name: 'review', mode: 'hidden' },
      { kind: 'skill', scope: 'global', name: 'review', mode: 'primary' },
      { kind: 'config', scope: 'global', name: '/arbitrary/file' }
    ]) {
      expect(isWebviewRequestMessage(request('resources.config.create', payload))).toBe(false);
    }
  });

  it('accepts bounded file metadata including missing and non-file sources', () => {
    expect(isExtensionResponseMessage(response('resources.config.list.response', {
      kind: 'mcp', snapshot
    }))).toBe(true);
    expect(isExtensionResponseMessage(response('resources.config.list.response', {
      kind: 'skills',
      snapshot: {
        ...snapshot,
        canCreate: false,
        truncated: true,
        sources: [
          { ...source, exists: false },
          { id: 'inline', kind: 'config', scope: 'other', name: 'OPENCODE_CONFIG_CONTENT', exists: true }
        ]
      }
    }))).toBe(true);
    for (const invalid of [
      { ...snapshot, canCreate: 'yes' },
      { ...snapshot, truncated: undefined },
      { ...snapshot, errors: [42] },
      { ...snapshot, sources: [{ ...source, name: '' }] },
      { ...snapshot, sources: [{ ...source, scope: 'remote' }] },
      { ...snapshot, sources: [{ ...source, exists: 'true' }] },
      { ...snapshot, sources: [{ ...source, path: '/bad\0path' }] },
      { ...snapshot, sources: Array.from({ length: 2001 }, () => source) }
    ]) {
      expect(isExtensionResponseMessage(response('resources.config.list.response', {
        kind: 'agents', snapshot: invalid
      }))).toBe(false);
    }
  });

  it('preserves unsaved-buffer diagnostics while bounding their size and coordinates', () => {
    const validation = {
      sourceId: source.id,
      path: source.path,
      dirty: true,
      diagnostics: [{ line: 2, column: 4, message: 'PropertyNameExpected' }]
    };
    expect(isExtensionResponseMessage(response('resources.config.validate.response', validation))).toBe(true);
    expect(isExtensionResponseMessage(response('resources.config.validate.response', {
      ...validation, dirty: false, diagnostics: []
    }))).toBe(true);
    for (const invalid of [
      { ...validation, dirty: 'true' },
      { ...validation, sourceId: '' },
      { ...validation, diagnostics: [{ line: 0, column: 1, message: 'Invalid' }] },
      { ...validation, diagnostics: [{ line: 1, column: Number.NaN, message: 'Invalid' }] },
      { ...validation, diagnostics: [{ line: 1, column: 1, message: 'a'.repeat(4097) }] },
      { ...validation, diagnostics: Array.from({ length: 21 }, () => validation.diagnostics[0]) }
    ]) {
      expect(isExtensionResponseMessage(response('resources.config.validate.response', invalid))).toBe(false);
    }
  });

  it('validates open and create acknowledgements instead of accepting generic payloads', () => {
    expect(isExtensionResponseMessage(response('resources.config.open.response', {
      sourceId: source.id, path: source.path
    }))).toBe(true);
    expect(isExtensionResponseMessage(response('resources.config.create.response', { source }))).toBe(true);
    expect(isExtensionResponseMessage(response('resources.config.open.response', {
      sourceId: source.id, path: ''
    }))).toBe(false);
    expect(isExtensionResponseMessage(response('resources.config.create.response', { source: {} }))).toBe(false);
    expect(isExtensionResponseMessage({
      ...response('resources.config.list.response', { kind: 'mcp', snapshot }), ok: false
    })).toBe(false);
  });
});
