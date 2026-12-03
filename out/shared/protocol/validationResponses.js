"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isExtensionResponseMessage = isExtensionResponseMessage;
const editorContext_1 = require("../editorContext");
const plans_1 = require("../plans");
const providerValidation_1 = require("./providerValidation");
const validationUtils_1 = require("./validationUtils");
const validationShared_1 = require("./validationShared");
const validationShared_2 = require("./validationShared");
const EXTENSION_RESPONSE_TYPE_SET = new Set([
    'webview.ready.ack',
    'composer.draft',
    'sessions.list.response',
    'sessions.search.response',
    'session.export.response',
    'session.export.markdown.response',
    'subtask.transcript.response',
    'session.timeline.response',
    'session.undo.response',
    'session.revert.response',
    'session.redo.response',
    'session.fork.response',
    'session.delete.response',
    'file.open.response',
    'inlineDiff.open.response',
    'inlineDiff.resolve.response',
    'inlineDiff.dismiss.response',
    'inlineDiff.state',
    'tempfile.write.response',
    'providers.list.response',
    'models.list.response',
    'provider.settings.get.response',
    'provider.settings.models.response',
    'provider.settings.upstreamModels.response',
    'provider.settings.save.response',
    'provider.settings.delete.response',
    'provider.settings.openConfig.response',
    'provider.auth.api.response',
    'provider.auth.oauth.authorize.response',
    'provider.auth.oauth.callback.response',
    'provider.auth.oauth.cancel.response',
    'provider.auth.disconnect.response',
    'provider.auth.openExternal.response',
    'agents.list.response',
    'composer.resources.list.response',
    'resources.config.list.response',
    'resources.config.open.response',
    'resources.config.create.response',
    'resources.config.validate.response',
    'plans.list.response',
    'plans.source.response',
    'plans.create.response',
    'plans.open.response',
    'plans.prepare.response',
    'plans.execute.response',
    'mcp.setEnabled.response',
    'workspace.resources.search.response',
    'workspace.resources.resolve.response',
    'run.start.response',
    'run.queue.add.response',
    'run.queue.update.response',
    'run.queue.remove.response',
    'run.queue.state',
    'run.stop.response',
    'permission.reply.response',
    'question.reply.response',
    'question.reject.response',
    'run.event',
    'run.snapshot',
    'selfcheck.response',
    'webview.error'
]);
function isExtensionResponseMessage(message) {
    if (!(0, validationUtils_1.isObject)(message)) {
        return false;
    }
    if (typeof message.type !== 'string' || !EXTENSION_RESPONSE_TYPE_SET.has(message.type)) {
        return false;
    }
    if (typeof message.requestId !== 'string' || message.requestId.length === 0) {
        return false;
    }
    if (typeof message.ok !== 'boolean') {
        return false;
    }
    if (message.type === 'composer.draft') {
        return message.ok === true && (0, editorContext_1.isEditorTaskDraft)(message.payload);
    }
    if (message.type === 'resources.config.list.response') {
        const payload = message.payload;
        if (message.ok !== true || !(0, validationUtils_1.isObject)(payload) || !(0, validationShared_1.isResourceConfigurationKind)(payload.kind)
            || !(0, validationUtils_1.isObject)(payload.snapshot)) {
            return false;
        }
        const snapshot = payload.snapshot;
        return Array.isArray(snapshot.sources) && snapshot.sources.length <= 2000
            && snapshot.sources.every(validationShared_1.isResourceConfigurationSource)
            && typeof snapshot.workspaceAvailable === 'boolean'
            && typeof snapshot.canCreate === 'boolean'
            && typeof snapshot.truncated === 'boolean'
            && Array.isArray(snapshot.errors) && snapshot.errors.length <= 20
            && snapshot.errors.every((error) => (0, validationUtils_1.isBoundedString)(error, 4096));
    }
    if (message.type === 'resources.config.create.response') {
        return message.ok === true && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationShared_1.isResourceConfigurationSource)(message.payload.source);
    }
    if (message.type === 'resources.config.open.response') {
        return message.ok === true && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationShared_1.isResourceSourceId)(message.payload.sourceId)
            && (0, validationUtils_1.isBoundedString)(message.payload.path, 16384)
            && message.payload.path.trim().length > 0;
    }
    if (message.type === 'resources.config.validate.response') {
        return message.ok === true && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationShared_1.isResourceSourceId)(message.payload.sourceId)
            && (0, validationUtils_1.isBoundedString)(message.payload.path, 16384)
            && typeof message.payload.dirty === 'boolean'
            && Array.isArray(message.payload.diagnostics) && message.payload.diagnostics.length <= 20
            && message.payload.diagnostics.every((diagnostic) => (0, validationUtils_1.isObject)(diagnostic)
                && (0, validationShared_1.isResourcePosition)(diagnostic.line) && (0, validationShared_1.isResourcePosition)(diagnostic.column)
                && (0, validationUtils_1.isBoundedString)(diagnostic.message, 4096));
    }
    if (message.type === 'plans.list.response') {
        return message.ok === true && (0, validationUtils_1.isObject)(message.payload) && (0, plans_1.isPlanListSnapshot)(message.payload.snapshot);
    }
    if (message.type === 'plans.source.response') {
        return message.ok === true && (0, plans_1.isPlanSourcePreview)(message.payload);
    }
    if (message.type === 'plans.create.response') {
        return message.ok === true && (0, validationUtils_1.isObject)(message.payload) && (0, plans_1.isPlanSummary)(message.payload.plan);
    }
    if (message.type === 'plans.open.response') {
        return message.ok === true && (0, validationUtils_1.isObject)(message.payload) && (0, validationShared_1.isPlanIdentifier)(message.payload.id)
            && (0, validationUtils_1.isBoundedString)(message.payload.path, 16384)
            && message.payload.path.trim().length > 0 && !message.payload.path.includes('\0');
    }
    if (message.type === 'plans.prepare.response') {
        return message.ok === true && (0, plans_1.isPlanPreparation)(message.payload);
    }
    if (message.type === 'plans.execute.response') {
        return message.ok === true && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationShared_1.isPlanIdentifier)(message.payload.planId) && (0, validationShared_1.isPlanActiveSnapshot)(message.payload.snapshot)
            && message.payload.snapshot.requestId === message.requestId
            && message.payload.snapshot.planExecution?.id === message.payload.planId;
    }
    if (message.type === 'run.event' && message.ok === true
        && (0, validationUtils_1.isObject)(message.payload) && (0, validationUtils_1.isObject)(message.payload.event)
        && message.payload.event.type === 'message.usage') {
        const usage = message.payload.event.usage;
        return (0, validationUtils_1.isNonNegativeInteger)(message.payload.revision)
            && (0, validationUtils_1.isObject)(usage)
            && (0, validationUtils_1.isBoundedString)(usage.messageId, 4096) && usage.messageId.trim().length > 0
            && (usage.model === undefined || (0, validationUtils_1.isBoundedString)(usage.model, 4096))
            && ['inputTokens', 'outputTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens', 'cost']
                .every((key) => usage[key] === undefined
                || (typeof usage[key] === 'number' && Number.isFinite(usage[key]) && usage[key] >= 0));
    }
    if (message.type === 'webview.ready.ack' || message.type === 'run.snapshot') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationShared_1.isRunQueueState)(message.payload.queue)
            && [message.payload.activeRun, message.payload.terminalRun].every((run) => !(0, validationUtils_1.isObject)(run) || run.planExecution === undefined || (0, plans_1.isPlanExecutionContext)(run.planExecution));
    }
    if (message.type === 'sessions.search.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationUtils_1.isBoundedString)(message.payload.query, 256)
            && Array.isArray(message.payload.hits)
            && message.payload.hits.length <= 5000
            && message.payload.hits.every((hit) => (0, validationUtils_1.isObject)(hit)
                && (0, validationUtils_1.isNonEmptyString)(hit.sessionId)
                && (0, validationUtils_1.isBoundedString)(hit.title, 4096)
                && (0, validationUtils_1.isBoundedString)(hit.updated, 256)
                && (0, validationUtils_1.isNonNegativeInteger)(hit.messageIndex)
                && (hit.messageId === undefined || (0, validationUtils_1.isNonEmptyString)(hit.messageId))
                && (hit.role === 'user' || hit.role === 'assistant')
                && (0, validationUtils_1.isNonNegativeInteger)(hit.occurrence)
                && (0, validationUtils_1.isBoundedString)(hit.snippet, 4096)
                && (hit.snippetMatch === undefined || ((0, validationUtils_1.isObject)(hit.snippetMatch)
                    && (0, validationUtils_1.isNonNegativeInteger)(hit.snippetMatch.start)
                    && (0, validationUtils_1.isNonNegativeInteger)(hit.snippetMatch.end)
                    && hit.snippetMatch.end > hit.snippetMatch.start
                    && hit.snippetMatch.end <= hit.snippet.length)));
    }
    if (message.type === 'run.queue.state') {
        return message.ok === true && (0, validationShared_1.isRunQueueState)(message.payload);
    }
    if (message.type === 'run.queue.add.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationShared_1.isRunQueueState)(message.payload.state);
    }
    if (message.type === 'run.queue.update.response' || message.type === 'run.queue.remove.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationShared_1.isRunQueueState)(message.payload.state);
    }
    if (message.type === 'subtask.transcript.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationUtils_1.isNonEmptyString)(message.payload.sessionId)
            && Array.isArray(message.payload.messages);
    }
    if (message.type === 'session.revert.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && typeof message.payload.changed === 'boolean'
            && (0, validationUtils_1.isNonEmptyString)(message.payload.sessionId)
            && (typeof message.payload.revertMessageId === 'undefined' || (0, validationUtils_1.isNonEmptyString)(message.payload.revertMessageId))
            && (typeof message.payload.composerText === 'undefined' || (0, validationUtils_1.isBoundedString)(message.payload.composerText));
    }
    if (message.type === 'session.fork.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationUtils_1.isNonEmptyString)(message.payload.sourceSessionId)
            && (0, validationUtils_1.isNonEmptyString)(message.payload.sessionId);
    }
    if (message.type === 'inlineDiff.open.response' || message.type === 'inlineDiff.dismiss.response') {
        return message.ok === true && (0, validationUtils_1.isObject)(message.payload) && (0, validationUtils_1.isNonEmptyString)(message.payload.fileId);
    }
    if (message.type === 'inlineDiff.resolve.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationUtils_1.isNonEmptyString)(message.payload.fileId)
            && (message.payload.decision === 'accept' || message.payload.decision === 'reject');
    }
    if (message.type === 'inlineDiff.state') {
        if (message.ok !== true
            || !(0, validationUtils_1.isObject)(message.payload)
            || !(0, validationUtils_1.isNonNegativeInteger)(message.payload.revision)
            || typeof message.payload.activeRun !== 'boolean'
            || !Array.isArray(message.payload.files)) {
            return false;
        }
        return message.payload.files.every(validationShared_2.isInlineDiffFileSummary);
    }
    if (message.type === 'provider.settings.get.response'
        || message.type === 'provider.settings.save.response'
        || message.type === 'provider.settings.delete.response') {
        return message.ok === true && (0, providerValidation_1.isProviderSettingsSnapshot)(message.payload);
    }
    if (message.type === 'provider.settings.models.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationUtils_1.isNonEmptyString)(message.payload.providerId)
            && Array.isArray(message.payload.models)
            && message.payload.models.length <= 1000
            && message.payload.models.every(providerValidation_1.isProviderSettingsCatalogModel);
    }
    if (message.type === 'provider.settings.upstreamModels.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationUtils_1.isNonEmptyString)(message.payload.providerId)
            && (0, validationUtils_1.isBoundedString)(message.payload.endpoint, 16384)
            && Array.isArray(message.payload.models)
            && message.payload.models.length <= 5000
            && message.payload.models.every(validationShared_1.isProviderUpstreamModel);
    }
    if (message.type === 'provider.settings.openConfig.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, providerValidation_1.isProviderSettingsScope)(message.payload.scope)
            && (0, validationUtils_1.isBoundedString)(message.payload.path, 16384);
    }
    if (message.type === 'provider.auth.api.response'
        || message.type === 'provider.auth.oauth.callback.response'
        || message.type === 'provider.auth.oauth.cancel.response'
        || message.type === 'provider.auth.disconnect.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationUtils_1.isNonEmptyString)(message.payload.providerId);
    }
    if (message.type === 'provider.auth.oauth.authorize.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationUtils_1.isNonEmptyString)(message.payload.providerId)
            && (0, validationUtils_1.isNonNegativeInteger)(message.payload.method)
            && (0, validationUtils_1.isObject)(message.payload.authorization)
            && (0, validationUtils_1.isBoundedString)(message.payload.authorization.url, 16384)
            && (message.payload.authorization.method === 'auto' || message.payload.authorization.method === 'code')
            && (0, validationUtils_1.isBoundedString)(message.payload.authorization.instructions, 16384)
            && (message.payload.authorization.attemptID === undefined || (0, validationUtils_1.isNonEmptyString)(message.payload.authorization.attemptID))
            && (message.payload.authorization.time === undefined || ((0, validationUtils_1.isObject)(message.payload.authorization.time)
                && typeof message.payload.authorization.time.created === 'number' && Number.isFinite(message.payload.authorization.time.created)
                && typeof message.payload.authorization.time.expires === 'number' && Number.isFinite(message.payload.authorization.time.expires)));
    }
    if (message.type === 'provider.auth.openExternal.response') {
        return message.ok === true
            && (0, validationUtils_1.isObject)(message.payload)
            && (0, validationUtils_1.isBoundedString)(message.payload.url, 16384);
    }
    return true;
}
//# sourceMappingURL=validationResponses.js.map