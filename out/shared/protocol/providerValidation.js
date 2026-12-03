"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isProviderSettingsScope = isProviderSettingsScope;
exports.isProviderSettingsAuthPromptWhen = isProviderSettingsAuthPromptWhen;
exports.isProviderAuthAnswer = isProviderAuthAnswer;
exports.isProviderSettingsAuthPrompt = isProviderSettingsAuthPrompt;
exports.isNullableFiniteNumber = isNullableFiniteNumber;
exports.isProviderSettingsHeader = isProviderSettingsHeader;
exports.isProviderSettingsHeaders = isProviderSettingsHeaders;
exports.isProviderSettingsCostTiersJson = isProviderSettingsCostTiersJson;
exports.isFiniteProviderSettingsJson = isFiniteProviderSettingsJson;
exports.isProviderSettingsJsonObject = isProviderSettingsJsonObject;
exports.isProviderSettingsModelDraft = isProviderSettingsModelDraft;
exports.isProviderSettingsDraft = isProviderSettingsDraft;
exports.isProviderSettingsCatalogEntry = isProviderSettingsCatalogEntry;
exports.isProviderSettingsCatalogModel = isProviderSettingsCatalogModel;
exports.isProviderSettingsSourceId = isProviderSettingsSourceId;
exports.isProviderSettingsSnapshot = isProviderSettingsSnapshot;
const opencodeV2Form_1 = require("../opencodeV2Form");
const validationUtils_1 = require("./validationUtils");
function isProviderSettingsScope(value) {
    return value === 'workspace' || value === 'global';
}
function isProviderSettingsAuthPromptWhen(value) {
    return (0, validationUtils_1.isObject)(value)
        && (0, validationUtils_1.isBoundedString)(value.key, 256)
        && (value.op === 'eq' || value.op === 'neq')
        && (0, validationUtils_1.isBoundedString)(value.value, 2048);
}
function isProviderAuthAnswer(value) {
    return (0, opencodeV2Form_1.isV2FormAnswer)(value) && Object.entries(value).length <= 50
        && Object.entries(value).every(([key, entry]) => key.length <= 256
            && (typeof entry === 'string' ? entry.length <= 16384
                : Array.isArray(entry) ? entry.length <= 100 && entry.reduce((length, item) => length + item.length, 0) <= 16384
                    : true));
}
function isProviderSettingsAuthPrompt(value) {
    if (!(0, validationUtils_1.isObject)(value)
        || (value.type !== 'text' && value.type !== 'select')
        || !(0, validationUtils_1.isBoundedString)(value.key, 256)
        || !(0, validationUtils_1.isBoundedString)(value.message, 4096)
        || (value.when !== undefined && !isProviderSettingsAuthPromptWhen(value.when))) {
        return false;
    }
    if (value.type === 'text') {
        return value.placeholder === undefined || (0, validationUtils_1.isBoundedString)(value.placeholder, 4096);
    }
    return Array.isArray(value.options)
        && value.options.length <= 100
        && value.options.every((option) => (0, validationUtils_1.isObject)(option)
            && (0, validationUtils_1.isBoundedString)(option.label, 2048)
            && (0, validationUtils_1.isBoundedString)(option.value, 2048)
            && (option.hint === undefined || (0, validationUtils_1.isBoundedString)(option.hint, 2048)));
}
function isNullableFiniteNumber(value) {
    return value === null || (typeof value === 'number' && Number.isFinite(value));
}
function isProviderSettingsHeader(value) {
    return (0, validationUtils_1.isObject)(value)
        && (0, validationUtils_1.isBoundedString)(value.name, 512)
        && (0, validationUtils_1.isBoundedString)(value.value, 16384)
        && typeof value.hasStoredValue === 'boolean';
}
function isProviderSettingsHeaders(value) {
    return Array.isArray(value)
        && value.length <= 100
        && value.every(isProviderSettingsHeader);
}
function isProviderSettingsCostTiersJson(value, tieredOnly = true) {
    if (!(0, validationUtils_1.isBoundedString)(value, 200000))
        return false;
    try {
        const tiers = JSON.parse(value);
        return Array.isArray(tiers) && tiers.every((tier) => {
            if (!(0, validationUtils_1.isObject)(tier) || Array.isArray(tier))
                return false;
            for (const key of ['input', 'output']) {
                if (tier[key] !== undefined && (typeof tier[key] !== 'number' || !Number.isFinite(tier[key]) || tier[key] < 0))
                    return false;
            }
            const cache = tier.cache;
            if (cache !== undefined && (!(0, validationUtils_1.isObject)(cache) || Array.isArray(cache) || ['read', 'write'].some((key) => {
                const cost = cache[key];
                return cost !== undefined && (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0);
            })))
                return false;
            return tier.tier === undefined ? !tieredOnly : ((0, validationUtils_1.isObject)(tier.tier) && !Array.isArray(tier.tier)
                && tier.tier.type === 'context' && typeof tier.tier.size === 'number'
                && Number.isSafeInteger(tier.tier.size) && tier.tier.size > 0);
        }) && isFiniteProviderSettingsJson(tiers);
    }
    catch {
        return false;
    }
}
function isFiniteProviderSettingsJson(value) {
    if (typeof value === 'number')
        return Number.isFinite(value);
    if (Array.isArray(value))
        return value.every(isFiniteProviderSettingsJson);
    return !(0, validationUtils_1.isObject)(value) || Object.entries(value).every(([key, child]) => !['__proto__', 'constructor', 'prototype'].includes(key) && isFiniteProviderSettingsJson(child));
}
function isProviderSettingsJsonObject(value) {
    if (!(0, validationUtils_1.isBoundedString)(value, 200000))
        return false;
    try {
        const parsed = JSON.parse(value.trim() || '{}');
        return (0, validationUtils_1.isObject)(parsed) && !Array.isArray(parsed) && isFiniteProviderSettingsJson(parsed);
    }
    catch {
        return false;
    }
}
function isProviderSettingsModelDraft(value) {
    if (!(0, validationUtils_1.isObject)(value)) {
        return false;
    }
    if ((value.originalId !== undefined && value.originalId !== null && !(0, validationUtils_1.isBoundedString)(value.originalId, 512))
        || (value.nativeJson !== undefined && !isProviderSettingsJsonObject(value.nativeJson))) {
        return false;
    }
    for (const key of ['id', 'apiModelId', 'name', 'description', 'api', 'npm', 'family', 'releaseDate', 'optionsJson', 'variantsJson', 'extrasJson']) {
        if (!(0, validationUtils_1.isBoundedString)(value[key], key.endsWith('Json') ? 200000 : 2048)) {
            return false;
        }
    }
    if (!['optionsJson', 'variantsJson', 'extrasJson'].every((key) => isProviderSettingsJsonObject(value[key])))
        return false;
    if (!['', 'alpha', 'beta', 'deprecated', 'active'].includes(String(value.status))) {
        return false;
    }
    for (const key of ['experimental', 'attachment', 'reasoning', 'temperature', 'toolCall']) {
        if (value[key] !== null && typeof value[key] !== 'boolean') {
            return false;
        }
    }
    if (value.interleaved !== null
        && typeof value.interleaved !== 'boolean'
        && !(0, validationUtils_1.isBoundedString)(value.interleaved, 512)
        && !((0, validationUtils_1.isObject)(value.interleaved) && (0, validationUtils_1.isBoundedString)(value.interleaved.field, 512))) {
        return false;
    }
    if (!(0, validationUtils_1.isObject)(value.limit) || !(0, validationUtils_1.isObject)(value.cost) || !(0, validationUtils_1.isObject)(value.modalities)) {
        return false;
    }
    for (const key of ['context', 'input', 'output']) {
        if (!isNullableFiniteNumber(value.limit[key]) || (typeof value.limit[key] === 'number' && value.limit[key] < 0)) {
            return false;
        }
    }
    for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) {
        if (!isNullableFiniteNumber(value.cost[key]) || (typeof value.cost[key] === 'number' && value.cost[key] < 0)) {
            return false;
        }
    }
    if (value.cost.tiersJson !== undefined && !isProviderSettingsCostTiersJson(value.cost.tiersJson)) {
        return false;
    }
    if (!(0, validationUtils_1.isObject)(value.cost.contextOver200k)) {
        return false;
    }
    for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) {
        if (!isNullableFiniteNumber(value.cost.contextOver200k[key]) || (typeof value.cost.contextOver200k[key] === 'number' && value.cost.contextOver200k[key] < 0)) {
            return false;
        }
    }
    const modalitySet = new Set(['text', 'audio', 'image', 'video', 'pdf']);
    for (const key of ['input', 'output']) {
        const list = value.modalities[key];
        if (list !== null && (!Array.isArray(list) || list.length > 5 || !list.every((item) => typeof item === 'string' && modalitySet.has(item)))) {
            return false;
        }
    }
    return isProviderSettingsHeaders(value.headers);
}
function isProviderSettingsDraft(value) {
    if (!(0, validationUtils_1.isObject)(value)) {
        return false;
    }
    if (value.originalId !== null && !(0, validationUtils_1.isBoundedString)(value.originalId, 256)) {
        return false;
    }
    for (const key of ['id', 'configId', 'name', 'api', 'npm', 'baseURL', 'enterpriseUrl']) {
        if (!(0, validationUtils_1.isBoundedString)(value[key], 4096)) {
            return false;
        }
    }
    if (!isProviderSettingsJsonObject(value.optionExtrasJson) || !isProviderSettingsJsonObject(value.providerExtrasJson)
        || (value.nativeJson !== undefined && !isProviderSettingsJsonObject(value.nativeJson))) {
        return false;
    }
    if (typeof value.custom !== 'boolean' || !(0, validationUtils_1.isStringArray)(value.env) || !(0, validationUtils_1.isStringArray)(value.whitelist) || !(0, validationUtils_1.isStringArray)(value.blacklist)) {
        return false;
    }
    if (value.setCacheKey !== null && typeof value.setCacheKey !== 'boolean') {
        return false;
    }
    for (const key of ['timeout', 'headerTimeout']) {
        const candidate = value[key];
        if (candidate !== null && candidate !== false && (typeof candidate !== 'number' || !Number.isFinite(candidate))) {
            return false;
        }
    }
    if (!isNullableFiniteNumber(value.chunkTimeout) || !isProviderSettingsHeaders(value.headers)) {
        return false;
    }
    if (!(0, validationUtils_1.isObject)(value.credential)) {
        return false;
    }
    if (!['store', 'env', 'config', 'none'].includes(String(value.credential.mode))) {
        return false;
    }
    if (!['store', 'env', 'config', 'none'].includes(String(value.credential.initialMode))) {
        return false;
    }
    if (!(0, validationUtils_1.isBoundedString)(value.credential.value, 32768)
        || !(0, validationUtils_1.isBoundedString)(value.credential.env, 512)
        || typeof value.credential.hasConfigValue !== 'boolean'
        || typeof value.credential.hasStoreValue !== 'boolean'
        || typeof value.credential.connected !== 'boolean') {
        return false;
    }
    return Array.isArray(value.models)
        && value.models.length <= 200
        && value.models.every(isProviderSettingsModelDraft);
}
function isProviderSettingsCatalogEntry(value) {
    return (0, validationUtils_1.isObject)(value)
        && (0, validationUtils_1.isNonEmptyString)(value.id)
        && (0, validationUtils_1.isBoundedString)(value.label, 2048)
        && (0, validationUtils_1.isBoundedString)(value.source, 128)
        && (0, validationUtils_1.isBoundedString)(value.api, 4096)
        && (0, validationUtils_1.isBoundedString)(value.npm, 4096)
        && typeof value.builtIn === 'boolean'
        && typeof value.connected === 'boolean'
        && typeof value.credentialStored === 'boolean'
        && (value.credentialType === null || value.credentialType === 'api' || value.credentialType === 'oauth')
        && typeof value.configuredInScope === 'boolean'
        && (0, validationUtils_1.isStringArray)(value.env, 100, 512)
        && (0, validationUtils_1.isNonNegativeInteger)(value.modelCount)
        && Array.isArray(value.authMethods)
        && value.authMethods.length <= 20
        && value.authMethods.every((method) => (0, validationUtils_1.isObject)(method)
            && (method.type === 'api' || method.type === 'oauth')
            && (0, validationUtils_1.isBoundedString)(method.label, 2048)
            && Array.isArray(method.prompts)
            && method.prompts.length <= 50
            && method.prompts.every(isProviderSettingsAuthPrompt)
            && (method.fields === undefined || (0, opencodeV2Form_1.isV2FormFields)(method.fields)));
}
function isProviderSettingsCatalogModel(value) {
    return isProviderSettingsModelDraft(value);
}
function isProviderSettingsSourceId(value) {
    return (0, validationUtils_1.isNonEmptyString)(value) && (0, validationUtils_1.isBoundedString)(value, 128) && !value.includes('\0');
}
function isProviderSettingsSnapshot(value) {
    return (0, validationUtils_1.isObject)(value)
        && isProviderSettingsScope(value.scope)
        && (0, validationUtils_1.isBoundedString)(value.path, 16384)
        && typeof value.exists === 'boolean'
        && (0, validationUtils_1.isBoundedString)(value.revision, 256)
        && typeof value.workspaceAvailable === 'boolean'
        && (value.customConfigPath === undefined || (0, validationUtils_1.isBoundedString)(value.customConfigPath, 16384))
        && (value.sourceId === undefined || isProviderSettingsSourceId(value.sourceId))
        && (value.sources === undefined || (Array.isArray(value.sources) && value.sources.length <= 128
            && value.sources.every((source) => (0, validationUtils_1.isObject)(source) && isProviderSettingsSourceId(source.id)
                && (0, validationUtils_1.isBoundedString)(source.path, 16384) && Array.isArray(source.providerIds)
                && source.providerIds.length <= 1000 && source.providerIds.every((id) => (0, validationUtils_1.isBoundedString)(id, 512)))))
        && Array.isArray(value.catalog)
        && value.catalog.length <= 1000
        && value.catalog.every(isProviderSettingsCatalogEntry)
        && Array.isArray(value.configured)
        && value.configured.length <= 500
        && value.configured.every(isProviderSettingsDraft);
}
//# sourceMappingURL=providerValidation.js.map