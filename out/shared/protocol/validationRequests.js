"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isWhitelistedWebviewRequestType = isWhitelistedWebviewRequestType;
exports.getRequestIdFromUnknown = getRequestIdFromUnknown;
exports.isWebviewRequestMessage = isWebviewRequestMessage;
const opencodeV2Form_1 = require("../opencodeV2Form");
const plans_1 = require("../plans");
const providerValidation_1 = require("./providerValidation");
const requests_1 = require("./requests");
const validationUtils_1 = require("./validationUtils");
const validationShared_1 = require("./validationShared");
const WEBVIEW_REQUEST_WHITELIST_SET = new Set(requests_1.WEBVIEW_REQUEST_WHITELIST);
function isWhitelistedWebviewRequestType(type) {
    return typeof type === 'string' && WEBVIEW_REQUEST_WHITELIST_SET.has(type);
}
function getRequestIdFromUnknown(message) {
    if (!(0, validationUtils_1.isObject)(message)) {
        return undefined;
    }
    return typeof message.requestId === 'string' ? message.requestId : undefined;
}
function isWebviewRequestMessage(message) {
    if (!(0, validationUtils_1.isObject)(message)) {
        return false;
    }
    if (!isWhitelistedWebviewRequestType(message.type)) {
        return false;
    }
    if (typeof message.requestId !== 'string' || message.requestId.length === 0) {
        return false;
    }
    if (message.type === 'plans.list') {
        return message.payload === undefined;
    }
    if (message.type === 'plans.source') {
        return (0, validationShared_1.isPlanPayload)(message.payload, ['sessionId', 'messageId'])
            && (0, validationShared_1.isPlanIdentifier)(message.payload.sessionId) && (0, validationShared_1.isPlanIdentifier)(message.payload.messageId);
    }
    if (message.type === 'plans.create') {
        return (0, validationShared_1.isPlanPayload)(message.payload, ['sourceId', 'title'])
            && (0, validationShared_1.isPlanIdentifier)(message.payload.sourceId)
            && (0, validationUtils_1.isBoundedString)(message.payload.title, plans_1.PLAN_TITLE_MAX_CHARS)
            && message.payload.title.trim().length > 0 && !message.payload.title.includes('\0');
    }
    if (message.type === 'plans.open') {
        return (0, validationShared_1.isPlanPayload)(message.payload, ['id']) && (0, validationShared_1.isPlanIdentifier)(message.payload.id);
    }
    if (message.type === 'plans.prepare') {
        return (0, validationShared_1.isPlanPayload)(message.payload, ['id', 'options']) && (0, validationShared_1.isPlanIdentifier)(message.payload.id)
            && (0, plans_1.isPlanExecutionOptions)(message.payload.options);
    }
    if (message.type === 'plans.execute') {
        return (0, validationShared_1.isPlanPayload)(message.payload, ['preparationId']) && (0, validationShared_1.isPlanIdentifier)(message.payload.preparationId);
    }
    if (message.type === 'session.export' || message.type === 'subtask.transcript') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (typeof message.payload.sessionId !== 'string' || message.payload.sessionId.trim().length === 0) {
            return false;
        }
    }
    if (message.type === 'sessions.search') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !(0, validationUtils_1.isBoundedString)(message.payload.query, 256)) {
            return false;
        }
    }
    if (message.type === 'session.export.markdown') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (!(0, validationUtils_1.isNonEmptyString)(message.payload.sessionId) || !(0, validationUtils_1.isBoundedString)(message.payload.filename, 4096)) {
            return false;
        }
        if (typeof message.payload.includeThinking !== 'boolean'
            || typeof message.payload.includeToolDetails !== 'boolean'
            || typeof message.payload.includeAssistantMetadata !== 'boolean'
            || typeof message.payload.openWithoutSaving !== 'boolean') {
            return false;
        }
        if (!message.payload.openWithoutSaving && message.payload.filename.trim().length === 0) {
            return false;
        }
    }
    if (message.type === 'session.timeline' || message.type === 'session.undo' || message.type === 'session.redo') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (typeof message.payload.sessionId !== 'string' || message.payload.sessionId.trim().length === 0) {
            return false;
        }
    }
    if (message.type === 'session.revert' || message.type === 'session.fork') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (!(0, validationUtils_1.isNonEmptyString)(message.payload.sessionId) || !(0, validationUtils_1.isNonEmptyString)(message.payload.messageId)) {
            return false;
        }
    }
    if (message.type === 'session.delete') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (typeof message.payload.sessionId !== 'string' || message.payload.sessionId.trim().length === 0) {
            return false;
        }
    }
    if (message.type === 'permission.reply') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (typeof message.payload.permissionId !== 'string' || message.payload.permissionId.trim().length === 0) {
            return false;
        }
        if (!['once', 'always', 'reject'].includes(String(message.payload.reply))) {
            return false;
        }
        if (typeof message.payload.message !== 'undefined' && typeof message.payload.message !== 'string') {
            return false;
        }
    }
    if (message.type === 'question.reply') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (typeof message.payload.questionId !== 'string' || message.payload.questionId.trim().length === 0) {
            return false;
        }
        const typed = message.payload.answer !== undefined;
        if (typed
            ? message.payload.answers !== undefined || !(0, opencodeV2Form_1.isV2FormAnswer)(message.payload.answer)
            : !Array.isArray(message.payload.answers) || !message.payload.answers.every((answer) => Array.isArray(answer) && answer.every((item) => typeof item === 'string'))) {
            return false;
        }
    }
    if (message.type === 'question.reject') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (typeof message.payload.questionId !== 'string' || message.payload.questionId.trim().length === 0) {
            return false;
        }
    }
    if (message.type === 'file.open') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (typeof message.payload.path !== 'string' || message.payload.path.trim().length === 0) {
            return false;
        }
        for (const key of ['line', 'column']) {
            const value = message.payload[key];
            if (typeof value !== 'undefined' && (typeof value !== 'number' || !Number.isInteger(value) || value < 1)) {
                return false;
            }
        }
    }
    if (message.type === 'mcp.setEnabled') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !(0, validationUtils_1.isNonEmptyString)(message.payload.name) || typeof message.payload.enabled !== 'boolean') {
            return false;
        }
    }
    if (message.type === 'resources.config.list') {
        return (0, validationUtils_1.isObject)(message.payload) && !Array.isArray(message.payload)
            && (0, validationShared_1.isResourceConfigurationKind)(message.payload.kind);
    }
    if (message.type === 'resources.config.open' || message.type === 'resources.config.validate') {
        if (!(0, validationUtils_1.isObject)(message.payload) || Array.isArray(message.payload)
            || !(0, validationShared_1.isResourceConfigurationKind)(message.payload.kind)
            || !(0, validationShared_1.isResourceSourceId)(message.payload.sourceId)) {
            return false;
        }
        if (message.type === 'resources.config.open') {
            return (message.payload.line === undefined || (0, validationShared_1.isResourcePosition)(message.payload.line))
                && (message.payload.column === undefined
                    || (message.payload.line !== undefined && (0, validationShared_1.isResourcePosition)(message.payload.column)));
        }
        return true;
    }
    if (message.type === 'resources.config.create') {
        if (!(0, validationUtils_1.isObject)(message.payload) || Array.isArray(message.payload)
            || !(0, validationShared_1.isResourceDefinitionKind)(message.payload.kind)
            || !(0, providerValidation_1.isProviderSettingsScope)(message.payload.scope)) {
            return false;
        }
        const { kind, name, mode } = message.payload;
        return (kind === 'config' ? name === undefined : (0, validationUtils_1.isBoundedString)(name, 64) && name.trim().length > 0)
            && (mode === undefined || (kind === 'agent'
                && (mode === 'primary' || mode === 'subagent' || mode === 'all')));
    }
    if (message.type === 'workspace.resources.search') {
        if (!(0, validationUtils_1.isObject)(message.payload) || typeof message.payload.query !== 'string' || message.payload.query.length > 256) {
            return false;
        }
    }
    if (message.type === 'workspace.resources.resolve') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !Array.isArray(message.payload.values) || message.payload.values.length > 32) {
            return false;
        }
        if (!message.payload.values.every((value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 4096)) {
            return false;
        }
    }
    if (message.type === 'inlineDiff.open' || message.type === 'inlineDiff.dismiss') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !(0, validationUtils_1.isNonEmptyString)(message.payload.fileId)) {
            return false;
        }
    }
    if (message.type === 'inlineDiff.resolve') {
        if (!(0, validationUtils_1.isObject)(message.payload)
            || !(0, validationUtils_1.isNonEmptyString)(message.payload.fileId)
            || !(0, validationUtils_1.isNonNegativeInteger)(message.payload.revision)
            || (message.payload.decision !== 'accept' && message.payload.decision !== 'reject')) {
            return false;
        }
    }
    if (message.type === 'tempfile.write') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (typeof message.payload.fileName !== 'string' || message.payload.fileName.trim().length === 0) {
            return false;
        }
        if (typeof message.payload.bytesBase64 !== 'string' || message.payload.bytesBase64.trim().length === 0) {
            return false;
        }
        if (typeof message.payload.mimeType !== 'undefined' && typeof message.payload.mimeType !== 'string') {
            return false;
        }
    }
    if (message.type === 'providers.list' || message.type === 'models.list') {
        if (typeof message.payload !== 'undefined') {
            if (!(0, validationUtils_1.isObject)(message.payload)) {
                return false;
            }
            if (typeof message.payload.forceRefresh !== 'undefined' && typeof message.payload.forceRefresh !== 'boolean') {
                return false;
            }
        }
    }
    if (['provider.settings.get', 'provider.settings.save', 'provider.settings.delete', 'provider.settings.openConfig', 'provider.settings.upstreamModels'].includes(message.type)) {
        if (!(0, validationUtils_1.isObject)(message.payload)
            || (message.payload.sourceId !== undefined && !(0, providerValidation_1.isProviderSettingsSourceId)(message.payload.sourceId))) {
            return false;
        }
    }
    if (message.type === 'provider.settings.get') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !(0, providerValidation_1.isProviderSettingsScope)(message.payload.scope)) {
            return false;
        }
        if (message.payload.forceRefresh !== undefined && typeof message.payload.forceRefresh !== 'boolean') {
            return false;
        }
    }
    if (message.type === 'provider.settings.models') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !(0, validationUtils_1.isNonEmptyString)(message.payload.providerId)) {
            return false;
        }
        if (message.payload.forceRefresh !== undefined && typeof message.payload.forceRefresh !== 'boolean') {
            return false;
        }
    }
    if (message.type === 'provider.settings.upstreamModels') {
        if (!(0, validationUtils_1.isObject)(message.payload)
            || !(0, providerValidation_1.isProviderSettingsScope)(message.payload.scope)
            || !(0, providerValidation_1.isProviderSettingsDraft)(message.payload.draft)
            || !(0, validationUtils_1.isNonEmptyString)(message.payload.endpoint)
            || !(0, validationUtils_1.isBoundedString)(message.payload.endpoint, 16384)) {
            return false;
        }
    }
    if (message.type === 'provider.settings.save') {
        if (!(0, validationUtils_1.isObject)(message.payload)
            || !(0, providerValidation_1.isProviderSettingsScope)(message.payload.scope)
            || !(0, validationUtils_1.isBoundedString)(message.payload.revision, 256)
            || !(0, providerValidation_1.isProviderSettingsDraft)(message.payload.draft)) {
            return false;
        }
    }
    if (message.type === 'provider.settings.delete') {
        if (!(0, validationUtils_1.isObject)(message.payload)
            || !(0, providerValidation_1.isProviderSettingsScope)(message.payload.scope)
            || !(0, validationUtils_1.isBoundedString)(message.payload.revision, 256)
            || !(0, validationUtils_1.isNonEmptyString)(message.payload.providerId)) {
            return false;
        }
    }
    if (message.type === 'provider.settings.openConfig') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !(0, providerValidation_1.isProviderSettingsScope)(message.payload.scope)) {
            return false;
        }
    }
    if (message.type === 'provider.auth.api') {
        if (!(0, validationUtils_1.isObject)(message.payload)
            || !(0, validationUtils_1.isNonEmptyString)(message.payload.providerId)
            || !(0, validationUtils_1.isBoundedString)(message.payload.key, 32768)
            || message.payload.key.trim().length === 0
            || !(0, providerValidation_1.isProviderAuthAnswer)(message.payload.metadata)) {
            return false;
        }
    }
    if (message.type === 'provider.auth.oauth.authorize') {
        if (!(0, validationUtils_1.isObject)(message.payload)
            || !(0, validationUtils_1.isNonEmptyString)(message.payload.providerId)
            || !(0, validationUtils_1.isNonNegativeInteger)(message.payload.method)
            || message.payload.method > 100
            || !(0, providerValidation_1.isProviderAuthAnswer)(message.payload.inputs)
            || (message.payload.flowId !== undefined && !(0, validationUtils_1.isNonEmptyString)(message.payload.flowId))) {
            return false;
        }
    }
    if (message.type === 'provider.auth.oauth.callback') {
        if (!(0, validationUtils_1.isObject)(message.payload)
            || !(0, validationUtils_1.isNonEmptyString)(message.payload.providerId)
            || !(0, validationUtils_1.isNonNegativeInteger)(message.payload.method)
            || message.payload.method > 100
            || (message.payload.code !== undefined && !(0, validationUtils_1.isBoundedString)(message.payload.code, 16384))
            || (message.payload.attemptID !== undefined && !(0, validationUtils_1.isNonEmptyString)(message.payload.attemptID))
            || (message.payload.flowId !== undefined && !(0, validationUtils_1.isNonEmptyString)(message.payload.flowId))) {
            return false;
        }
    }
    if (message.type === 'provider.auth.oauth.cancel') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !(0, validationUtils_1.isNonEmptyString)(message.payload.providerId)
            || !(0, validationUtils_1.isNonNegativeInteger)(message.payload.method) || message.payload.method > 100
            || !(0, validationUtils_1.isNonEmptyString)(message.payload.flowId)
            || (message.payload.attemptID !== undefined && !(0, validationUtils_1.isNonEmptyString)(message.payload.attemptID)))
            return false;
    }
    if (message.type === 'provider.auth.disconnect') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !(0, validationUtils_1.isNonEmptyString)(message.payload.providerId)) {
            return false;
        }
    }
    if (message.type === 'provider.auth.openExternal') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !(0, validationUtils_1.isBoundedString)(message.payload.url, 16384)) {
            return false;
        }
    }
    if (message.type === 'run.start' || message.type === 'run.queue.add') {
        if (!(0, validationShared_1.isRunPromptPayload)(message.payload)) {
            return false;
        }
    }
    if (message.type === 'run.queue.update') {
        if (!(0, validationUtils_1.isObject)(message.payload)
            || !(0, validationUtils_1.isNonEmptyString)(message.payload.id)
            || !(0, validationUtils_1.isBoundedString)(message.payload.message)
            || message.payload.message.trim().length === 0) {
            return false;
        }
    }
    if (message.type === 'run.queue.remove') {
        if (!(0, validationUtils_1.isObject)(message.payload) || !(0, validationUtils_1.isNonEmptyString)(message.payload.id)) {
            return false;
        }
    }
    if (message.type === 'models.list.byProvider') {
        if (!(0, validationUtils_1.isObject)(message.payload)) {
            return false;
        }
        if (typeof message.payload.providerId !== 'string' || message.payload.providerId.trim().length === 0) {
            return false;
        }
        if (typeof message.payload.forceRefresh !== 'undefined' && typeof message.payload.forceRefresh !== 'boolean') {
            return false;
        }
    }
    return true;
}
//# sourceMappingURL=validationRequests.js.map