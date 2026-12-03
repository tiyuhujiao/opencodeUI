"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSensitiveProviderConfigKey = isSensitiveProviderConfigKey;
exports.redactProviderConfigSecrets = redactProviderConfigSecrets;
exports.restoreProviderConfigSecrets = restoreProviderConfigSecrets;
exports.isEnvironmentReference = isEnvironmentReference;
const SENSITIVE_KEY_PATTERN = /(?:authorization|api[-_]?keys?|cookie|secret|password|passwd|credentials?|private[-_]?key|access[-_]?key)/i;
function isSensitiveProviderConfigKey(key) {
    return SENSITIVE_KEY_PATTERN.test(key)
        || /(?:^|[-_])token(?:$|[-_])/i.test(key)
        || /(?:access|bearer|session|refresh|auth|client|id)token/i.test(key)
        || /token$/i.test(key);
}
/** 为 Webview 克隆 JSON；敏感容器中的字符串后代也必须脱敏。 */
function redactProviderConfigSecrets(value) {
    return redact(value, false);
}
function redact(value, sensitive) {
    if (typeof value === "string")
        return sensitive && !isEnvironmentReference(value) ? "" : value;
    if (Array.isArray(value))
        return value.map((item) => redact(item, sensitive));
    if (!isObject(value))
        return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [
        key,
        redact(child, sensitive || isSensitiveProviderConfigKey(key)),
    ]));
}
/** 仅使用宿主从已授权、未改变的来源读取的原始 JSON 恢复凭据。 */
function restoreProviderConfigSecrets(draftValue, existingValue) {
    return restore(draftValue, existingValue, false);
}
function restore(value, existing, sensitive, field) {
    if (typeof value === "string") {
        return sensitive && value === "" ? (typeof existing === "string" ? existing : undefined) : value;
    }
    if (Array.isArray(value)) {
        const previous = Array.isArray(existing) ? existing : [];
        return value.map((item, index) => {
            // 原生变体重排后按 ID 对账，不能继承另一变体的凭据。
            const id = isObject(item) && typeof item.id === "string" ? item.id : undefined;
            const matches = id === undefined ? [] : previous.filter((entry) => isObject(entry) && entry.id === id);
            if (field === "cost" && isObject(item)) {
                const tier = isObject(item.tier) ? item.tier : undefined;
                const costs = previous.filter((entry) => isObject(entry) && (tier === undefined
                    ? entry.tier === undefined
                    : isObject(entry.tier) && entry.tier.type === tier.type && entry.tier.size === tier.size));
                return restore(item, costs.length === 1 ? costs[0] : undefined, sensitive) ?? null;
            }
            return restore(item, id === undefined ? previous[index] : matches.length === 1 ? matches[0] : undefined, sensitive) ?? null;
        });
    }
    if (!isObject(value))
        return value;
    const previous = isObject(existing) ? existing : {};
    return Object.fromEntries(Object.entries(value).flatMap(([key, child]) => {
        const restored = restore(child, previous[key], sensitive || isSensitiveProviderConfigKey(key), key);
        return restored === undefined ? [] : [[key, restored]];
    }));
}
function isEnvironmentReference(value) {
    return /^\{env:[A-Za-z_][A-Za-z0-9_]*\}$/.test(value);
}
function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
//# sourceMappingURL=providerConfigSecrets.js.map