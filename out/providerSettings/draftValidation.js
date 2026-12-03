"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateProviderDraft = validateProviderDraft;
exports.shouldDeleteStoredProviderCredential = shouldDeleteStoredProviderCredential;
exports.validateModelDraft = validateModelDraft;
exports.validateOptionalHttpUrl = validateOptionalHttpUrl;
exports.validateTimeout = validateTimeout;
exports.validateRequiredPair = validateRequiredPair;
exports.costEntries = costEntries;
const draftUtils_1 = require("./draftUtils");
function validateProviderDraft(draft, configVersion = "v1") {
    if (!(0, draftUtils_1.isValidConfigMapKey)(draft.id, 512)) {
        throw new Error("Provider ID 不能为空、不能带首尾空格，也不能使用保留的 JSON 属性名。");
    }
    validateOptionalHttpUrl(draft.baseURL, "Base URL");
    validateOptionalHttpUrl(draft.enterpriseUrl, "Enterprise URL");
    validateTimeout(draft.timeout, "Timeout");
    validateTimeout(draft.headerTimeout, "Header timeout");
    if (draft.chunkTimeout !== null && (!Number.isSafeInteger(draft.chunkTimeout) || draft.chunkTimeout <= 0)) {
        throw new Error("Chunk timeout 必须是大于 0 的整数毫秒数。");
    }
    if (draft.credential.mode === "env" && !draftUtils_1.ENV_NAME_PATTERN.test(draft.credential.env.trim())) {
        throw new Error("环境变量名无效。");
    }
    if (draft.credential.mode === "store"
        && !draft.credential.value
        && !draft.credential.hasStoreValue) {
        throw new Error("请输入要保存到 OpenCode credential store 的 API key。");
    }
    (0, draftUtils_1.validateHeaders)(draft.headers, "Provider");
    (0, draftUtils_1.parseJsonObject)("Provider options 扩展参数", draft.optionExtrasJson, configVersion === "v2" ? draftUtils_1.PROVIDER_V2_SETTINGS_RESERVED_KEYS : draftUtils_1.PROVIDER_OPTION_RESERVED_KEYS);
    (0, draftUtils_1.parseJsonObject)("Provider 扩展参数", draft.providerExtrasJson, configVersion === "v2" ? draftUtils_1.PROVIDER_V2_RESERVED_KEYS : draftUtils_1.PROVIDER_RESERVED_KEYS);
    if (draft.nativeJson !== undefined)
        (0, draftUtils_1.parseJsonObject)("Provider native metadata", draft.nativeJson);
    const modelIds = new Set();
    for (const model of draft.models) {
        if (!(0, draftUtils_1.isValidConfigMapKey)(model.id, 512)) {
            throw new Error("每个模型都必须填写有效的 Model ID。");
        }
        if (modelIds.has(model.id)) {
            throw new Error(`Model ID 重复：${model.id}`);
        }
        modelIds.add(model.id);
        validateModelDraft(model, configVersion);
    }
}
function shouldDeleteStoredProviderCredential(draft) {
    return draft.credential.initialMode === "store"
        && draft.credential.mode !== "store"
        && draft.credential.hasStoreValue;
}
function validateModelDraft(model, configVersion) {
    (0, draftUtils_1.validateHeaders)(model.headers, `模型 ${model.id}`);
    for (const [label, value] of [
        ["context limit", model.limit.context],
        ["input limit", model.limit.input],
        ["output limit", model.limit.output],
    ]) {
        if (value !== null && (!Number.isFinite(value) || value < 0)) {
            throw new Error(`模型 ${model.id} 的 ${label} 必须是非负数。`);
        }
    }
    for (const [label, value] of costEntries(model)) {
        if (value !== null && (!Number.isFinite(value) || value < 0)) {
            throw new Error(`模型 ${model.id} 的 ${label} 必须是非负数。`);
        }
    }
    if (configVersion === "v1") {
        validateRequiredPair(model.limit, ["context", "output"], `模型 ${model.id} 的 limit 一旦填写，就必须同时包含 context 和 output。`);
        validateRequiredPair(model.cost, ["input", "output"], `模型 ${model.id} 的 cost 一旦填写，就必须同时包含 input 和 output。`, ["contextOver200k", "tiersJson"]);
        validateRequiredPair(model.cost.contextOver200k, ["input", "output"], `模型 ${model.id} 的 context_over_200k 一旦填写，就必须同时包含 input 和 output。`);
    }
    if (model.cost.tiersJson !== undefined)
        (0, draftUtils_1.parseCostTiers)(model.cost.tiersJson);
    (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} options`, model.optionsJson);
    const variants = (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} variants`, model.variantsJson);
    if (configVersion === "v2")
        (0, draftUtils_1.variantsToV2Config)(variants, model.nativeJson !== undefined);
    (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} 扩展参数`, model.extrasJson, draftUtils_1.MODEL_RESERVED_KEYS);
    if (model.nativeJson !== undefined)
        (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} native metadata`, model.nativeJson);
}
function validateOptionalHttpUrl(value, label) {
    if (!value.trim()) {
        return;
    }
    let parsed;
    try {
        parsed = new URL(value);
    }
    catch {
        throw new Error(`${label} 必须是完整 URL。`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error(`${label} 仅支持 http 或 https。`);
    }
}
function validateTimeout(value, label) {
    if (value !== null && value !== false && (!Number.isSafeInteger(value) || value <= 0)) {
        throw new Error(`${label} 必须是大于 0 的整数毫秒数，或设为 false。`);
    }
}
function validateRequiredPair(value, required, message, ignored = []) {
    const ignoredKeys = new Set(ignored);
    const hasAnyValue = Object.entries(value).some(([key, candidate]) => !ignoredKeys.has(key) && candidate !== null && candidate !== undefined);
    if (hasAnyValue && required.some((key) => value[key] === null || value[key] === undefined)) {
        throw new Error(message);
    }
}
function costEntries(model) {
    return [
        ["input cost", model.cost.input],
        ["output cost", model.cost.output],
        ["cache read cost", model.cost.cacheRead],
        ["cache write cost", model.cost.cacheWrite],
        ["context_over_200k input cost", model.cost.contextOver200k.input],
        ["context_over_200k output cost", model.cost.contextOver200k.output],
        ["context_over_200k cache read cost", model.cost.contextOver200k.cacheRead],
        ["context_over_200k cache write cost", model.cost.contextOver200k.cacheWrite],
    ];
}
//# sourceMappingURL=draftValidation.js.map