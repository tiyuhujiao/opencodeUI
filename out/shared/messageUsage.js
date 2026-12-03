"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readMessageUsage = readMessageUsage;
exports.mergeMessageUsage = mergeMessageUsage;
const USAGE_FIELDS = [
    'inputTokens',
    'outputTokens',
    'reasoningTokens',
    'cacheReadTokens',
    'cacheWriteTokens',
    'cost'
];
function readMessageUsage(info, messageId, v2Model) {
    if (!isRecord(info)) {
        return undefined;
    }
    const metadata = isRecord(info.metadata) ? info.metadata : undefined;
    const assistant = isRecord(metadata?.assistant) ? metadata.assistant : info;
    const id = messageId === undefined ? readString(info.id) : readString(messageId);
    if (!id) {
        return undefined;
    }
    const tokens = isRecord(assistant.tokens) ? assistant.tokens : undefined;
    const cache = isRecord(tokens?.cache) ? tokens.cache : undefined;
    const model = isRecord(v2Model)
        ? v2Model
        : isRecord(assistant.model) ? assistant.model : undefined;
    const providerId = readString(model?.providerID) ?? readString(assistant.providerID);
    const modelId = readString(model?.id) ?? readString(assistant.modelID);
    const values = {
        inputTokens: tokens?.input,
        outputTokens: tokens?.output,
        reasoningTokens: tokens?.reasoning,
        cacheReadTokens: cache?.read,
        cacheWriteTokens: cache?.write,
        cost: assistant.cost ?? info.cost
    };
    const usage = {
        messageId: id,
        ...(providerId && modelId ? { model: `${providerId}/${modelId}` } : {})
    };
    for (const key of USAGE_FIELDS) {
        const value = readNonNegativeNumber(values[key]);
        if (value !== undefined) {
            usage[key] = value;
        }
    }
    return USAGE_FIELDS.some((key) => usage[key] !== undefined) ? usage : undefined;
}
function mergeMessageUsage(previous, incoming) {
    const byMessage = new Map();
    // Each event is a message snapshot, not an additional billable invocation.
    for (const sample of [...(previous ?? []), ...incoming]) {
        if (!isRecord(sample)) {
            continue;
        }
        const id = readString(sample.messageId);
        if (!id) {
            continue;
        }
        const model = readString(sample.model);
        const previousSample = byMessage.get(id);
        const modelChanged = model && previousSample?.model && model !== previousSample.model;
        const next = {
            ...(modelChanged ? {} : previousSample),
            messageId: id,
            ...(model ? { model } : {})
        };
        for (const key of USAGE_FIELDS) {
            const value = readNonNegativeNumber(sample[key]);
            if (value !== undefined) {
                next[key] = value;
            }
        }
        byMessage.set(id, next);
    }
    return [...byMessage.values()];
}
function readNonNegativeNumber(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value
        : undefined;
}
function readString(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
//# sourceMappingURL=messageUsage.js.map