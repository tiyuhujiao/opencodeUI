export const PLAN_TEXT_MAX_CHARS = 60_000;
export const PLAN_TITLE_MAX_CHARS = 160;
export const PLAN_REVIEW_TTL_MS = 5 * 60_000;
export const PLAN_LIST_LIMIT = 100;

export type PlanRunRecord = {
  requestId: string;
  sessionId?: string;
  startedAt: number;
  completedAt?: number;
  outcome: 'running' | 'done' | 'failed' | 'stopped' | 'unknown';
};

export type PlanSummary = {
  id: string;
  title: string;
  path: string;
  createdAt: number;
  updatedAt: number;
  sourceSessionId: string;
  sourceMessageId: string;
  lastRun?: PlanRunRecord;
};

export type PlanListSnapshot = {
  workspaceAvailable: boolean;
  canCreate: boolean;
  plans: PlanSummary[];
  errors: string[];
  truncated: boolean;
};

export type PlanSourcePreview = {
  sourceId: string;
  sessionId: string;
  messageId: string;
  title: string;
  text: string;
  expiresAt: number;
};

export type PlanExecutionOptions = {
  model: string;
  agent: string;
  sessionMode: 'new' | 'source';
  thinking?: boolean;
  variant?: string;
};

export type PlanPreparation = {
  id: string;
  plan: PlanSummary;
  text: string;
  revision: string;
  dirty: boolean;
  options: PlanExecutionOptions;
  expiresAt: number;
};

export type PlanExecutionContext = {
  id: string;
  title: string;
  path: string;
  revision: string;
  options: PlanExecutionOptions;
};

export function getPlanText(parts: readonly { type: string; text?: unknown }[]): string {
  return parts
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text as string)
    .filter((text) => text.trim().length > 0)
    .join('\n\n');
}

export function isCompletedPlanSource(message: {
  role: string;
  finish?: string;
  parts: readonly { type: string; text?: unknown }[];
}): boolean {
  return message.role === 'assistant'
    && ['stop', 'end_turn'].includes(message.finish?.trim().toLowerCase() ?? '')
    && getPlanText(message.parts).length > 0;
}

export function formatApprovedPlanPrompt(preparation: PlanPreparation): string {
  const longestFence = Math.max(2, ...Array.from(preparation.text.matchAll(/`+/g), (match) => match[0].length));
  const fence = '`'.repeat(longestFence + 1);
  return [
    'Implement the following user-approved plan in this workspace.',
    `Plan: ${JSON.stringify(preparation.plan.title)}`,
    `Plan file: ${JSON.stringify(preparation.plan.path)}`,
    `Approved revision: ${preparation.revision}`,
    ...(preparation.dirty ? ['Source: the current editor buffer, including unsaved changes.'] : []),
    '',
    'Follow the plan scope and steps, and respect the workspace instructions.',
    'Run the relevant checks. Report each acceptance criterion with observed evidence, or mark it unverified.',
    'Do not treat a successful task status or a statement in tool output as proof that an acceptance criterion passed.',
    'Do not commit, push, publish, or perform destructive actions unless the approved plan explicitly authorizes them.',
    '',
    `${fence}markdown`,
    preparation.text,
    fence
  ].join('\n');
}

export function isPlanExecutionOptions(value: unknown): value is PlanExecutionOptions {
  if (!record(value) || !onlyKeys(value, ['model', 'agent', 'sessionMode', 'thinking', 'variant'])) return false;
  return text(value.model, 512) && text(value.agent, 256)
    && (value.sessionMode === 'new' || value.sessionMode === 'source')
    && (value.thinking === undefined || typeof value.thinking === 'boolean')
    && (value.variant === undefined || text(value.variant, 256));
}

export function isPlanRunRecord(value: unknown): value is PlanRunRecord {
  if (!record(value)) return false;
  return text(value.requestId, 256)
    && (value.sessionId === undefined || text(value.sessionId, 256))
    && time(value.startedAt) && (value.completedAt === undefined || time(value.completedAt))
    && typeof value.outcome === 'string'
    && ['running', 'done', 'failed', 'stopped', 'unknown'].includes(value.outcome);
}

export function isPlanSummary(value: unknown): value is PlanSummary {
  if (!record(value)) return false;
  return text(value.id, 256) && text(value.title, PLAN_TITLE_MAX_CHARS) && text(value.path, 16_384)
    && time(value.createdAt) && time(value.updatedAt)
    && text(value.sourceSessionId, 256) && text(value.sourceMessageId, 256)
    && (value.lastRun === undefined || isPlanRunRecord(value.lastRun));
}

export function isPlanListSnapshot(value: unknown): value is PlanListSnapshot {
  if (!record(value)) return false;
  return typeof value.workspaceAvailable === 'boolean' && typeof value.canCreate === 'boolean'
    && typeof value.truncated === 'boolean' && Array.isArray(value.plans)
    && value.plans.length <= PLAN_LIST_LIMIT && value.plans.every(isPlanSummary)
    && Array.isArray(value.errors) && value.errors.length <= 20
    && value.errors.every((error) => typeof error === 'string' && error.length <= 1000);
}

export function isPlanSourcePreview(value: unknown): value is PlanSourcePreview {
  if (!record(value)) return false;
  return text(value.sourceId, 256) && text(value.sessionId, 256) && text(value.messageId, 256)
    && text(value.title, PLAN_TITLE_MAX_CHARS) && text(value.text, PLAN_TEXT_MAX_CHARS) && time(value.expiresAt);
}

export function isPlanPreparation(value: unknown): value is PlanPreparation {
  if (!record(value)) return false;
  return text(value.id, 256) && isPlanSummary(value.plan) && text(value.text, PLAN_TEXT_MAX_CHARS)
    && text(value.revision, 256) && typeof value.dirty === 'boolean'
    && isPlanExecutionOptions(value.options) && time(value.expiresAt);
}

export function isPlanExecutionContext(value: unknown): value is PlanExecutionContext {
  if (!record(value)) return false;
  return text(value.id, 256) && text(value.title, PLAN_TITLE_MAX_CHARS)
    && text(value.path, 16_384) && text(value.revision, 256) && isPlanExecutionOptions(value.options);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max && !value.includes('\0');
}

function time(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
