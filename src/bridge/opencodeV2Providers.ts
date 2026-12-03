import type { OpencodeServeRequestOptions } from './opencodeServeClient'
import type { OpencodeV2AdapterState } from './opencodeV2Adapter'
import { isV2FormFields } from '../shared/opencodeV2Form'
import {
  delay,
  isNonEmptyString,
  isRecord,
  readArray,
  readFinite,
  readNested,
  readNestedRecord,
  readRecord,
  readRecords,
  readString
} from './opencodeV2Utils'

type JsonRecord = Record<string, unknown>
type ProviderSnapshot = { providers: JsonRecord[]; models: JsonRecord[]; integrations: JsonRecord[] }
type ProviderRequest = { json(pathname: string): Promise<unknown> }

const EMPTY_PROVIDER_CACHE_TTL_MS = 1_000
const PROVIDER_CACHE_TTL_MS = 5_000
const PROVIDER_SETTLE_RETRY_DELAYS_MS = [150, 300, 600]
export async function loadProviderSnapshot(
  state: OpencodeV2AdapterState,
  request: ProviderRequest,
  options: OpencodeServeRequestOptions | undefined,
  defaultCwd: string | undefined,
  force = false
): Promise<ProviderSnapshot> {
  const scopedCwd = options?.cwd ?? defaultCwd;
  const cacheKey = `location:${scopedCwd ?? ''}`;
  const cached = state.providerCache.get(cacheKey);
  const cacheTtl = cached?.empty
    ? EMPTY_PROVIDER_CACHE_TTL_MS
    : PROVIDER_CACHE_TTL_MS;
  if (!force && cached && Date.now() - cached.loadedAt < cacheTtl) {
    return cached.promise;
  }
  const initial: Promise<ProviderSnapshot> = Promise.all([
    request.json('/api/provider'),
    request.json('/api/model'),
    request.json('/api/integration')
  ]).then(async ([providerPayload, modelPayload, integrationPayload]) => {
    let providers = readRecords(readNested(providerPayload, 'data'));
    const models = readRecords(readNested(modelPayload, 'data'));
    for (const waitMs of PROVIDER_SETTLE_RETRY_DELAYS_MS) {
      if (providers.length > 0) {
        break;
      }
      await delay(waitMs);
      const retriedProviderPayload = await request.json('/api/provider');
      providers = readRecords(readNested(retriedProviderPayload, 'data'));
    }
    return {
      providers,
      models,
      integrations: readRecords(readNested(integrationPayload, 'data'))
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

export function clearProviderSnapshot(state: OpencodeV2AdapterState): void {
  state.providerCache.clear();
}

export function providerPayload(snapshot: ProviderSnapshot): JsonRecord {
  const modelsByProvider = groupModels(snapshot.models);
  return {
    all: snapshot.providers.map((provider) => {
      const id = readString(provider, 'id');
      const settings = readNestedRecord(provider, 'settings');
      return {
        id,
        name: readString(provider, 'name') || id,
        source: isNonEmptyString(readString(provider, 'integrationID'))
          ? 'builtin'
          : 'config',
        npm: readString(provider, 'package'),
        api: readString(settings, 'baseURL'),
        models: Object.fromEntries(
          (modelsByProvider.get(id) ?? []).map((model) => [
            readString(model, 'id'),
            providerModelDefinition(model)
          ])
        )
      };
    }),
    connected: snapshot.providers.flatMap((provider) => {
      const id = readString(provider, 'id');
      const integration = findProviderIntegration(snapshot, id);
      return id && readArray(integration?.connections).length > 0 ? [id] : [];
    })
  };
}

export function providerAuthPayload(snapshot: ProviderSnapshot): JsonRecord {
  return Object.fromEntries(
    snapshot.providers.flatMap((provider) => {
      const providerID = readString(provider, 'id');
      // V2 creates integrations for custom providers too, so only built-in
      // providers (those with an integrationID) may expose auth methods here.
      if (!isNonEmptyString(readString(provider, 'integrationID'))) {
        return [];
      }
      const integration = findProviderIntegration(snapshot, providerID);
      if (!providerID || !integration) return [];
      const methods = readProviderAuthMethods(integration).flatMap((method) => {
        if (method.type === 'key') {
          return [
            {
              type: 'api',
              label: readString(method, 'label') || 'API key',
              prompts: authPrompts(method),
              fields: isV2FormFields(method.form) ? method.form : []
            }
          ];
        }
        if (method.type === 'oauth') {
          return [
            {
              type: 'oauth',
              label: readString(method, 'label') || 'OAuth',
              prompts: authPrompts(method),
              fields: isV2FormFields(method.form) ? method.form : []
            }
          ];
        }
        return [];
      });
      return methods.length > 0 ? [[providerID, methods]] : [];
    })
  );
}

export function connectionEntries(snapshot: ProviderSnapshot): JsonRecord[] {
  return snapshot.providers.flatMap((provider) => {
    const providerID = readString(provider, 'id');
    const integration = findProviderIntegration(snapshot, providerID);
    return readArray(integration?.connections).flatMap((value) => {
      const connection = readRecord(value);
      if (connection?.type !== 'credential') return [];
      return [
        {
          id: providerID,
          label: readString(provider, 'name') || providerID,
          type: readString(connection, 'method') === 'oauth' ? 'oauth' : 'api'
        }
      ];
    });
  });
}

export function findProviderIntegration(
  snapshot: ProviderSnapshot,
  providerID: string
): JsonRecord | undefined {
  const provider = snapshot.providers.find((item) => readString(item, 'id') === providerID);
  // 原生凭据归属为 integrationID ?? provider.id；canonical 只继承目录默认值，
  // 不能借此选择其他供应商的凭据。
  const integrationID = readString(provider, 'integrationID') || providerID;
  return snapshot.integrations.find((integration) => readString(integration, 'id') === integrationID);
}

export function readIntegrationMethods(integration: JsonRecord): JsonRecord[] {
  return readRecords(integration.methods);
}

export function readProviderAuthMethods(integration: JsonRecord): JsonRecord[] {
  return readIntegrationMethods(integration).filter(
    (method) => method.type === 'key' || method.type === 'oauth'
  );
}

function groupModels(models: JsonRecord[]): Map<string, JsonRecord[]> {
  const result = new Map<string, JsonRecord[]>();
  for (const model of models) {
    const providerID = readString(model, 'providerID');
    if (!providerID) continue;
    const list = result.get(providerID) ?? [];
    list.push(model);
    result.set(providerID, list);
  }
  return result;
}

function providerModelDefinition(model: JsonRecord): JsonRecord {
  // 这里是宿主目录数据，不是最终 Webview 草稿；为 modelConfigToDraft 保留原生
  // 覆盖层、全部价格档位和未知元数据，避免提前转成 V1 丢失 settings/body 与思考能力。
  return {
    ...model,
    name: readString(model, 'name') || readString(model, 'id')
  };
}

export function normalizeModelEntry(model: JsonRecord): JsonRecord {
  const providerID = readString(model, 'providerID');
  const id = readString(model, 'id');
  const compatibility = readNestedRecord(model, 'compatibility');
  const reasoning = readNestedRecord(readNestedRecord(model, 'capabilities'), 'reasoning');
  return {
    name: `${providerID}/${id}`,
    providerID,
    variants: readArray(model.variants).flatMap((variant) => {
      const variantID = readString(variant, 'id');
      return variantID ? [variantID] : [];
    }),
    supportsThinking:
      typeof reasoning?.supported === 'boolean'
        ? reasoning.supported
        : readString(compatibility, 'reasoningField').length > 0 ||
          readArray(model.variants).length > 0,
    contextWindow: readFinite(readNestedRecord(model, 'limit')?.context)
  };
}

function authPrompts(method: JsonRecord): JsonRecord[] {
  return readArray(method.form).flatMap((value) => {
    const field = readRecord(value);
    const key = readString(field, 'key');
    if (
      !field ||
      !key ||
      field.type === 'external' ||
      field.type === 'boolean' ||
      field.hidden === true
    ) {
      return [];
    }
    const options = readArray(field.options).flatMap((value) => {
      const option = readRecord(value);
      if (!option) return [];
      const optionValue = readString(option, 'value');
      return optionValue
        ? [
            {
              label: readString(option, 'label') || optionValue,
              value: optionValue,
              ...(isNonEmptyString(option.description) ? { hint: option.description } : {})
            }
          ]
        : [];
    });
    const when = readArray(field.when)[0];
    return [
      {
        type: options.length > 0 ? 'select' : 'text',
        key,
        message: readString(field, 'description') || readString(field, 'title') || key,
        ...(isNonEmptyString(field.placeholder) ? { placeholder: field.placeholder } : {}),
        ...(options.length > 0 ? { options } : {}),
        ...(isRecord(when)
          ? {
              when: {
                key: readString(when, 'key'),
                op: readString(when, 'op'),
                value: when.value
              }
            }
          : {})
      }
    ];
  });
}
