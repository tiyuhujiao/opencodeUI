"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadProviderSnapshot = loadProviderSnapshot;
exports.clearProviderSnapshot = clearProviderSnapshot;
exports.providerPayload = providerPayload;
exports.providerAuthPayload = providerAuthPayload;
exports.connectionEntries = connectionEntries;
exports.findProviderIntegration = findProviderIntegration;
exports.readIntegrationMethods = readIntegrationMethods;
exports.readProviderAuthMethods = readProviderAuthMethods;
exports.normalizeModelEntry = normalizeModelEntry;
const opencodeV2Form_1 = require("../shared/opencodeV2Form");
const opencodeV2Utils_1 = require("./opencodeV2Utils");
const EMPTY_PROVIDER_CACHE_TTL_MS = 1000;
const PROVIDER_CACHE_TTL_MS = 5000;
const PROVIDER_SETTLE_RETRY_DELAYS_MS = [150, 300, 600];
async function loadProviderSnapshot(state, request, options, defaultCwd, force = false) {
    const scopedCwd = options?.cwd ?? defaultCwd;
    const cacheKey = `location:${scopedCwd ?? ''}`;
    const cached = state.providerCache.get(cacheKey);
    const cacheTtl = cached?.empty
        ? EMPTY_PROVIDER_CACHE_TTL_MS
        : PROVIDER_CACHE_TTL_MS;
    if (!force && cached && Date.now() - cached.loadedAt < cacheTtl) {
        return cached.promise;
    }
    const initial = Promise.all([
        request.json('/api/provider'),
        request.json('/api/model'),
        request.json('/api/integration')
    ]).then(async ([providerPayload, modelPayload, integrationPayload]) => {
        let providers = (0, opencodeV2Utils_1.readRecords)((0, opencodeV2Utils_1.readNested)(providerPayload, 'data'));
        const models = (0, opencodeV2Utils_1.readRecords)((0, opencodeV2Utils_1.readNested)(modelPayload, 'data'));
        for (const waitMs of PROVIDER_SETTLE_RETRY_DELAYS_MS) {
            if (providers.length > 0) {
                break;
            }
            await (0, opencodeV2Utils_1.delay)(waitMs);
            const retriedProviderPayload = await request.json('/api/provider');
            providers = (0, opencodeV2Utils_1.readRecords)((0, opencodeV2Utils_1.readNested)(retriedProviderPayload, 'data'));
        }
        return {
            providers,
            models,
            integrations: (0, opencodeV2Utils_1.readRecords)((0, opencodeV2Utils_1.readNested)(integrationPayload, 'data'))
        };
    });
    const promise = initial.then((snapshot) => {
        const empty = snapshot.providers.length === 0;
        state.providerCache.set(cacheKey, {
            loadedAt: Date.now(),
            promise: Promise.resolve(snapshot),
            empty
        });
        return snapshot;
    });
    state.providerCache.set(cacheKey, {
        loadedAt: Date.now(),
        promise,
        empty: false
    });
    // A transient provider/model/integration failure must not be cached: the
    // rejected promise would otherwise fail every provider read for the TTL.
    promise.catch(() => {
        if (state.providerCache.get(cacheKey)?.promise === promise) {
            state.providerCache.delete(cacheKey);
        }
    });
    return promise;
}
function clearProviderSnapshot(state) {
    state.providerCache.clear();
}
function providerPayload(snapshot) {
    const modelsByProvider = groupModels(snapshot.models);
    return {
        all: snapshot.providers.map((provider) => {
            const id = (0, opencodeV2Utils_1.readString)(provider, 'id');
            const settings = (0, opencodeV2Utils_1.readNestedRecord)(provider, 'settings');
            return {
                id,
                name: (0, opencodeV2Utils_1.readString)(provider, 'name') || id,
                source: (0, opencodeV2Utils_1.isNonEmptyString)((0, opencodeV2Utils_1.readString)(provider, 'integrationID'))
                    ? 'builtin'
                    : 'config',
                npm: (0, opencodeV2Utils_1.readString)(provider, 'package'),
                api: (0, opencodeV2Utils_1.readString)(settings, 'baseURL'),
                models: Object.fromEntries((modelsByProvider.get(id) ?? []).map((model) => [
                    (0, opencodeV2Utils_1.readString)(model, 'id'),
                    providerModelDefinition(model)
                ]))
            };
        }),
        connected: snapshot.providers.flatMap((provider) => {
            const id = (0, opencodeV2Utils_1.readString)(provider, 'id');
            const integration = findProviderIntegration(snapshot, id);
            return id && (0, opencodeV2Utils_1.readArray)(integration?.connections).length > 0 ? [id] : [];
        })
    };
}
function providerAuthPayload(snapshot) {
    return Object.fromEntries(snapshot.providers.flatMap((provider) => {
        const providerID = (0, opencodeV2Utils_1.readString)(provider, 'id');
        // V2 creates integrations for custom providers too, so only built-in
        // providers (those with an integrationID) may expose auth methods here.
        if (!(0, opencodeV2Utils_1.isNonEmptyString)((0, opencodeV2Utils_1.readString)(provider, 'integrationID'))) {
            return [];
        }
        const integration = findProviderIntegration(snapshot, providerID);
        if (!providerID || !integration)
            return [];
        const methods = readProviderAuthMethods(integration).flatMap((method) => {
            if (method.type === 'key') {
                return [
                    {
                        type: 'api',
                        label: (0, opencodeV2Utils_1.readString)(method, 'label') || 'API key',
                        prompts: authPrompts(method),
                        fields: (0, opencodeV2Form_1.isV2FormFields)(method.form) ? method.form : []
                    }
                ];
            }
            if (method.type === 'oauth') {
                return [
                    {
                        type: 'oauth',
                        label: (0, opencodeV2Utils_1.readString)(method, 'label') || 'OAuth',
                        prompts: authPrompts(method),
                        fields: (0, opencodeV2Form_1.isV2FormFields)(method.form) ? method.form : []
                    }
                ];
            }
            return [];
        });
        return methods.length > 0 ? [[providerID, methods]] : [];
    }));
}
function connectionEntries(snapshot) {
    return snapshot.providers.flatMap((provider) => {
        const providerID = (0, opencodeV2Utils_1.readString)(provider, 'id');
        const integration = findProviderIntegration(snapshot, providerID);
        return (0, opencodeV2Utils_1.readArray)(integration?.connections).flatMap((value) => {
            const connection = (0, opencodeV2Utils_1.readRecord)(value);
            if (connection?.type !== 'credential')
                return [];
            return [
                {
                    id: providerID,
                    label: (0, opencodeV2Utils_1.readString)(provider, 'name') || providerID,
                    type: (0, opencodeV2Utils_1.readString)(connection, 'method') === 'oauth' ? 'oauth' : 'api'
                }
            ];
        });
    });
}
function findProviderIntegration(snapshot, providerID) {
    const provider = snapshot.providers.find((item) => (0, opencodeV2Utils_1.readString)(item, 'id') === providerID);
    // 原生凭据归属为 integrationID ?? provider.id；canonical 只继承目录默认值，
    // 不能借此选择其他供应商的凭据。
    const integrationID = (0, opencodeV2Utils_1.readString)(provider, 'integrationID') || providerID;
    return snapshot.integrations.find((integration) => (0, opencodeV2Utils_1.readString)(integration, 'id') === integrationID);
}
function readIntegrationMethods(integration) {
    return (0, opencodeV2Utils_1.readRecords)(integration.methods);
}
function readProviderAuthMethods(integration) {
    return readIntegrationMethods(integration).filter((method) => method.type === 'key' || method.type === 'oauth');
}
function groupModels(models) {
    const result = new Map();
    for (const model of models) {
        const providerID = (0, opencodeV2Utils_1.readString)(model, 'providerID');
        if (!providerID)
            continue;
        const list = result.get(providerID) ?? [];
        list.push(model);
        result.set(providerID, list);
    }
    return result;
}
function providerModelDefinition(model) {
    // 这里是宿主目录数据，不是最终 Webview 草稿；为 modelConfigToDraft 保留原生
    // 覆盖层、全部价格档位和未知元数据，避免提前转成 V1 丢失 settings/body 与思考能力。
    return {
        ...model,
        name: (0, opencodeV2Utils_1.readString)(model, 'name') || (0, opencodeV2Utils_1.readString)(model, 'id')
    };
}
function normalizeModelEntry(model) {
    const providerID = (0, opencodeV2Utils_1.readString)(model, 'providerID');
    const id = (0, opencodeV2Utils_1.readString)(model, 'id');
    const compatibility = (0, opencodeV2Utils_1.readNestedRecord)(model, 'compatibility');
    const reasoning = (0, opencodeV2Utils_1.readNestedRecord)((0, opencodeV2Utils_1.readNestedRecord)(model, 'capabilities'), 'reasoning');
    return {
        name: `${providerID}/${id}`,
        providerID,
        variants: (0, opencodeV2Utils_1.readArray)(model.variants).flatMap((variant) => {
            const variantID = (0, opencodeV2Utils_1.readString)(variant, 'id');
            return variantID ? [variantID] : [];
        }),
        supportsThinking: typeof reasoning?.supported === 'boolean'
            ? reasoning.supported
            : (0, opencodeV2Utils_1.readString)(compatibility, 'reasoningField').length > 0 ||
                (0, opencodeV2Utils_1.readArray)(model.variants).length > 0,
        contextWindow: (0, opencodeV2Utils_1.readFinite)((0, opencodeV2Utils_1.readNestedRecord)(model, 'limit')?.context)
    };
}
function authPrompts(method) {
    return (0, opencodeV2Utils_1.readArray)(method.form).flatMap((value) => {
        const field = (0, opencodeV2Utils_1.readRecord)(value);
        const key = (0, opencodeV2Utils_1.readString)(field, 'key');
        if (!field ||
            !key ||
            field.type === 'external' ||
            field.type === 'boolean' ||
            field.hidden === true) {
            return [];
        }
        const options = (0, opencodeV2Utils_1.readArray)(field.options).flatMap((value) => {
            const option = (0, opencodeV2Utils_1.readRecord)(value);
            if (!option)
                return [];
            const optionValue = (0, opencodeV2Utils_1.readString)(option, 'value');
            return optionValue
                ? [
                    {
                        label: (0, opencodeV2Utils_1.readString)(option, 'label') || optionValue,
                        value: optionValue,
                        ...((0, opencodeV2Utils_1.isNonEmptyString)(option.description) ? { hint: option.description } : {})
                    }
                ]
                : [];
        });
        const when = (0, opencodeV2Utils_1.readArray)(field.when)[0];
        return [
            {
                type: options.length > 0 ? 'select' : 'text',
                key,
                message: (0, opencodeV2Utils_1.readString)(field, 'description') || (0, opencodeV2Utils_1.readString)(field, 'title') || key,
                ...((0, opencodeV2Utils_1.isNonEmptyString)(field.placeholder) ? { placeholder: field.placeholder } : {}),
                ...(options.length > 0 ? { options } : {}),
                ...((0, opencodeV2Utils_1.isRecord)(when)
                    ? {
                        when: {
                            key: (0, opencodeV2Utils_1.readString)(when, 'key'),
                            op: (0, opencodeV2Utils_1.readString)(when, 'op'),
                            value: when.value
                        }
                    }
                    : {})
            }
        ];
    });
}
//# sourceMappingURL=opencodeV2Providers.js.map