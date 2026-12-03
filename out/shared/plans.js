"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PLAN_LIST_LIMIT = exports.PLAN_REVIEW_TTL_MS = exports.PLAN_TITLE_MAX_CHARS = exports.PLAN_TEXT_MAX_CHARS = void 0;
exports.getPlanText = getPlanText;
exports.isCompletedPlanSource = isCompletedPlanSource;
exports.formatApprovedPlanPrompt = formatApprovedPlanPrompt;
exports.isPlanExecutionOptions = isPlanExecutionOptions;
exports.isPlanRunRecord = isPlanRunRecord;
exports.isPlanSummary = isPlanSummary;
exports.isPlanListSnapshot = isPlanListSnapshot;
exports.isPlanSourcePreview = isPlanSourcePreview;
exports.isPlanPreparation = isPlanPreparation;
exports.isPlanExecutionContext = isPlanExecutionContext;
exports.PLAN_TEXT_MAX_CHARS = 60000;
exports.PLAN_TITLE_MAX_CHARS = 160;
exports.PLAN_REVIEW_TTL_MS = 5 * 60000;
exports.PLAN_LIST_LIMIT = 100;
function getPlanText(parts) {
    return parts
        .filter((part) => part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text)
        .filter((text) => text.trim().length > 0)
        .join('\n\n');
}
function isCompletedPlanSource(message) {
    return message.role === 'assistant'
        && ['stop', 'end_turn'].includes(message.finish?.trim().toLowerCase() ?? '')
        && getPlanText(message.parts).length > 0;
}
function formatApprovedPlanPrompt(preparation) {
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
function isPlanExecutionOptions(value) {
    if (!record(value) || !onlyKeys(value, ['model', 'agent', 'sessionMode', 'thinking', 'variant']))
        return false;
    return text(value.model, 512) && text(value.agent, 256)
        && (value.sessionMode === 'new' || value.sessionMode === 'source')
        && (value.thinking === undefined || typeof value.thinking === 'boolean')
        && (value.variant === undefined || text(value.variant, 256));
}
function isPlanRunRecord(value) {
    if (!record(value))
        return false;
    return text(value.requestId, 256)
        && (value.sessionId === undefined || text(value.sessionId, 256))
        && time(value.startedAt) && (value.completedAt === undefined || time(value.completedAt))
        && typeof value.outcome === 'string'
        && ['running', 'done', 'failed', 'stopped', 'unknown'].includes(value.outcome);
}
function isPlanSummary(value) {
    if (!record(value))
        return false;
    return text(value.id, 256) && text(value.title, exports.PLAN_TITLE_MAX_CHARS) && text(value.path, 16384)
        && time(value.createdAt) && time(value.updatedAt)
        && text(value.sourceSessionId, 256) && text(value.sourceMessageId, 256)
        && (value.lastRun === undefined || isPlanRunRecord(value.lastRun));
}
function isPlanListSnapshot(value) {
    if (!record(value))
        return false;
    return typeof value.workspaceAvailable === 'boolean' && typeof value.canCreate === 'boolean'
        && typeof value.truncated === 'boolean' && Array.isArray(value.plans)
        && value.plans.length <= exports.PLAN_LIST_LIMIT && value.plans.every(isPlanSummary)
        && Array.isArray(value.errors) && value.errors.length <= 20
        && value.errors.every((error) => typeof error === 'string' && error.length <= 1000);
}
function isPlanSourcePreview(value) {
    if (!record(value))
        return false;
    return text(value.sourceId, 256) && text(value.sessionId, 256) && text(value.messageId, 256)
        && text(value.title, exports.PLAN_TITLE_MAX_CHARS) && text(value.text, exports.PLAN_TEXT_MAX_CHARS) && time(value.expiresAt);
}
function isPlanPreparation(value) {
    if (!record(value))
        return false;
    return text(value.id, 256) && isPlanSummary(value.plan) && text(value.text, exports.PLAN_TEXT_MAX_CHARS)
        && text(value.revision, 256) && typeof value.dirty === 'boolean'
        && isPlanExecutionOptions(value.options) && time(value.expiresAt);
}
function isPlanExecutionContext(value) {
    if (!record(value))
        return false;
    return text(value.id, 256) && text(value.title, exports.PLAN_TITLE_MAX_CHARS)
        && text(value.path, 16384) && text(value.revision, 256) && isPlanExecutionOptions(value.options);
}
function record(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function onlyKeys(value, allowed) {
    return Object.keys(value).every((key) => allowed.includes(key));
}
function text(value, max) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= max && !value.includes('\0');
}
function time(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
//# sourceMappingURL=plans.js.map