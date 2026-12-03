import { describe, expect, it } from 'vitest';
import {
  isExtensionResponseMessage,
  isWebviewRequestMessage,
  isWhitelistedWebviewRequestType,
  type ActiveRunSnapshot
} from '../src/shared/protocol';
import {
  PLAN_LIST_LIMIT,
  PLAN_TEXT_MAX_CHARS,
  PLAN_TITLE_MAX_CHARS,
  type PlanExecutionContext,
  type PlanExecutionOptions,
  type PlanListSnapshot,
  type PlanPreparation,
  type PlanSourcePreview,
  type PlanSummary
} from '../src/shared/plans';

const request = (type: string, payload?: unknown) => ({
  type, requestId: 'plan-request', ...(payload === undefined ? {} : { payload })
});
const response = (type: string, payload: unknown, requestId = 'plan-request') => ({
  type, requestId, ok: true, payload
});
const plan: PlanSummary = {
  id: 'plan-1',
  title: 'Repair cache invalidation',
  path: '/workspace/.opencode/ui-plans/plan-1.md',
  createdAt: 50,
  updatedAt: 80,
  sourceSessionId: 'ses-source',
  sourceMessageId: 'msg-source'
};
const options: PlanExecutionOptions = { model: 'fixture/model', agent: 'build', sessionMode: 'new' };
const source: PlanSourcePreview = {
  sourceId: 'source-1',
  sessionId: plan.sourceSessionId,
  messageId: plan.sourceMessageId,
  title: plan.title,
  text: '# Plan\n\n- Repair the cache.\n- Verify cache tests.',
  expiresAt: 1_000
};
const preparation: PlanPreparation = {
  id: 'review-1',
  plan,
  text: source.text,
  revision: 'sha256:approved-revision',
  dirty: true,
  options,
  expiresAt: 1_000
};
const context: PlanExecutionContext = {
  id: plan.id, title: plan.title, path: plan.path, revision: preparation.revision, options
};
const activeRun: ActiveRunSnapshot = {
  requestId: 'run-plan',
  revision: 1,
  sessionId: 'ses-execution',
  startedAt: 100,
  promptText: 'Implement the approved plan.',
  placeholderTitle: 'Repair cache invalidation',
  startedNewSession: true,
  transcript: [
    { id: 'msg-user', role: 'user', parts: [{ type: 'text', text: 'Implement the approved plan.' }] },
    { role: 'assistant', parts: [] }
  ],
  assistantIndex: 1,
  planExecution: context
};
const snapshot: PlanListSnapshot = {
  workspaceAvailable: true, canCreate: true, plans: [plan], errors: [], truncated: false
};
const identities: unknown[] = ['', ' \n\t ', 'bad\0id', 'x'.repeat(257), 42, null, [], {}];
const attackKeys = [
  'path', 'text', 'revision', 'sessionId', 'files', 'command', 'approved', 'autoApprove',
  '__proto__', 'constructor', 'prototype'
];

describe('plan request protocol', () => {
  it('whitelists the six plan requests but not guessed plan mutation routes', () => {
    for (const type of ['plans.list', 'plans.source', 'plans.create', 'plans.open', 'plans.prepare', 'plans.execute']) {
      expect(isWhitelistedWebviewRequestType(type)).toBe(true);
    }
    for (const type of ['plans.delete', 'plans.update', 'plans.executeNow', 'plans.prepare.response', 'plan_enter', 'plan_exit']) {
      expect(isWhitelistedWebviewRequestType(type)).toBe(false);
      expect(isWebviewRequestMessage(request(type, {}))).toBe(false);
    }
  });

  it('keeps list requests payload-free so a caller cannot redirect the workspace', () => {
    expect(isWebviewRequestMessage(request('plans.list'))).toBe(true);
    expect(isWebviewRequestMessage({ ...request('plans.list'), payload: undefined })).toBe(true);
    for (const payload of [null, {}, [], 'list', { path: '/other' }, { workspace: '/other' }]) {
      expect(isWebviewRequestMessage(request('plans.list', payload))).toBe(false);
    }
  });

  it('requires bounded native session and message identities for source previews', () => {
    const payload = { sessionId: 'ses-source', messageId: 'msg-source' };
    expect(isWebviewRequestMessage(request('plans.source', payload))).toBe(true);
    for (const field of ['sessionId', 'messageId']) {
      for (const value of identities) {
        expect(isWebviewRequestMessage(request('plans.source', { ...payload, [field]: value }))).toBe(false);
      }
    }
    for (const extra of ['path', 'text', 'role', 'finish', 'parts', 'sourceId', 'workspace']) {
      expect(isWebviewRequestMessage(request('plans.source', { ...payload, [extra]: 'unapproved' }))).toBe(false);
    }
    for (const payload of [undefined, null, [], {}, { sessionId: 'ses-source' }, { messageId: 'msg-source' }]) {
      expect(isWebviewRequestMessage(request('plans.source', payload))).toBe(false);
    }
  });

  it('creates only from a reviewed source identity and a bounded human title', () => {
    const payload = { sourceId: 'source-1', title: 'Repair cache invalidation' };
    expect(isWebviewRequestMessage(request('plans.create', payload))).toBe(true);
    expect(isWebviewRequestMessage(request('plans.create', { ...payload, title: 't'.repeat(PLAN_TITLE_MAX_CHARS) }))).toBe(true);
    for (const value of identities) {
      expect(isWebviewRequestMessage(request('plans.create', { ...payload, sourceId: value }))).toBe(false);
    }
    for (const title of ['', ' \n ', 0, null, [], 't'.repeat(PLAN_TITLE_MAX_CHARS + 1), 'bad\0title']) {
      expect(isWebviewRequestMessage(request('plans.create', { ...payload, title }))).toBe(false);
    }
    for (const extra of attackKeys) {
      expect(isWebviewRequestMessage(request('plans.create', { ...payload, [extra]: 'unapproved' }))).toBe(false);
    }
  });

  it('opens and confirms only issued identities, never supplied filenames or approval text', () => {
    for (const [type, field] of [['plans.open', 'id'], ['plans.execute', 'preparationId']]) {
      const payload = { [field]: 'issued-1' };
      expect(isWebviewRequestMessage(request(type, payload))).toBe(true);
      for (const value of identities) {
        expect(isWebviewRequestMessage(request(type, { [field]: value }))).toBe(false);
      }
      for (const extra of attackKeys) {
        expect(isWebviewRequestMessage(request(type, { ...payload, [extra]: 'unapproved' }))).toBe(false);
      }
      for (const invalid of [undefined, null, [], {}, 'issued-1']) {
        expect(isWebviewRequestMessage(request(type, invalid))).toBe(false);
      }
    }
  });

  it('prepares with strict typed execution options and an explicit session mode', () => {
    const payload = { id: plan.id, options };
    expect(isWebviewRequestMessage(request('plans.prepare', payload))).toBe(true);
    expect(isWebviewRequestMessage(request('plans.prepare', {
      ...payload, options: { ...options, sessionMode: 'source', thinking: false, variant: 'low' }
    }))).toBe(true);
    for (const value of identities) {
      expect(isWebviewRequestMessage(request('plans.prepare', { ...payload, id: value }))).toBe(false);
    }
    for (const extra of attackKeys) {
      expect(isWebviewRequestMessage(request('plans.prepare', { ...payload, [extra]: 'unapproved' }))).toBe(false);
      expect(isWebviewRequestMessage(request('plans.prepare', {
        ...payload, options: { ...options, [extra]: 'unapproved' }
      }))).toBe(false);
    }
    for (const invalid of [
      undefined, null, [], {}, { ...options, model: '' }, { ...options, model: 'm'.repeat(513) },
      { ...options, agent: ' ' }, { ...options, agent: 'a'.repeat(257) },
      { ...options, model: 'bad\0model' }, { ...options, agent: 'bad\0agent' },
      { ...options, sessionMode: 'current' }, { ...options, sessionMode: 0 },
      { ...options, thinking: 'false' }, { ...options, variant: [] },
      { ...options, variant: 'v'.repeat(257) }
    ]) {
      expect(isWebviewRequestMessage(request('plans.prepare', { ...payload, options: invalid }))).toBe(false);
    }
  });
});

describe('plan response protocol', () => {
  it('accepts complete typed source, list, create, open, preparation and execution responses', () => {
    for (const [type, payload] of [
      ['plans.list.response', { snapshot }],
      ['plans.source.response', source],
      ['plans.create.response', { plan }],
      ['plans.open.response', { id: plan.id, path: plan.path }],
      ['plans.prepare.response', preparation],
      ['plans.execute.response', { planId: plan.id, snapshot: activeRun }]
    ]) {
      const requestId = type === 'plans.execute.response' ? activeRun.requestId : 'plan-request';
      expect(isExtensionResponseMessage(response(type as string, payload, requestId))).toBe(true);
      expect(isExtensionResponseMessage({ ...response(type as string, payload, requestId), ok: false })).toBe(false);
      for (const invalid of [undefined, null, [], {}, 1, 'ack']) {
        expect(isExtensionResponseMessage(response(type as string, invalid, requestId))).toBe(false);
      }
    }
    expect(isExtensionResponseMessage(response('plans.source.response', {
      ...source, text: 't'.repeat(PLAN_TEXT_MAX_CHARS)
    }))).toBe(true);
    expect(isExtensionResponseMessage(response('plans.prepare.response', {
      ...preparation, dirty: false, options: { ...options, thinking: false }
    }))).toBe(true);
  });

  it('rejects malformed or oversized source previews and stale-review shapes', () => {
    for (const invalid of [
      { ...source, sourceId: '' }, { ...source, messageId: ' ' },
      { ...source, title: 't'.repeat(PLAN_TITLE_MAX_CHARS + 1) },
      { ...source, text: ' ' }, { ...source, text: 't'.repeat(PLAN_TEXT_MAX_CHARS + 1) },
      { ...source, expiresAt: Number.NaN }, { ...source, expiresAt: -1 }
    ]) {
      expect(isExtensionResponseMessage(response('plans.source.response', invalid))).toBe(false);
    }
    for (const invalid of [
      { ...preparation, plan: {} }, { ...preparation, revision: '' },
      { ...preparation, dirty: 'true' }, { ...preparation, text: 't'.repeat(PLAN_TEXT_MAX_CHARS + 1) },
      { ...preparation, options: { ...options, text: 'Changed after approval' } },
      { ...preparation, expiresAt: Number.POSITIVE_INFINITY }
    ]) {
      expect(isExtensionResponseMessage(response('plans.prepare.response', invalid))).toBe(false);
    }
  });

  it('validates nested saved metadata and bounds file-open acknowledgements', () => {
    expect(isExtensionResponseMessage(response('plans.list.response', {
      snapshot: { ...snapshot, workspaceAvailable: false, canCreate: false, plans: [] }
    }))).toBe(true);
    for (const invalid of [
      { ...snapshot, canCreate: 'yes' },
      { ...snapshot, plans: [{ ...plan, sourceSessionId: '' }] },
      { ...snapshot, plans: Array.from({ length: PLAN_LIST_LIMIT + 1 }, () => plan) },
      { ...snapshot, errors: [42] }
    ]) {
      expect(isExtensionResponseMessage(response('plans.list.response', { snapshot: invalid }))).toBe(false);
    }
    expect(isExtensionResponseMessage(response('plans.create.response', {
      plan: { ...plan, lastRun: { requestId: 'run-1', startedAt: 100, outcome: ['done'] } }
    }))).toBe(false);
    for (const invalid of [
      { id: '', path: plan.path }, { id: plan.id, path: '' },
      { id: 'i'.repeat(257), path: plan.path }, { id: plan.id, path: 'p'.repeat(16_385) },
      { id: plan.id, path: '/bad\0path' }
    ]) {
      expect(isExtensionResponseMessage(response('plans.open.response', invalid))).toBe(false);
    }
  });

  it('requires a real active-run snapshot in execution acknowledgements', () => {
    for (const invalid of [
      { planId: '', snapshot: activeRun },
      { planId: 'plan-different', snapshot: activeRun },
      { planId: plan.id, snapshot: null },
      { planId: plan.id, snapshot: {} },
      { planId: plan.id, snapshot: { ...activeRun, requestId: '' } },
      { planId: plan.id, snapshot: { ...activeRun, startedAt: Number.NaN } },
      { planId: plan.id, snapshot: { ...activeRun, startedAt: -1 } },
      { planId: plan.id, snapshot: { ...activeRun, revision: -1 } },
      { planId: plan.id, snapshot: { ...activeRun, revision: 1.5 } },
      { planId: plan.id, snapshot: { ...activeRun, transcript: null } },
      { planId: plan.id, snapshot: { ...activeRun, assistantIndex: -1 } },
      { planId: plan.id, snapshot: { ...activeRun, assistantIndex: activeRun.transcript.length } },
      { planId: plan.id, snapshot: { ...activeRun, assistantIndex: 0 } },
      { planId: plan.id, snapshot: { ...activeRun, transcript: [{ role: 'assistant', parts: 'not-parts' }] } },
      { planId: plan.id, snapshot: { ...activeRun, planExecution: undefined } },
      { planId: plan.id, snapshot: { ...activeRun, planExecution: { ...context, id: 'plan-different' } } },
      { planId: plan.id, snapshot: { ...activeRun, planExecution: { ...context, revision: '' } } },
      { planId: plan.id, snapshot: { ...activeRun, planExecution: { ...context, options: undefined } } },
      { planId: plan.id, snapshot: { ...activeRun, planExecution: { ...context, options: { ...options, model: '' } } } }
    ]) {
      expect(isExtensionResponseMessage(response('plans.execute.response', invalid, activeRun.requestId))).toBe(false);
    }
    expect(isExtensionResponseMessage(response('plans.execute.response', {
      planId: plan.id, snapshot: activeRun
    }, 'wrong-execution-request'))).toBe(false);
  });

  it('preserves ordinary run snapshots while validating an optional plan execution context', () => {
    const ordinary = { ...activeRun, planExecution: undefined };
    for (const type of ['run.snapshot', 'webview.ready.ack']) {
      const payload = {
        hostKind: 'local-windows', isSupportedHost: true, queue: { items: [] }, activeRun: ordinary
      };
      expect(isExtensionResponseMessage(response(type, payload))).toBe(true);
      expect(isExtensionResponseMessage(response(type, { ...payload, activeRun }))).toBe(true);
      expect(isExtensionResponseMessage(response(type, {
        ...payload, terminalRun: { ...activeRun, outcome: 'done', completedAt: 120 }
      }))).toBe(true);
      for (const invalid of [null, [], {}, { ...context, id: '' }, { ...context, path: '/bad\0path' }]) {
        expect(isExtensionResponseMessage(response(type, {
          ...payload, activeRun: { ...activeRun, planExecution: invalid }
        }))).toBe(false);
        expect(isExtensionResponseMessage(response(type, {
          ...payload, terminalRun: { ...activeRun, outcome: 'done', completedAt: 120, planExecution: invalid }
        }))).toBe(false);
      }
    }
  });
});
