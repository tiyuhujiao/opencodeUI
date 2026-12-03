"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isPlanIdentifier = isPlanIdentifier;
exports.isPlanPayload = isPlanPayload;
exports.isPlanActiveSnapshot = isPlanActiveSnapshot;
exports.isResourceConfigurationKind = isResourceConfigurationKind;
exports.isResourceDefinitionKind = isResourceDefinitionKind;
exports.isResourceSourceId = isResourceSourceId;
exports.isResourceConfigurationSource = isResourceConfigurationSource;
exports.isResourcePosition = isResourcePosition;
exports.isQueuedPromptSummary = isQueuedPromptSummary;
exports.isRunQueueState = isRunQueueState;
exports.isRunPromptPayload = isRunPromptPayload;
exports.isProviderUpstreamModel = isProviderUpstreamModel;
exports.isInlineDiffFileSummary = isInlineDiffFileSummary;
const plans_1 = require("../plans");
const providerValidation_1 = require("./providerValidation");
const validationUtils_1 = require("./validationUtils");
function isPlanIdentifier(value) {
    return (0, validationUtils_1.isBoundedString)(value, 256) && value.trim().length > 0 && !value.includes('\0');
}
function isPlanPayload(value, keys) {
    return (0, validationUtils_1.isObject)(value) && Object.keys(value).every((key) => keys.includes(key));
}
function isPlanActiveSnapshot(value) {
    return (0, validationUtils_1.isObject)(value) && isPlanIdentifier(value.requestId)
        && (0, validationUtils_1.isNonNegativeInteger)(value.revision)
        && typeof value.startedAt === 'number' && Number.isFinite(value.startedAt) && value.startedAt >= 0
        && (value.sessionId === undefined || isPlanIdentifier(value.sessionId))
        && (0, validationUtils_1.isBoundedString)(value.promptText, 200000)
        && (0, validationUtils_1.isBoundedString)(value.placeholderTitle, 4096)
        && typeof value.startedNewSession === 'boolean'
        && Array.isArray(value.transcript) && value.transcript.length <= 20000
        && value.transcript.every((message) => (0, validationUtils_1.isObject)(message)
            && (message.role === 'user' || message.role === 'assistant' || message.role === 'unknown')
            && Array.isArray(message.parts))
        && (0, validationUtils_1.isNonNegativeInteger)(value.assistantIndex)
        && value.assistantIndex < value.transcript.length
        && (0, validationUtils_1.isObject)(value.transcript[value.assistantIndex])
        && value.transcript[value.assistantIndex].role === 'assistant'
        && (0, plans_1.isPlanExecutionContext)(value.planExecution);
}
function isResourceConfigurationKind(value) {
    return value === 'agents' || value === 'skills' || value === 'mcp';
}
function isResourceDefinitionKind(value) {
    return value === 'agent' || value === 'skill' || value === 'config';
}
function isResourceSourceId(value) {
    return (0, validationUtils_1.isBoundedString)(value, 256) && value.trim().length > 0 && !value.includes('\0');
}
function isResourceConfigurationSource(value) {
    return (0, validationUtils_1.isObject)(value)
        && !Array.isArray(value)
        && isResourceSourceId(value.id)
        && isResourceDefinitionKind(value.kind)
        && ((0, providerValidation_1.isProviderSettingsScope)(value.scope) || value.scope === 'other')
        && (0, validationUtils_1.isBoundedString)(value.name, 4096)
        && value.name.trim().length > 0
        && (value.path === undefined || ((0, validationUtils_1.isBoundedString)(value.path, 16384)
            && value.path.trim().length > 0 && !value.path.includes('\0')))
        && typeof value.exists === 'boolean';
}
function isResourcePosition(value) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10000000;
}
function isQueuedPromptSummary(value) {
    return (0, validationUtils_1.isObject)(value)
        && (0, validationUtils_1.isNonEmptyString)(value.id)
        && (0, validationUtils_1.isBoundedString)(value.message)
        && value.message.trim().length > 0
        && typeof value.createdAt === 'number'
        && Number.isFinite(value.createdAt)
        && value.createdAt >= 0
        && (0, validationUtils_1.isNonNegativeInteger)(value.attachmentCount)
        && typeof value.locked === 'boolean'
        && (value.commandName === undefined || (0, validationUtils_1.isNonEmptyString)(value.commandName));
}
function isRunQueueState(value) {
    return (0, validationUtils_1.isObject)(value)
        && Array.isArray(value.items)
        && value.items.length <= 500
        && value.items.every(isQueuedPromptSummary);
}
function isRunPromptPayload(value) {
    if (!(0, validationUtils_1.isObject)(value)
        || !(0, validationUtils_1.isNonEmptyString)(value.message)
        || !(0, validationUtils_1.isNonEmptyString)(value.model)
        || !(0, validationUtils_1.isNonEmptyString)(value.agent)) {
        return false;
    }
    if (value.sessionId !== undefined && !(0, validationUtils_1.isNonEmptyString)(value.sessionId)) {
        return false;
    }
    if (value.title !== undefined && typeof value.title !== 'string') {
        return false;
    }
    if (value.thinking !== undefined && typeof value.thinking !== 'boolean') {
        return false;
    }
    if (value.variant !== undefined && typeof value.variant !== 'string') {
        return false;
    }
    if (value.files !== undefined) {
        if (!(0, validationUtils_1.isStringArray)(value.files, 100, 16384)
            || value.files.some((file) => file.trim().length === 0)) {
            return false;
        }
    }
    if (value.command !== undefined) {
        if (!(0, validationUtils_1.isObject)(value.command)
            || !(0, validationUtils_1.isNonEmptyString)(value.command.name)
            || typeof value.command.arguments !== 'string') {
            return false;
        }
    }
    return true;
}
function isProviderUpstreamModel(value) {
    return (0, validationUtils_1.isObject)(value)
        && (0, validationUtils_1.isNonEmptyString)(value.id)
        && (0, validationUtils_1.isBoundedString)(value.id, 512)
        && (0, validationUtils_1.isBoundedString)(value.name, 1024)
        && (0, validationUtils_1.isBoundedString)(value.description, 4096)
        && (0, validationUtils_1.isBoundedString)(value.ownedBy, 512)
        && (0, validationUtils_1.isBoundedString)(value.createdAt, 128)
        && (value.contextWindow === null || ((0, validationUtils_1.isNonNegativeInteger)(value.contextWindow) && value.contextWindow > 0))
        && (value.maxOutputTokens === null || ((0, validationUtils_1.isNonNegativeInteger)(value.maxOutputTokens) && value.maxOutputTokens > 0));
}
function isInlineDiffFileSummary(value) {
    if (!(0, validationUtils_1.isObject)(value)) {
        return false;
    }
    return (0, validationUtils_1.isNonEmptyString)(value.fileId)
        && (0, validationUtils_1.isNonNegativeInteger)(value.revision)
        && (0, validationUtils_1.isNonEmptyString)(value.path)
        && (0, validationUtils_1.isNonEmptyString)(value.displayPath)
        && (0, validationUtils_1.isNonNegativeInteger)(value.additions)
        && (0, validationUtils_1.isNonNegativeInteger)(value.deletions)
        && (0, validationUtils_1.isNonNegativeInteger)(value.hunks)
        && ['pending', 'stale', 'unavailable'].includes(String(value.status))
        && (typeof value.reason === 'undefined' || typeof value.reason === 'string');
}
//# sourceMappingURL=validationShared.js.map