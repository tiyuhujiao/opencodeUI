import { describe, expect, it } from 'vitest';
import type { ActiveRunSnapshot, TerminalRunSnapshot } from '../src/shared/protocol';
import type { PlanExecutionOptions, PlanListSnapshot, PlanPreparation, PlanSourcePreview, PlanSummary } from '../src/shared/plans';
import { PlanStateController } from '../webview-ui/src/planState';

const plan: PlanSummary = {
  id: 'plan-a',
  title: 'Add focused tests',
  path: '/workspace/.opencode/ui-plans/plan-a.md',
  createdAt: 100,
  updatedAt: 100,
  sourceSessionId: 'source-session',
  sourceMessageId: 'source-message'
};
const options: PlanExecutionOptions = { model: 'fixture/model', agent: 'build', sessionMode: 'new' };
const source: PlanSourcePreview = {
  sourceId: 'issued-source',
  sessionId: plan.sourceSessionId,
  messageId: plan.sourceMessageId,
  title: plan.title,
  text: '# Actual native source\n\n1. Add tests.',
  expiresAt: 10_000
};
const snapshot: PlanListSnapshot = {
  workspaceAvailable: true,
  canCreate: true,
  plans: [plan],
  errors: [],
  truncated: false
};
const preparation: PlanPreparation = {
  id: 'issued-review',
  plan,
  text: '# Current editor content\n\n- [ ] Run tests.',
  revision: 'revision-a',
  dirty: true,
  options,
  expiresAt: 10_000
};

function controller() {
  const executions: (ActiveRunSnapshot | TerminalRunSnapshot)[] = [];
  const currentViews: boolean[] = [];
  let now = 1_000;
  const state = new PlanStateController(() => {}, (run, currentView) => {
    executions.push(run);
    currentViews.push(currentView);
  }, () => now);
  state.activate(true, null, options);
  return { state, executions, currentViews, setNow: (value: number) => { now = value; } };
}

function load(state: PlanStateController, requestId = 'list') {
  state.list(requestId);
  state.receive({ type: 'plans.list.response', requestId, ok: true, payload: { snapshot } });
}

function review(state: PlanStateController, requestId = 'review') {
  state.select(plan.id);
  state.prepare(requestId);
  state.receive({ type: 'plans.prepare.response', requestId, ok: true, payload: preparation });
}

function activeRun(requestId: string): ActiveRunSnapshot {
  return {
    requestId,
    revision: 1,
    startedAt: 1_000,
    startedNewSession: true,
    promptText: 'Approved plan',
    placeholderTitle: plan.title,
    transcript: [{ role: 'user', parts: [{ type: 'text', text: 'Approved plan' }] }, { role: 'assistant', parts: [] }],
    assistantIndex: 1,
    planExecution: { id: plan.id, title: plan.title, path: plan.path, revision: preparation.revision, options }
  };
}

describe('plan view request state', () => {
  it('loads actual source metadata independently of the plan list and never sends caller text or paths', () => {
    const { state } = controller();
    state.activate(true, { sessionId: source.sessionId, messageId: source.messageId }, options);
    expect(state.list('list')).toEqual({ type: 'plans.list', requestId: 'list' });
    expect(state.source('source')).toEqual({
      type: 'plans.source', requestId: 'source',
      payload: { sessionId: source.sessionId, messageId: source.messageId }
    });
    state.receive({ type: 'plans.list.response', requestId: 'list', ok: true, payload: { snapshot } });
    expect(state.state.action?.requestId).toBe('source');
    state.receive({ type: 'plans.source.response', requestId: 'source', ok: true, payload: source });
    expect(state.state.source?.text).toBe(source.text);
    expect(state.state.title).toBe(source.title);
    expect(state.create('save')).toEqual({
      type: 'plans.create', requestId: 'save', payload: { sourceId: source.sourceId, title: source.title }
    });
    expect(state.create('duplicate')).toBeNull();
    state.receive({ type: 'plans.create.response', requestId: 'save', ok: true, payload: { plan } });
    expect(state.state.page).toBe('review');
    expect(state.state.selectedId).toBe(plan.id);
    expect(state.state.needsPreparation).toBe(true);
    expect(state.state.snapshot?.plans).toHaveLength(1);
  });

  it('ignores source and creation replies after a closed or changed view', () => {
    const { state } = controller();
    state.activate(true, { sessionId: source.sessionId, messageId: source.messageId }, options);
    load(state);
    state.source('old-source');
    state.activate(false, null, options);
    state.activate(true, { sessionId: 'other-session', messageId: 'other-message' }, options);
    state.source('new-source');
    expect(state.receive({ type: 'plans.source.response', requestId: 'old-source', ok: true, payload: source })).toBe(true);
    expect(state.state.source).toBeNull();
    expect(state.state.action?.requestId).toBe('new-source');
    state.receive({
      type: 'plans.source.response', requestId: 'new-source', ok: true,
      payload: { ...source, sourceId: 'new-source-id', sessionId: 'other-session', messageId: 'other-message' }
    });
    load(state, 'current-list');
    state.create('old-create');
    state.activate(false, null, options);
    state.activate(true, null, options);
    load(state, 'reopen-list');
    expect(state.receive({
      type: 'plans.create.response', requestId: 'old-create', ok: true,
      payload: { plan: { ...plan, sourceSessionId: 'other-session', sourceMessageId: 'other-message' } }
    })).toBe(true);
    expect(state.state.page).toBe('list');
    expect(state.state.selectedId).toBeNull();
  });

  it('requires a fresh source and host creation capability', () => {
    const { state, setNow } = controller();
    state.activate(true, { sessionId: source.sessionId, messageId: source.messageId }, options);
    load(state);
    state.source('source');
    state.receive({ type: 'plans.source.response', requestId: 'source', ok: true, payload: source });
    setNow(source.expiresAt);
    expect(state.create('expired')).toBeNull();
    setNow(1_000);
    state.list('read-only');
    state.receive({ type: 'plans.list.response', requestId: 'read-only', ok: true, payload: { snapshot: { ...snapshot, canCreate: false } } });
    expect(state.create('read-only-create')).toBeNull();
  });

  it('requires explicit approval for the exact prepared content and consumes it once', () => {
    const { state } = controller();
    load(state);
    review(state);
    expect(state.execute('unapproved')).toBeNull();
    state.approve(true);
    expect(state.execute('execute')).toEqual({
      type: 'plans.execute', requestId: 'execute', payload: { preparationId: preparation.id }
    });
    expect(state.state.approved).toBe(false);
    expect(state.state.preparation).toBeNull();
    expect(state.isExecutionPending()).toBe(true);
    expect(state.execute('duplicate')).toBeNull();
  });

  it('clears approval and ignores late preparations when execution options change', () => {
    const { state } = controller();
    load(state);
    review(state);
    state.approve(true);
    state.setOptions({ ...options, agent: 'custom-builder' });
    expect(state.state.preparation).toBeNull();
    expect(state.state.approved).toBe(false);
    state.prepare('new-review');
    state.setOptions({ ...options, sessionMode: 'source' });
    state.receive({
      type: 'plans.prepare.response', requestId: 'new-review', ok: true,
      payload: { ...preparation, options: { ...options, agent: 'custom-builder' } }
    });
    expect(state.state.options.sessionMode).toBe('source');
    expect(state.state.preparation).toBeNull();
    expect(state.state.needsPreparation).toBe(true);
  });

  it('expires reviews and invalidates approval before file opening or refreshing', () => {
    const { state, setNow } = controller();
    load(state);
    review(state);
    state.approve(true);
    setNow(preparation.expiresAt);
    expect(state.execute('expired')).toBeNull();
    state.approve(true);
    expect(state.state.approved).toBe(false);
    setNow(1_000);
    state.approve(true);
    expect(state.openFile('open')).toEqual({ type: 'plans.open', requestId: 'open', payload: { id: plan.id } });
    expect(state.state.preparation).toBeNull();
    expect(state.state.approved).toBe(false);
    state.receive({ type: 'plans.open.response', requestId: 'open', ok: true, payload: { id: plan.id, path: plan.path } });
    review(state, 'updated-review');
    state.approve(true);
    state.list('refresh');
    expect(state.state.preparation).toBeNull();
    expect(state.state.approved).toBe(false);
  });

  it('does not consume mismatched response types, plan IDs, source origins or options', () => {
    const { state } = controller();
    load(state);
    state.select(plan.id);
    state.prepare('review');
    expect(state.receive({ type: 'plans.open.response', requestId: 'review', ok: true, payload: { id: plan.id, path: plan.path } })).toBe(false);
    expect(state.receive({ type: 'plans.prepare.response', requestId: 'review', ok: true, payload: { ...preparation, plan: { ...plan, id: 'other' } } })).toBe(false);
    expect(state.receive({ type: 'plans.prepare.response', requestId: 'review', ok: true, payload: { ...preparation, options: { ...options, model: 'different/model' } } })).toBe(false);
    expect(state.state.action?.requestId).toBe('review');
    expect(state.receive({ type: 'plans.prepare.response', requestId: 'review', ok: true, payload: preparation })).toBe(true);
  });

  it('keeps execution uncertainty locked across timeout and reopen until exact host evidence arrives', () => {
    const { state, executions } = controller();
    load(state);
    review(state);
    state.approve(true);
    state.execute('execute');
    state.timeout('execute');
    expect(state.isExecutionPending()).toBe(true);
    expect(state.state.executionUnknown).toBe(true);
    expect(state.execute('retry')).toBeNull();
    expect(state.list('refresh-status')).not.toBeNull();
    state.receive({ type: 'plans.list.response', requestId: 'refresh-status', ok: true, payload: { snapshot: {
      ...snapshot, plans: [{ ...plan, lastRun: { requestId: 'old-run', startedAt: 100, completedAt: 200, outcome: 'done' } }]
    } } });
    expect(state.isExecutionPending()).toBe(true);
    state.activate(false, null, options);
    state.activate(true, null, options);
    expect(state.state.executionUnknown).toBe(true);
    expect(state.observeRun({ ...activeRun('execute'), planExecution: { ...activeRun('execute').planExecution!, id: 'other-plan' } })).toBeNull();
    expect(state.observeRun(activeRun('other-request'))).toBeNull();
    expect(state.observeRun(activeRun('execute'))).toBe('execute');
    expect(state.isExecutionPending()).toBe(false);
    expect(state.state.executionUnknown).toBe(false);
    expect(executions).toHaveLength(1);
    expect(state.receive({
      type: 'plans.execute.response', requestId: 'execute', ok: true, payload: { planId: plan.id, snapshot: activeRun('execute') }
    })).toBe(false);
  });

  it('delivers a late successful execution once without reopening the old view', () => {
    const { state, executions, currentViews } = controller();
    load(state);
    review(state);
    state.approve(true);
    state.execute('execute');
    state.activate(false, null, options);
    state.activate(true, null, options);
    load(state, 'current-list');
    expect(state.receive({
      type: 'plans.execute.response', requestId: 'execute', ok: true, payload: { planId: plan.id, snapshot: activeRun('execute') }
    })).toBe(true);
    expect(state.state.page).toBe('list');
    expect(state.state.selectedId).toBeNull();
    expect(state.state.executionPending).toBe(false);
    expect(executions).toHaveLength(1);
    expect(currentViews).toEqual([false]);
  });

  it('recovers a trustworthy terminal execution without marking plan acceptance complete', () => {
    const { state, executions } = controller();
    load(state);
    review(state);
    state.approve(true);
    state.execute('execute');
    state.timeout('execute');
    const terminal: TerminalRunSnapshot = { ...activeRun('execute'), outcome: 'done', completedAt: 2_000 };
    expect(state.observeRun(terminal)).toBe('execute');
    expect(executions[0]).toEqual(terminal);
    expect(state.state.approved).toBe(false);
    expect(state.state.snapshot?.plans[0]?.lastRun).toBeUndefined();
  });

  it.each(['active', 'terminal'] as const)('preserves a reopened list error while matching %s evidence clears an old admission', (kind) => {
    const { state, executions, currentViews } = controller();
    load(state);
    review(state);
    state.approve(true);
    state.execute('execute');
    state.timeout('execute');
    state.activate(false, null, options);
    const reopenedOptions = { ...options, model: 'fixture/new-view-model', agent: 'new-view-agent' };
    state.activate(true, null, reopenedOptions);
    expect(state.list('new-list')).not.toBeNull();
    state.fail('new-list', 'New plan list unavailable.');
    expect(state.state.error).toBe('New plan list unavailable.');
    expect(state.isExecutionPending()).toBe(true);
    const run: ActiveRunSnapshot | TerminalRunSnapshot = kind === 'active'
      ? activeRun('execute')
      : { ...activeRun('execute'), outcome: 'done', completedAt: 2_000 };

    expect(state.observeRun(run)).toBe('execute');
    expect(state.isExecutionPending()).toBe(false);
    expect(state.state).toMatchObject({
      page: 'list',
      selectedId: null,
      options: reopenedOptions,
      error: 'New plan list unavailable.',
      executionPending: false,
      executionUnknown: false,
      loading: false,
      action: null,
      preparation: null,
      approved: false
    });
    expect(executions).toEqual([run]);
    expect(currentViews).toEqual([false]);
    expect(state.receive({
      type: 'plans.execute.response', requestId: 'execute', ok: true,
      payload: { planId: plan.id, snapshot: activeRun('execute') }
    })).toBe(false);
    expect(state.state.error).toBe('New plan list unavailable.');
  });

  it.each(['active', 'terminal'] as const)('clears current-view execution uncertainty when matching %s evidence arrives', (kind) => {
    const { state, executions, currentViews } = controller();
    load(state);
    review(state);
    state.approve(true);
    state.execute('execute');
    expect(state.timeout('execute')).toBe(true);
    expect(state.state.error).toBe('Execution status unknown.');
    const run: ActiveRunSnapshot | TerminalRunSnapshot = kind === 'active'
      ? activeRun('execute')
      : { ...activeRun('execute'), outcome: 'done', completedAt: 2_000 };

    expect(state.observeRun(run)).toBe('execute');
    expect(state.isExecutionPending()).toBe(false);
    expect(state.state).toMatchObject({
      page: 'review',
      selectedId: plan.id,
      options,
      error: null,
      executionPending: false,
      executionUnknown: false,
      action: null,
      preparation: null,
      approved: false
    });
    expect(executions).toEqual([run]);
    expect(currentViews).toEqual([true]);
    expect(state.observeRun(run)).toBeNull();
    expect(executions).toHaveLength(1);
  });

  it('preserves the loaded list after refresh failure and requires a new review after execution failure', () => {
    const { state } = controller();
    load(state);
    state.list('failed-list');
    state.fail('failed-list', 'Plan list unavailable');
    expect(state.state.snapshot).toBe(snapshot);
    expect(state.state.loading).toBe(false);
    review(state);
    state.approve(true);
    state.execute('execute');
    state.fail('execute', 'Plan changed since approval.');
    expect(state.state.executionPending).toBe(false);
    expect(state.state.preparation).toBeNull();
    expect(state.state.approved).toBe(false);
    expect(state.execute('retry')).toBeNull();
    expect(state.prepare('review-again')).not.toBeNull();
  });
});
