import { describe, expect, it } from 'vitest';
import {
  PLAN_LIST_LIMIT,
  PLAN_REVIEW_TTL_MS,
  PLAN_TEXT_MAX_CHARS,
  PLAN_TITLE_MAX_CHARS,
  formatApprovedPlanPrompt,
  getPlanText,
  isCompletedPlanSource,
  isPlanExecutionContext,
  isPlanExecutionOptions,
  isPlanListSnapshot,
  isPlanPreparation,
  isPlanRunRecord,
  isPlanSourcePreview,
  isPlanSummary,
  type PlanExecutionContext,
  type PlanExecutionOptions,
  type PlanListSnapshot,
  type PlanPreparation,
  type PlanRunRecord,
  type PlanSourcePreview,
  type PlanSummary
} from '../src/shared/plans';

const options: PlanExecutionOptions = {
  model: 'fixture/model',
  agent: 'build',
  sessionMode: 'new'
};
const run: PlanRunRecord = {
  requestId: 'run-plan',
  sessionId: 'ses-execution',
  startedAt: 100,
  completedAt: 120,
  outcome: 'done'
};
const plan: PlanSummary = {
  id: 'plan-1',
  title: 'Repair cache invalidation',
  path: '/workspace/.opencode/ui-plans/plan-1.md',
  createdAt: 50,
  updatedAt: 80,
  sourceSessionId: 'ses-source',
  sourceMessageId: 'msg-source'
};
const source: PlanSourcePreview = {
  sourceId: 'source-1',
  sessionId: 'ses-source',
  messageId: 'msg-source',
  title: 'Repair cache invalidation',
  text: '# Scope\n\nRepair the cache.\n\n## Acceptance\n\n- Run the cache tests.',
  expiresAt: 1_000
};
const preparation: PlanPreparation = {
  id: 'review-1',
  plan,
  text: source.text,
  revision: 'sha256:approved-revision',
  dirty: false,
  options,
  expiresAt: 1_000
};
const context: PlanExecutionContext = {
  id: plan.id,
  title: plan.title,
  path: plan.path,
  revision: preparation.revision,
  options
};
const snapshot: PlanListSnapshot = {
  workspaceAvailable: true,
  canCreate: true,
  plans: [plan],
  errors: [],
  truncated: false
};
const invalidRecords: unknown[] = [null, undefined, 0, 'plan', [], true];
const invalidTimes: unknown[] = [-1, Number.NaN, Number.POSITIVE_INFINITY, '100', null];
const invalidText: unknown[] = ['', ' \n\t ', 0, null, {}, []];

describe('plan source text', () => {
  it('extracts only visible text and retains Markdown structure within each part', () => {
    const parts = [
      { type: 'text', text: '  # Scope\n\n- First step\n- Second step  ' },
      { type: 'reasoning', text: 'Private reasoning is not a plan.' },
      { type: 'tool', text: 'Tool output is not a plan.' },
      { type: 'image', text: 'Image metadata is not a plan.' },
      { type: 'unknown', text: 'Unknown metadata is not a plan.' },
      { type: 'text', text: 42 },
      { type: 'text', text: ' \n\t ' },
      { type: 'text', text: '## Acceptance\n\n- Verify the result.' }
    ];
    expect(getPlanText(parts)).toBe(
      '  # Scope\n\n- First step\n- Second step  \n\n## Acceptance\n\n- Verify the result.'
    );
    expect(getPlanText(parts)).not.toContain('reasoning');
    expect(getPlanText(parts)).not.toContain('Tool output');
  });

  it('does not invent a plan from an empty response or non-text parts', () => {
    expect(getPlanText([])).toBe('');
    expect(getPlanText([
      { type: 'reasoning', text: 'Think first.' },
      { type: 'tool', text: 'Tests passed.' },
      { type: 'text', text: undefined },
      { type: 'text', text: null }
    ])).toBe('');
  });

  it('requires a completed assistant response with a stop or end_turn finish', () => {
    for (const finish of ['stop', 'end_turn', ' STOP ', 'End_Turn']) {
      expect(isCompletedPlanSource({ role: 'assistant', finish, parts: [{ type: 'text', text: 'A plan.' }] })).toBe(true);
    }
    for (const finish of [undefined, '', 'tool-calls', 'length', 'error', 'cancelled', 'unknown']) {
      expect(isCompletedPlanSource({ role: 'assistant', finish, parts: [{ type: 'text', text: 'A plan.' }] })).toBe(false);
    }
    for (const role of ['user', 'unknown', 'system']) {
      expect(isCompletedPlanSource({ role, finish: 'stop', parts: [{ type: 'text', text: 'A plan.' }] })).toBe(false);
    }
    expect(isCompletedPlanSource({ role: 'assistant', finish: 'stop', parts: [{ type: 'reasoning', text: 'Only thinking.' }] })).toBe(false);
    expect(isCompletedPlanSource({ role: 'assistant', finish: 'end_turn', parts: [{ type: 'text', text: '  ' }] })).toBe(false);
  });
});

describe('approved plan prompt', () => {
  it('preserves the exact approved editor text and records its revision and unsaved source', () => {
    const text = '  # Approved scope\r\n\r\n- Keep these spaces.  \r\n\r\n## Acceptance\r\n- Observe exit status.\r\n';
    const reviewed = { ...preparation, text, dirty: true };
    const prompt = formatApprovedPlanPrompt(reviewed);
    expect(prompt).toContain(`\`\`\`markdown\n${text}\n\`\`\``);
    expect(prompt).toContain(`Approved revision: ${reviewed.revision}`);
    expect(prompt).toContain('Source: the current editor buffer, including unsaved changes.');
    expect(reviewed.text).toBe(text);
    expect(preparation.dirty).toBe(false);
  });

  it('uses a fence longer than any backtick run in the approved text', () => {
    const text = '# Scope\n\n```ts\nconst x = `value`;\n```\n\n``````embedded``````\n';
    const prompt = formatApprovedPlanPrompt({ ...preparation, text });
    const fence = '`'.repeat(7);
    expect(prompt).toContain(`${fence}markdown\n${text}\n${fence}`);
    expect(prompt.endsWith(fence)).toBe(true);
  });

  it('handles unusually long fences and the maximum accepted body without truncation', () => {
    const longFence = '`'.repeat(2_000);
    const fencedText = `# Scope\n${longFence}\nLiteral fence content.\n${longFence}`;
    const fencedPrompt = formatApprovedPlanPrompt({ ...preparation, text: fencedText });
    expect(fencedPrompt).toContain(`${'`'.repeat(2_001)}markdown\n${fencedText}\n${'`'.repeat(2_001)}`);
    const maximumText = 'x'.repeat(PLAN_TEXT_MAX_CHARS);
    expect(formatApprovedPlanPrompt({ ...preparation, text: maximumText })).toContain(maximumText);
  });

  it('quotes title and path metadata instead of adding unquoted lines from them', () => {
    const titled = {
      ...preparation,
      plan: { ...plan, title: 'Title "\nNot an instruction', path: 'C:\\project\\a\nb.md' }
    };
    const prompt = formatApprovedPlanPrompt(titled);
    expect(prompt).toContain(`Plan: ${JSON.stringify(titled.plan.title)}`);
    expect(prompt).toContain(`Plan file: ${JSON.stringify(titled.plan.path)}`);
    expect(prompt).not.toContain('\nNot an instruction\n');
    expect(prompt).not.toContain('including unsaved changes');
  });

  it('requires observed acceptance evidence instead of promising automatic success', () => {
    const prompt = formatApprovedPlanPrompt(preparation);
    expect(prompt).toContain('Report each acceptance criterion with observed evidence, or mark it unverified.');
    expect(prompt).toContain('Do not treat a successful task status or a statement in tool output as proof');
    expect(prompt).toContain('Do not commit, push, publish, or perform destructive actions unless the approved plan explicitly authorizes them.');
    expect(prompt).not.toContain('All acceptance criteria passed');
    expect(prompt).not.toContain('The plan has been verified');
  });
});

describe('plan shared guards', () => {
  it('defines bounded review and list limits without coupling expiry to local wall-clock time', () => {
    expect(PLAN_REVIEW_TTL_MS).toBe(300_000);
    expect(PLAN_LIST_LIMIT).toBe(100);
    expect(PLAN_TITLE_MAX_CHARS).toBe(160);
    expect(PLAN_TEXT_MAX_CHARS).toBe(60_000);
    expect(isPlanSourcePreview({ ...source, expiresAt: 0 })).toBe(true);
    expect(isPlanPreparation({ ...preparation, expiresAt: 0 })).toBe(true);
  });

  it('rejects NULs in metadata and approval text without rejecting ordinary Markdown line breaks', () => {
    expect(isPlanExecutionOptions({ ...options, model: 'fixture\0/model' })).toBe(false);
    expect(isPlanExecutionOptions({ ...options, agent: 'build\0' })).toBe(false);
    expect(isPlanRunRecord({ ...run, requestId: 'run\0plan' })).toBe(false);
    expect(isPlanSummary({ ...plan, path: '/workspace/bad\0plan.md' })).toBe(false);
    expect(isPlanSummary({ ...plan, sourceMessageId: 'msg\0source' })).toBe(false);
    expect(isPlanSourcePreview({ ...source, text: 'approved\0text' })).toBe(false);
    expect(isPlanPreparation({ ...preparation, revision: 'revision\0changed' })).toBe(false);
    expect(isPlanPreparation({ ...preparation, text: 'approved\0text' })).toBe(false);
    expect(isPlanExecutionContext({ ...context, path: '/workspace/bad\0plan.md' })).toBe(false);
    expect(isPlanPreparation({ ...preparation, text: '# Scope\r\n\r\n- One step.\n' })).toBe(true);
  });

  it('accepts only declared execution options and preserves explicit false', () => {
    expect(isPlanExecutionOptions(options)).toBe(true);
    expect(isPlanExecutionOptions({
      ...options, sessionMode: 'source', thinking: false, variant: 'low'
    })).toBe(true);
    expect(isPlanExecutionOptions({
      ...options, thinking: true, variant: undefined
    })).toBe(true);
    for (const field of ['path', 'text', 'sessionId', 'cwd', 'command', 'files', 'autoApprove']) {
      expect(isPlanExecutionOptions({ ...options, [field]: 'unapproved' })).toBe(false);
    }
    for (const invalid of [
      ...invalidRecords,
      { ...options, model: ' '.repeat(5) },
      { ...options, model: 'm'.repeat(513) },
      { ...options, agent: '' },
      { ...options, agent: 'a'.repeat(257) },
      { ...options, sessionMode: 'current' },
      { ...options, thinking: 'true' },
      { ...options, variant: [] },
      { ...options, variant: '' },
      { ...options, variant: 'v'.repeat(257) }
    ]) {
      expect(isPlanExecutionOptions(invalid)).toBe(false);
    }
    expect(isPlanExecutionOptions({
      model: 'm'.repeat(512), agent: 'a'.repeat(256), sessionMode: 'new', variant: 'v'.repeat(256)
    })).toBe(true);
  });

  it('validates recorded run outcomes as literals without coercing attacker objects', () => {
    for (const outcome of ['running', 'done', 'failed', 'stopped', 'unknown']) {
      expect(isPlanRunRecord({ ...run, outcome })).toBe(true);
    }
    expect(isPlanRunRecord({ requestId: run.requestId, startedAt: 0, outcome: 'running' })).toBe(true);
    for (const outcome of [
      'success', '', undefined, 0, ['done'], { toString: () => 'done' },
      { toString: () => { throw new Error('The guard must not coerce outcomes.'); } }
    ]) {
      expect(isPlanRunRecord({ ...run, outcome })).toBe(false);
    }
    for (const field of ['requestId', 'sessionId']) {
      for (const value of [...invalidText, 'x'.repeat(257)]) {
        expect(isPlanRunRecord({ ...run, [field]: value })).toBe(false);
      }
    }
    for (const field of ['startedAt', 'completedAt']) {
      for (const value of invalidTimes) {
        expect(isPlanRunRecord({ ...run, [field]: value })).toBe(false);
      }
    }
  });

  it('bounds summary identities, paths, titles, timestamps and nested run records', () => {
    expect(isPlanSummary(plan)).toBe(true);
    expect(isPlanSummary({ ...plan, lastRun: run })).toBe(true);
    expect(isPlanSummary({
      ...plan, id: 'i'.repeat(256), title: 't'.repeat(PLAN_TITLE_MAX_CHARS),
      path: 'p'.repeat(16_384), sourceSessionId: 's'.repeat(256), sourceMessageId: 'm'.repeat(256)
    })).toBe(true);
    const limits = { id: 256, title: PLAN_TITLE_MAX_CHARS, path: 16_384, sourceSessionId: 256, sourceMessageId: 256 };
    for (const [field, limit] of Object.entries(limits)) {
      for (const value of [...invalidText, 'x'.repeat(limit + 1)]) {
        expect(isPlanSummary({ ...plan, [field]: value })).toBe(false);
      }
    }
    for (const field of ['createdAt', 'updatedAt']) {
      for (const value of invalidTimes) {
        expect(isPlanSummary({ ...plan, [field]: value })).toBe(false);
      }
    }
    expect(isPlanSummary({ ...plan, lastRun: { ...run, outcome: ['done'] } })).toBe(false);
    for (const value of invalidRecords) expect(isPlanSummary(value)).toBe(false);
  });

  it('bounds list plans and diagnostics and accepts read-only or empty workspaces', () => {
    expect(isPlanListSnapshot(snapshot)).toBe(true);
    expect(isPlanListSnapshot({
      ...snapshot, workspaceAvailable: false, canCreate: false, plans: []
    })).toBe(true);
    expect(isPlanListSnapshot({
      ...snapshot, truncated: true, plans: Array.from({ length: PLAN_LIST_LIMIT }, () => plan),
      errors: Array.from({ length: 20 }, () => 'e'.repeat(1_000))
    })).toBe(true);
    for (const invalid of [
      ...invalidRecords,
      { ...snapshot, workspaceAvailable: 1 },
      { ...snapshot, canCreate: 'yes' },
      { ...snapshot, truncated: undefined },
      { ...snapshot, plans: {} },
      { ...snapshot, plans: [{}] },
      { ...snapshot, plans: Array.from({ length: PLAN_LIST_LIMIT + 1 }, () => plan) },
      { ...snapshot, errors: [1] },
      { ...snapshot, errors: ['e'.repeat(1_001)] },
      { ...snapshot, errors: Array.from({ length: 21 }, () => 'error') }
    ]) {
      expect(isPlanListSnapshot(invalid)).toBe(false);
    }
  });

  it('bounds source preview identities, title, complete text and expiry', () => {
    expect(isPlanSourcePreview(source)).toBe(true);
    expect(isPlanSourcePreview({
      ...source, text: 't'.repeat(PLAN_TEXT_MAX_CHARS), title: 't'.repeat(PLAN_TITLE_MAX_CHARS)
    })).toBe(true);
    const limits = {
      sourceId: 256, sessionId: 256, messageId: 256,
      title: PLAN_TITLE_MAX_CHARS, text: PLAN_TEXT_MAX_CHARS
    };
    for (const [field, limit] of Object.entries(limits)) {
      for (const value of [...invalidText, 'x'.repeat(limit + 1)]) {
        expect(isPlanSourcePreview({ ...source, [field]: value })).toBe(false);
      }
    }
    for (const value of invalidTimes) expect(isPlanSourcePreview({ ...source, expiresAt: value })).toBe(false);
    for (const value of invalidRecords) expect(isPlanSourcePreview(value)).toBe(false);
  });

  it('requires a valid reviewed plan, revision, unsaved flag, options and expiry', () => {
    expect(isPlanPreparation(preparation)).toBe(true);
    expect(isPlanPreparation({ ...preparation, dirty: true })).toBe(true);
    for (const invalid of [
      ...invalidRecords,
      { ...preparation, id: '' },
      { ...preparation, id: 'i'.repeat(257) },
      { ...preparation, plan: {} },
      { ...preparation, plan: { ...plan, sourceMessageId: '' } },
      { ...preparation, text: ' ' },
      { ...preparation, text: 't'.repeat(PLAN_TEXT_MAX_CHARS + 1) },
      { ...preparation, revision: '' },
      { ...preparation, revision: 'r'.repeat(257) },
      { ...preparation, dirty: 'false' },
      { ...preparation, options: { ...options, path: '/changed.md' } },
      ...invalidTimes.map((expiresAt) => ({ ...preparation, expiresAt }))
    ]) {
      expect(isPlanPreparation(invalid)).toBe(false);
    }
  });

  it('validates the optional run execution context without inventing approval or acceptance status', () => {
    expect(isPlanExecutionContext(context)).toBe(true);
    const limits = { id: 256, title: PLAN_TITLE_MAX_CHARS, path: 16_384, revision: 256 };
    for (const [field, limit] of Object.entries(limits)) {
      for (const value of [...invalidText, 'x'.repeat(limit + 1)]) {
        expect(isPlanExecutionContext({ ...context, [field]: value })).toBe(false);
      }
    }
    for (const value of invalidRecords) expect(isPlanExecutionContext(value)).toBe(false);
    for (const value of [...invalidRecords, {}, { ...options, agent: '' }, { ...options, path: '/unapproved' }]) {
      expect(isPlanExecutionContext({ ...context, options: value })).toBe(false);
    }
    expect(Object.keys(context).sort()).toEqual(['id', 'options', 'path', 'revision', 'title']);
  });
});
