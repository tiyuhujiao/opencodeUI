"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.providerConfigToDrafts = providerConfigToDrafts;
exports.providerV2ConfigToDraft = providerV2ConfigToDraft;
exports.createEmptyProviderModelDraft = createEmptyProviderModelDraft;
exports.modelConfigToDraft = modelConfigToDraft;
exports.providerDraftToConfig = providerDraftToConfig;
exports.providerV2DraftToConfig = providerV2DraftToConfig;
exports.modelDraftToV2Config = modelDraftToV2Config;
exports.modelDraftToConfig = modelDraftToConfig;
exports.normalizeModelCostForDraft = normalizeModelCostForDraft;
exports.normalizeV2Reasoning = normalizeV2Reasoning;
exports.normalizeV2ReasoningField = normalizeV2ReasoningField;
exports.normalizeVariantsForDraft = normalizeVariantsForDraft;
exports.modelIsLegacyDisabled = modelIsLegacyDisabled;
exports.modelCostToV2Config = modelCostToV2Config;
exports.v2ProviderPackage = v2ProviderPackage;
exports.v2ModelPackage = v2ModelPackage;
exports.packageWithAisdkPrefix = packageWithAisdkPrefix;
exports.stripV2ProviderPackage = stripV2ProviderPackage;
exports.stripV2ModelPackage = stripV2ModelPackage;
exports.providerConfigRoot = providerConfigRoot;
exports.resolveProviderConfigVersion = resolveProviderConfigVersion;
const providerConfigSecrets_1 = require("../shared/providerConfigSecrets");
const draftUtils_1 = require("./draftUtils");
const draftValidation_1 = require("./draftValidation");
function providerConfigToDrafts(config, options = {}) {
    const providers = (0, draftUtils_1.asObject)(config.provider);
    const nativeProviders = (0, draftUtils_1.asObject)(config.providers);
    if (!providers && !nativeProviders) {
        return [];
    }
    const connected = options.connectedProviderIds ?? new Set();
    const storedCredentials = options.storedCredentialProviderIds ?? new Set();
    const known = options.knownProviderIds ?? new Set();
    const drafts = [];
    const seenProviderIds = new Set();
    if (nativeProviders) {
        for (const [providerId, value] of Object.entries(nativeProviders)) {
            const provider = (0, draftUtils_1.asObject)(value);
            if (!provider)
                continue;
            seenProviderIds.add(providerId);
            drafts.push(providerV2ConfigToDraft(providerId, provider, {
                custom: known.size > 0 ? !known.has(providerId) : true,
                credential: {
                    hasStoreValue: storedCredentials.has(providerId),
                    connected: connected.has(providerId),
                },
            }));
        }
    }
    if (!providers) {
        return drafts;
    }
    for (const [providerId, value] of Object.entries(providers)) {
        const provider = (0, draftUtils_1.asObject)(value);
        if (!provider || seenProviderIds.has(providerId)) {
            continue;
        }
        const providerOptions = (0, draftUtils_1.asObject)(provider.options) ?? {};
        const apiKey = providerOptions.apiKey;
        const envReference = typeof apiKey === "string" ? (0, draftUtils_1.parseEnvReference)(apiKey) : undefined;
        const hasConfigCredential = apiKey !== undefined && apiKey !== null && apiKey !== "";
        const isConnected = connected.has(providerId);
        const hasStoreCredential = storedCredentials.has(providerId);
        const models = (0, draftUtils_1.asObject)(provider.models) ?? {};
        const credentialMode = envReference
            ? "env"
            : hasConfigCredential
                ? "config"
                : hasStoreCredential
                    ? "store"
                    : "none";
        drafts.push({
            originalId: providerId,
            nativeJson: (0, draftUtils_1.prettyJson)((0, draftUtils_1.withoutKeys)(provider, draftUtils_1.PROVIDER_RESERVED_KEYS)),
            id: providerId,
            configId: (0, draftUtils_1.stringValue)(provider.id),
            custom: known.size > 0 ? !known.has(providerId) : true,
            name: (0, draftUtils_1.stringValue)(provider.name),
            api: (0, draftUtils_1.stringValue)(provider.api),
            npm: (0, draftUtils_1.stringValue)(provider.npm),
            env: (0, draftUtils_1.stringArray)(provider.env),
            whitelist: (0, draftUtils_1.stringArray)(provider.whitelist),
            blacklist: (0, draftUtils_1.stringArray)(provider.blacklist),
            baseURL: (0, draftUtils_1.stringValue)(providerOptions.baseURL),
            enterpriseUrl: (0, draftUtils_1.stringValue)(providerOptions.enterpriseUrl),
            setCacheKey: (0, draftUtils_1.nullableBoolean)(providerOptions.setCacheKey),
            timeout: (0, draftUtils_1.numberFalseOrNull)(providerOptions.timeout),
            headerTimeout: (0, draftUtils_1.numberFalseOrNull)(providerOptions.headerTimeout),
            chunkTimeout: (0, draftUtils_1.nullableNumber)(providerOptions.chunkTimeout),
            headers: (0, draftUtils_1.headersToDraft)(providerOptions.headers),
            credential: {
                mode: credentialMode,
                initialMode: credentialMode,
                value: "",
                env: envReference ?? "",
                hasConfigValue: hasConfigCredential && !envReference,
                hasStoreValue: hasStoreCredential,
                connected: isConnected,
            },
            optionExtrasJson: (0, draftUtils_1.prettyJson)((0, draftUtils_1.withoutKeys)(providerOptions, draftUtils_1.PROVIDER_OPTION_RESERVED_KEYS)),
            providerExtrasJson: (0, draftUtils_1.prettyJson)((0, draftUtils_1.withoutKeys)(provider, draftUtils_1.PROVIDER_RESERVED_KEYS)),
            models: Object.entries(models)
                .filter((entry) => Boolean((0, draftUtils_1.asObject)(entry[1])))
                .map(([modelId, model]) => modelConfigToDraft(modelId, model)),
        });
    }
    return drafts;
}
function providerV2ConfigToDraft(providerId, provider, options) {
    const settings = (0, draftUtils_1.asObject)(provider.settings) ?? {};
    const compatibility = (0, draftUtils_1.asObject)(provider.compatibility) ?? {};
    const apiKey = settings.apiKey;
    const envReference = typeof apiKey === "string" ? (0, draftUtils_1.parseEnvReference)(apiKey) : undefined;
    const hasConfigCredential = apiKey !== undefined && apiKey !== null && apiKey !== "";
    const credentialMode = envReference
        ? "env"
        : hasConfigCredential
            ? "config"
            : options.credential.hasStoreValue
                ? "store"
                : "none";
    const models = (0, draftUtils_1.asObject)(provider.models) ?? {};
    const baseURL = (0, draftUtils_1.stringValue)(settings.baseURL);
    return {
        originalId: providerId,
        nativeJson: (0, draftUtils_1.prettyJson)((0, draftUtils_1.withoutKeys)(provider, new Set([...draftUtils_1.PROVIDER_V2_RESERVED_KEYS].filter((key) => !["body", "compatibility"].includes(key))))),
        id: providerId,
        configId: (0, draftUtils_1.stringValue)(provider.canonical),
        custom: options.custom,
        name: (0, draftUtils_1.stringValue)(provider.name),
        api: baseURL,
        npm: stripV2ProviderPackage((0, draftUtils_1.stringValue)(provider.package)),
        env: (0, draftUtils_1.stringArray)(provider.env),
        whitelist: [],
        blacklist: [],
        baseURL,
        enterpriseUrl: (0, draftUtils_1.stringValue)(settings.enterpriseUrl),
        setCacheKey: (0, draftUtils_1.nullableBoolean)(compatibility.supportsPromptCacheKey),
        timeout: (0, draftUtils_1.numberFalseOrNull)(settings.timeout),
        headerTimeout: (0, draftUtils_1.numberFalseOrNull)(settings.headerTimeout),
        chunkTimeout: (0, draftUtils_1.nullableNumber)(settings.chunkTimeout),
        headers: (0, draftUtils_1.headersToDraft)(provider.headers),
        credential: {
            mode: credentialMode,
            initialMode: credentialMode,
            value: "",
            env: envReference ?? "",
            hasConfigValue: hasConfigCredential && !envReference,
            hasStoreValue: options.credential.hasStoreValue,
            connected: options.credential.connected,
        },
        optionExtrasJson: (0, draftUtils_1.prettyJson)((0, draftUtils_1.withoutKeys)(settings, draftUtils_1.PROVIDER_V2_SETTINGS_RESERVED_KEYS)),
        providerExtrasJson: (0, draftUtils_1.prettyJson)((0, draftUtils_1.withoutKeys)(provider, draftUtils_1.PROVIDER_V2_RESERVED_KEYS)),
        models: Object.entries(models)
            .filter((entry) => Boolean((0, draftUtils_1.asObject)(entry[1])))
            .map(([modelId, model]) => modelConfigToDraft(modelId, model, "v2")),
    };
}
function createEmptyProviderModelDraft(id = "") {
    return {
        id,
        originalId: null,
        apiModelId: "",
        name: id,
        description: "",
        api: "",
        npm: "",
        family: "",
        releaseDate: "",
        status: "",
        experimental: null,
        attachment: null,
        reasoning: null,
        temperature: null,
        toolCall: null,
        interleaved: null,
        limit: { context: null, input: null, output: null },
        cost: {
            input: null,
            output: null,
            cacheRead: null,
            cacheWrite: null,
            contextOver200k: {
                input: null,
                output: null,
                cacheRead: null,
                cacheWrite: null,
            },
        },
        modalities: { input: null, output: null },
        headers: [],
        optionsJson: "{}",
        variantsJson: "{}",
        extrasJson: "{}",
    };
}
function modelConfigToDraft(modelId, value, configVersion) {
    const model = (0, draftUtils_1.asObject)(value) ?? {};
    const native = configVersion === "v2" || ["modelID", "package", "settings", "body", "compatibility"].some((key) => model[key] !== undefined)
        || Array.isArray(model.cost) || Array.isArray(model.variants) || model.canonical !== undefined
        || (0, draftUtils_1.asObject)(model.capabilities)?.tools !== undefined || (0, draftUtils_1.asObject)((0, draftUtils_1.asObject)(model.capabilities)?.reasoning) !== undefined;
    if (Array.isArray(model.cost)) {
        (0, draftUtils_1.assertSafeJson)(model.cost, `模型 ${modelId} 成本`);
        (0, draftUtils_1.parseCostTiers)(JSON.stringify(model.cost), false);
    }
    const providerOverride = (0, draftUtils_1.asObject)(model.provider) ?? {};
    const capabilities = (0, draftUtils_1.asObject)(model.capabilities) ?? {};
    const compatibility = (0, draftUtils_1.asObject)(model.compatibility) ?? {};
    const limit = (0, draftUtils_1.asObject)(model.limit) ?? {};
    const cost = normalizeModelCostForDraft(model.cost);
    const contextOver200k = (0, draftUtils_1.asObject)(cost.context_over_200k) ?? {};
    const modalities = (0, draftUtils_1.asObject)(model.modalities) ??
        ((0, draftUtils_1.asObject)(model.capabilities)
            ? {
                input: capabilities.input,
                output: capabilities.output
            }
            : {});
    const interleaved = normalizeV2ReasoningField(compatibility.reasoningField) ??
        (0, draftUtils_1.normalizeInterleaved)(model.interleaved);
    const reasoning = normalizeV2Reasoning(capabilities.reasoning) ??
        (0, draftUtils_1.nullableBoolean)(model.reasoning);
    const attachment = Array.isArray(capabilities.input)
        ? capabilities.input.includes("image")
        : (0, draftUtils_1.nullableBoolean)(model.attachment);
    return {
        ...createEmptyProviderModelDraft(modelId),
        originalId: modelId,
        ...(native || model.disabled !== undefined ? {
            nativeJson: (0, draftUtils_1.prettyJson)({
                ...(0, draftUtils_1.withoutKeys)(model, new Set([...draftUtils_1.MODEL_RESERVED_KEYS].filter((key) => !["body", "compatibility", "capabilities", "disabled"].includes(key)))),
                // 导入和复制保留标准价格元数据，已建模数值仍由表单字段控制。
                ...(Array.isArray(model.cost) ? { cost: model.cost.filter((entry) => (0, draftUtils_1.asObject)(entry)?.tier === undefined) } : {}),
            }),
        } : {}),
        apiModelId: (0, draftUtils_1.stringValue)(model.modelID) || (0, draftUtils_1.stringValue)(model.id),
        name: (0, draftUtils_1.stringValue)(model.name),
        description: (0, draftUtils_1.stringValue)(model.description),
        api: (0, draftUtils_1.stringValue)(providerOverride.api),
        npm: stripV2ModelPackage((0, draftUtils_1.stringValue)(model.package)) ||
            (0, draftUtils_1.stringValue)(providerOverride.npm),
        family: (0, draftUtils_1.stringValue)(model.family),
        releaseDate: (0, draftUtils_1.stringValue)(model.releaseDate) || (0, draftUtils_1.stringValue)(model.release_date),
        status: model.disabled === true
            ? "deprecated"
            : (0, draftUtils_1.normalizeModelStatus)(model.status),
        experimental: (0, draftUtils_1.nullableBoolean)(model.experimental),
        attachment,
        reasoning,
        temperature: (0, draftUtils_1.nullableBoolean)(capabilities.temperature) ??
            (0, draftUtils_1.nullableBoolean)(model.temperature),
        toolCall: (0, draftUtils_1.nullableBoolean)(capabilities.tools) ??
            (0, draftUtils_1.nullableBoolean)(model.tool_call),
        interleaved,
        limit: {
            context: (0, draftUtils_1.nullableNumber)(limit.context),
            input: (0, draftUtils_1.nullableNumber)(limit.input),
            output: (0, draftUtils_1.nullableNumber)(limit.output),
        },
        cost: {
            ...(Array.isArray(model.cost) ? { tiersJson: (0, draftUtils_1.prettyJson)(model.cost.filter((entry) => (0, draftUtils_1.asObject)(entry)?.tier !== undefined)) } : {}),
            input: (0, draftUtils_1.nullableNumber)(cost.input),
            output: (0, draftUtils_1.nullableNumber)(cost.output),
            cacheRead: (0, draftUtils_1.nullableNumber)(cost.cache_read),
            cacheWrite: (0, draftUtils_1.nullableNumber)(cost.cache_write),
            contextOver200k: {
                input: (0, draftUtils_1.nullableNumber)(contextOver200k.input),
                output: (0, draftUtils_1.nullableNumber)(contextOver200k.output),
                cacheRead: (0, draftUtils_1.nullableNumber)(contextOver200k.cache_read),
                cacheWrite: (0, draftUtils_1.nullableNumber)(contextOver200k.cache_write),
            },
        },
        modalities: {
            input: (0, draftUtils_1.nullableModalityArray)(modalities.input),
            output: (0, draftUtils_1.nullableModalityArray)(modalities.output),
        },
        headers: (0, draftUtils_1.headersToDraft)(model.headers),
        optionsJson: (0, draftUtils_1.prettyJson)((0, draftUtils_1.asObject)(model.settings) ?? (0, draftUtils_1.asObject)(model.options) ?? {}),
        variantsJson: (0, draftUtils_1.prettyJson)(normalizeVariantsForDraft(model.variants, native)),
        extrasJson: (0, draftUtils_1.prettyJson)((0, draftUtils_1.withoutKeys)(model, draftUtils_1.MODEL_RESERVED_KEYS)),
    };
}
function providerDraftToConfig(draft, existingProviderValue = {}, configVersion = "v1") {
    (0, draftValidation_1.validateProviderDraft)(draft, configVersion);
    if (configVersion === "v2") {
        return providerV2DraftToConfig(draft, existingProviderValue);
    }
    const existingProvider = draft.originalId === draft.id ? (0, draftUtils_1.asObject)(existingProviderValue) ?? {} : {};
    const existingOptions = (0, draftUtils_1.asObject)(existingProvider.options) ?? {};
    const provider = (0, draftUtils_1.parseJsonObject)("Provider 扩展参数", draft.providerExtrasJson, draftUtils_1.PROVIDER_RESERVED_KEYS);
    const optionExtras = (0, draftUtils_1.parseJsonObject)("Provider options 扩展参数", draft.optionExtrasJson, draftUtils_1.PROVIDER_OPTION_RESERVED_KEYS);
    const providerOptions = { ...optionExtras };
    (0, draftUtils_1.assignString)(provider, "id", draft.configId);
    (0, draftUtils_1.assignString)(provider, "name", draft.name);
    (0, draftUtils_1.assignString)(provider, "api", draft.api);
    (0, draftUtils_1.assignString)(provider, "npm", draft.npm);
    (0, draftUtils_1.assignStringArray)(provider, "env", draft.env);
    (0, draftUtils_1.assignStringArray)(provider, "whitelist", draft.whitelist);
    (0, draftUtils_1.assignStringArray)(provider, "blacklist", draft.blacklist);
    (0, draftUtils_1.assignString)(providerOptions, "baseURL", draft.baseURL);
    (0, draftUtils_1.assignString)(providerOptions, "enterpriseUrl", draft.enterpriseUrl);
    (0, draftUtils_1.assignNullable)(providerOptions, "setCacheKey", draft.setCacheKey);
    (0, draftUtils_1.assignNullable)(providerOptions, "timeout", draft.timeout);
    (0, draftUtils_1.assignNullable)(providerOptions, "headerTimeout", draft.headerTimeout);
    (0, draftUtils_1.assignNullable)(providerOptions, "chunkTimeout", draft.chunkTimeout);
    if (draft.credential.mode === "env") {
        providerOptions.apiKey = `{env:${draft.credential.env.trim()}}`;
    }
    else if (draft.credential.mode === "config") {
        if (draft.credential.value.length > 0) {
            providerOptions.apiKey = draft.credential.value;
        }
        else if (draft.credential.hasConfigValue
            && existingOptions.apiKey !== undefined) {
            providerOptions.apiKey = existingOptions.apiKey;
        }
        else {
            throw new Error("请输入要写入配置文件的 API key。");
        }
    }
    const providerHeaders = (0, draftUtils_1.headersFromDraft)(draft.headers, existingOptions.headers, "Provider");
    if (Object.keys(providerHeaders).length > 0) {
        providerOptions.headers = providerHeaders;
    }
    if (Object.keys(providerOptions).length > 0) {
        provider.options = providerOptions;
    }
    const existingModels = (0, draftUtils_1.asObject)(existingProvider.models) ?? {};
    const models = {};
    for (const model of draft.models) {
        models[model.id] = modelDraftToConfig(model, model.originalId ? existingModels[model.originalId] : undefined);
    }
    if (Object.keys(models).length > 0) {
        provider.models = models;
    }
    // 模型已按原始 ID 分别恢复，不能再按目标键名恢复凭据。
    return (0, providerConfigSecrets_1.restoreProviderConfigSecrets)(provider, (0, draftUtils_1.withoutKeys)(existingProvider, new Set(["models"])));
}
function providerV2DraftToConfig(draft, existingProviderValue = {}) {
    const existingProvider = draft.originalId === draft.id ? (0, draftUtils_1.asObject)(existingProviderValue) ?? {} : {};
    const existingSettings = (0, draftUtils_1.asObject)(existingProvider.settings) ?? (0, draftUtils_1.asObject)(existingProvider.options) ?? {};
    const native = draft.nativeJson === undefined ? existingProvider : (0, draftUtils_1.parseJsonObject)("Provider native metadata", draft.nativeJson);
    const existingCompatibility = (0, draftUtils_1.asObject)(native.compatibility) ?? {};
    const provider = (0, draftUtils_1.parseJsonObject)("Provider 扩展参数", draft.providerExtrasJson, draftUtils_1.PROVIDER_V2_RESERVED_KEYS);
    const settings = {
        ...(0, draftUtils_1.parseJsonObject)("Provider settings 扩展参数", draft.optionExtrasJson, draftUtils_1.PROVIDER_V2_SETTINGS_RESERVED_KEYS),
    };
    (0, draftUtils_1.assignString)(provider, "canonical", draft.configId);
    (0, draftUtils_1.assignString)(provider, "name", draft.name);
    (0, draftUtils_1.assignString)(provider, "package", v2ProviderPackage(draft.npm));
    (0, draftUtils_1.assignStringArray)(provider, "env", draft.env);
    if ((0, draftUtils_1.asObject)(native.body)) {
        provider.body = native.body;
    }
    (0, draftUtils_1.assignOptionalString)(settings, "baseURL", draft.baseURL.trim() || (0, draftUtils_1.normalizeOptionalHttpUrl)(draft.api));
    (0, draftUtils_1.assignOptionalString)(settings, "enterpriseUrl", draft.enterpriseUrl);
    (0, draftUtils_1.assignOptionalValue)(settings, "timeout", draft.timeout);
    (0, draftUtils_1.assignOptionalValue)(settings, "headerTimeout", draft.headerTimeout);
    (0, draftUtils_1.assignOptionalValue)(settings, "chunkTimeout", draft.chunkTimeout);
    delete settings.apiKey;
    if (draft.credential.mode === "env") {
        settings.apiKey = `{env:${draft.credential.env.trim()}}`;
    }
    else if (draft.credential.mode === "config") {
        if (draft.credential.value.length > 0) {
            settings.apiKey = draft.credential.value;
        }
        else if (draft.credential.hasConfigValue
            && existingSettings.apiKey !== undefined) {
            settings.apiKey = existingSettings.apiKey;
        }
        else {
            throw new Error("请输入要写入配置文件的 API key。");
        }
    }
    if (Object.keys(settings).length > 0) {
        provider.settings = settings;
    }
    const providerHeaders = (0, draftUtils_1.headersFromDraft)(draft.headers, existingProvider.headers ?? existingSettings.headers, "Provider");
    if (Object.keys(providerHeaders).length > 0) {
        provider.headers = providerHeaders;
    }
    const compatibility = { ...existingCompatibility };
    (0, draftUtils_1.assignOptionalValue)(compatibility, "supportsPromptCacheKey", draft.setCacheKey);
    if (Object.keys(compatibility).length > 0) {
        provider.compatibility = compatibility;
    }
    const existingModels = (0, draftUtils_1.asObject)(existingProvider.models) ?? {};
    const models = {};
    for (const model of draft.models) {
        models[model.id] = modelDraftToV2Config(model, model.originalId ? existingModels[model.originalId] : undefined);
        if (modelIsLegacyDisabled(model))
            delete models[model.id];
    }
    if (Object.keys(models).length > 0) {
        provider.models = models;
    }
    // 模型已按原始 ID 分别恢复，不能再按目标键名恢复凭据。
    return (0, providerConfigSecrets_1.restoreProviderConfigSecrets)(provider, {
        ...(0, draftUtils_1.withoutKeys)(existingProvider, new Set(["models"])),
        settings: existingSettings,
        headers: existingProvider.headers ?? existingSettings.headers,
    });
}
function modelDraftToV2Config(model, existingValue) {
    const existing = (0, draftUtils_1.asObject)(existingValue) ?? {};
    const native = model.nativeJson === undefined ? existing : (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} native metadata`, model.nativeJson);
    const existingCapabilities = (0, draftUtils_1.asObject)(native.capabilities) ?? {};
    const existingCompatibility = (0, draftUtils_1.asObject)(native.compatibility) ?? {};
    const output = (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} 扩展参数`, model.extrasJson, draftUtils_1.MODEL_RESERVED_KEYS);
    (0, draftUtils_1.assignString)(output, "modelID", model.apiModelId);
    (0, draftUtils_1.assignString)(output, "family", model.family);
    (0, draftUtils_1.assignString)(output, "name", model.name);
    (0, draftUtils_1.assignString)(output, "releaseDate", model.releaseDate);
    (0, draftUtils_1.assignString)(output, "package", v2ModelPackage(model.npm));
    if (model.description.trim()) {
        output.description = model.description.trim();
    }
    if ((0, draftUtils_1.asObject)(native.body)) {
        output.body = native.body;
    }
    const settings = (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} settings`, model.optionsJson);
    if (Object.keys(settings).length > 0) {
        output.settings = settings;
    }
    const headers = (0, draftUtils_1.headersFromDraft)(model.headers, existing.headers, `模型 ${model.id}`);
    if (Object.keys(headers).length > 0) {
        output.headers = headers;
    }
    const capabilities = { ...existingCapabilities };
    if (model.toolCall === null) {
        delete capabilities.tools;
    }
    else {
        capabilities.tools = model.toolCall;
    }
    if (model.modalities.input === null) {
        delete capabilities.input;
    }
    else {
        capabilities.input = [...model.modalities.input];
    }
    const nativeAttachment = Array.isArray(existingCapabilities.input) ? existingCapabilities.input.includes("image") : null;
    if (model.attachment !== null && model.attachment !== nativeAttachment && Array.isArray(capabilities.input)) {
        capabilities.input = model.attachment
            ? [...new Set([...capabilities.input, "image"])]
            : capabilities.input.filter((modality) => modality !== "image");
    }
    if (model.modalities.output === null) {
        delete capabilities.output;
    }
    else {
        capabilities.output = [...model.modalities.output];
    }
    if (model.temperature === null) {
        delete capabilities.temperature;
    }
    else {
        capabilities.temperature = model.temperature;
    }
    if (model.reasoning === null) {
        delete capabilities.reasoning;
    }
    else if (!model.reasoning) {
        capabilities.reasoning = { supported: false };
    }
    else {
        capabilities.reasoning = {
            ...(0, draftUtils_1.asObject)(existingCapabilities.reasoning),
            supported: true,
        };
    }
    if (Object.keys(capabilities).length > 0) {
        output.capabilities = capabilities;
    }
    const compatibility = { ...existingCompatibility };
    if (model.interleaved === null) {
        delete compatibility.reasoningField;
    }
    else if (typeof model.interleaved === "string"
        || (typeof model.interleaved === "boolean" && model.interleaved)
        || (typeof model.interleaved === "object"
            && model.interleaved !== null
            && Boolean(model.interleaved.field))) {
        const field = typeof model.interleaved === "string"
            ? model.interleaved
            : typeof model.interleaved === "object"
                && model.interleaved !== null
                ? model.interleaved.field
                : "";
        if (field)
            compatibility.reasoningField = field;
    }
    if (Object.keys(compatibility).length > 0) {
        output.compatibility = compatibility;
    }
    const variants = (0, draftUtils_1.variantsToV2Config)((0, draftUtils_1.parseJsonObject)(`模型 ${model.id} variants`, model.variantsJson), model.nativeJson !== undefined);
    if (variants.length > 0) {
        output.variants = variants;
    }
    const cost = modelCostToV2Config(model.cost, native.cost);
    if (cost.length > 0) {
        output.cost = cost;
    }
    const limit = (0, draftUtils_1.compactObject)({
        context: model.limit.context,
        input: model.limit.input,
        output: model.limit.output,
    });
    if (Object.keys(limit).length > 0) {
        output.limit = limit;
    }
    return (0, providerConfigSecrets_1.restoreProviderConfigSecrets)(output, {
        ...existing,
        settings: existing.settings ?? existing.options,
        variants: Array.isArray(existing.variants) ? existing.variants : (0, draftUtils_1.variantsToV2Config)((0, draftUtils_1.asObject)(existing.variants) ?? {}),
    });
}
function modelDraftToConfig(model, existingValue) {
    const existing = (0, draftUtils_1.asObject)(existingValue) ?? {};
    const output = (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} 扩展参数`, model.extrasJson, draftUtils_1.MODEL_RESERVED_KEYS);
    (0, draftUtils_1.assignString)(output, "id", model.apiModelId);
    (0, draftUtils_1.assignString)(output, "name", model.name);
    (0, draftUtils_1.assignString)(output, "description", model.description);
    (0, draftUtils_1.assignString)(output, "family", model.family);
    (0, draftUtils_1.assignString)(output, "release_date", model.releaseDate);
    (0, draftUtils_1.assignString)(output, "status", model.status);
    (0, draftUtils_1.assignNullable)(output, "experimental", model.experimental);
    (0, draftUtils_1.assignNullable)(output, "attachment", model.attachment);
    (0, draftUtils_1.assignNullable)(output, "reasoning", model.reasoning);
    (0, draftUtils_1.assignNullable)(output, "temperature", model.temperature);
    (0, draftUtils_1.assignNullable)(output, "tool_call", model.toolCall);
    (0, draftUtils_1.assignNullable)(output, "interleaved", model.interleaved);
    const limit = (0, draftUtils_1.compactObject)({
        context: model.limit.context,
        input: model.limit.input,
        output: model.limit.output,
    });
    if (Object.keys(limit).length > 0) {
        output.limit = limit;
    }
    const contextOver200k = (0, draftUtils_1.compactObject)({
        input: model.cost.contextOver200k.input,
        output: model.cost.contextOver200k.output,
        cache_read: model.cost.contextOver200k.cacheRead,
        cache_write: model.cost.contextOver200k.cacheWrite,
    });
    const cost = (0, draftUtils_1.compactObject)({
        input: model.cost.input,
        output: model.cost.output,
        cache_read: model.cost.cacheRead,
        cache_write: model.cost.cacheWrite,
        context_over_200k: Object.keys(contextOver200k).length > 0 ? contextOver200k : null,
    });
    if (Object.keys(cost).length > 0) {
        output.cost = cost;
    }
    if (model.modalities.input !== null || model.modalities.output !== null) {
        output.modalities = (0, draftUtils_1.compactObject)({
            input: model.modalities.input === null ? null : [...model.modalities.input],
            output: model.modalities.output === null ? null : [...model.modalities.output],
        });
    }
    const providerOverride = (0, draftUtils_1.compactObject)({ api: model.api.trim() || null, npm: model.npm.trim() || null });
    if (Object.keys(providerOverride).length > 0) {
        output.provider = providerOverride;
    }
    const options = (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} options`, model.optionsJson);
    if (Object.keys(options).length > 0) {
        output.options = options;
    }
    const variants = (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} variants`, model.variantsJson);
    if (Object.keys(variants).length > 0) {
        output.variants = variants;
    }
    const headers = (0, draftUtils_1.headersFromDraft)(model.headers, existing.headers, `模型 ${model.id}`);
    if (Object.keys(headers).length > 0) {
        output.headers = headers;
    }
    return (0, providerConfigSecrets_1.restoreProviderConfigSecrets)(output, existing);
}
function normalizeModelCostForDraft(value) {
    const costs = Array.isArray(value)
        ? value.flatMap((entry) => {
            const cost = (0, draftUtils_1.asObject)(entry);
            return cost ? [cost] : [];
        })
        : [(0, draftUtils_1.asObject)(value) ?? {}];
    const standard = costs.find((cost) => cost.tier === undefined) ?? {};
    const tiered = costs.find((cost) => {
        const tier = (0, draftUtils_1.asObject)(cost.tier);
        return tier?.type === "context" && tier.size === 200000;
    }) ??
        (0, draftUtils_1.asObject)(standard.context_over_200k) ??
        {};
    return {
        ...standard,
        cache_read: standard.cache_read ?? (0, draftUtils_1.asObject)(standard.cache)?.read,
        cache_write: standard.cache_write ?? (0, draftUtils_1.asObject)(standard.cache)?.write,
        context_over_200k: {
            ...tiered,
            cache_read: tiered.cache_read ?? (0, draftUtils_1.asObject)(tiered.cache)?.read,
            cache_write: tiered.cache_write ?? (0, draftUtils_1.asObject)(tiered.cache)?.write,
        },
    };
}
function normalizeV2Reasoning(value) {
    if (typeof value === "boolean")
        return value;
    const reasoning = (0, draftUtils_1.asObject)(value);
    return reasoning && typeof reasoning.supported === "boolean"
        ? reasoning.supported
        : null;
}
function normalizeV2ReasoningField(value) {
    return typeof value === "string" && value.trim()
        ? { field: value.trim() }
        : null;
}
function normalizeVariantsForDraft(value, native = false) {
    if (!Array.isArray(value)) {
        const variants = (0, draftUtils_1.asObject)(value) ?? {};
        return native ? normalizeVariantsForDraft((0, draftUtils_1.variantsToV2Config)(variants)) : variants;
    }
    const variants = {};
    for (const entry of value) {
        const variant = (0, draftUtils_1.asObject)(entry);
        const id = (0, draftUtils_1.stringValue)(variant?.id);
        if (!variant || !(0, draftUtils_1.isValidConfigMapKey)(id, 512))
            throw new Error("原生 variant 必须包含有效的 ID。");
        if (Object.prototype.hasOwnProperty.call(variants, id))
            throw new Error(`原生 variant ID 重复：${id}`);
        variants[id] = (0, draftUtils_1.withoutKeys)(variant, new Set(["id"]));
    }
    return variants;
}
function modelIsLegacyDisabled(model) {
    return model.nativeJson !== undefined && (0, draftUtils_1.parseJsonObject)(`模型 ${model.id} native metadata`, model.nativeJson).disabled === true;
}
function modelCostToV2Config(cost, nativeCost) {
    const result = [];
    const nativeStandard = Array.isArray(nativeCost) ? (0, draftUtils_1.asObject)(nativeCost.find((entry) => (0, draftUtils_1.asObject)(entry)?.tier === undefined)) ?? {} : {};
    if ([cost.input, cost.output, cost.cacheRead, cost.cacheWrite].some((value) => value !== null)) {
        const cache = { ...(0, draftUtils_1.asObject)(nativeStandard.cache) };
        (0, draftUtils_1.assignOptionalValue)(cache, "read", cost.cacheRead);
        (0, draftUtils_1.assignOptionalValue)(cache, "write", cost.cacheWrite);
        const standard = (0, draftUtils_1.withoutKeys)(nativeStandard, new Set(["tier", "input", "output", "cache"]));
        (0, draftUtils_1.assignOptionalValue)(standard, "input", cost.input);
        (0, draftUtils_1.assignOptionalValue)(standard, "output", cost.output);
        if (Object.keys(cache).length)
            standard.cache = cache;
        result.push(standard);
    }
    // 原生分级条目是档位的权威数据，基础价格始终来自表单字段。
    if (cost.tiersJson !== undefined)
        return [...result, ...(0, draftUtils_1.parseCostTiers)(cost.tiersJson)];
    const values = cost.contextOver200k;
    if ([values.input, values.output, values.cacheRead, values.cacheWrite].some((value) => value !== null)) {
        const cache = (0, draftUtils_1.compactObject)({ read: values.cacheRead, write: values.cacheWrite });
        result.push((0, draftUtils_1.compactObject)({ tier: { type: "context", size: 200000 }, input: values.input, output: values.output,
            ...(Object.keys(cache).length ? { cache } : {}) }));
    }
    return result;
}
function v2ProviderPackage(value) {
    return packageWithAisdkPrefix(value);
}
function v2ModelPackage(value) {
    return packageWithAisdkPrefix(value);
}
function packageWithAisdkPrefix(value) {
    const trimmed = value.trim();
    if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
        return trimmed;
    }
    return trimmed.startsWith("@ai-sdk/") ? `aisdk:${trimmed}` : trimmed;
}
function stripV2ProviderPackage(value) {
    return value.startsWith("aisdk:@ai-sdk/") ? value.slice("aisdk:".length) : value;
}
function stripV2ModelPackage(value) {
    return stripV2ProviderPackage(value);
}
function providerConfigRoot(version) {
    return version === "v2" ? "providers" : "provider";
}
function resolveProviderConfigVersion(config, providerId, requested) {
    const v2 = (0, draftUtils_1.asObject)(config.providers);
    if (v2 && providerId in v2) {
        return "v2";
    }
    const v1 = (0, draftUtils_1.asObject)(config.provider);
    if (v1 && providerId in v1) {
        return "v1";
    }
    if (v2 && !v1) {
        return "v2";
    }
    if (v1 && !v2) {
        return "v1";
    }
    if (requested) {
        return requested;
    }
    return v2 ? "v2" : "v1";
}
//# sourceMappingURL=draftConversion.js.map