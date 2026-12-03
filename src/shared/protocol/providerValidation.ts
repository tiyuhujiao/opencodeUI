import { isV2FormAnswer, isV2FormFields } from '../opencodeV2Form';
import type { V2FormAnswer } from '../opencodeV2Form';
import type { ProviderSettingsAuthPrompt, ProviderSettingsAuthPromptWhen, ProviderSettingsCatalogEntry, ProviderSettingsCatalogModel, ProviderSettingsDraft, ProviderSettingsHeader, ProviderSettingsModelDraft, ProviderSettingsScope, ProviderSettingsSnapshot } from './providers';
import { isBoundedString, isNonEmptyString, isNonNegativeInteger, isObject, isStringArray } from './validationUtils';

export function isProviderSettingsScope(value: unknown): value is ProviderSettingsScope {
  return value === 'workspace' || value === 'global';
}

export function isProviderSettingsAuthPromptWhen(value: unknown): value is ProviderSettingsAuthPromptWhen {
  return isObject(value)
    && isBoundedString(value.key, 256)
    && (value.op === 'eq' || value.op === 'neq')
    && isBoundedString(value.value, 2048);
}

export function isProviderAuthAnswer(value: unknown): value is V2FormAnswer {
  return isV2FormAnswer(value) && Object.entries(value).length <= 50
    && Object.entries(value).every(([key, entry]) => key.length <= 256
      && (typeof entry === 'string' ? entry.length <= 16_384
        : Array.isArray(entry) ? entry.length <= 100 && entry.reduce((length, item) => length + item.length, 0) <= 16_384
          : true));
}

export function isProviderSettingsAuthPrompt(value: unknown): value is ProviderSettingsAuthPrompt {
  if (
    !isObject(value)
    || (value.type !== 'text' && value.type !== 'select')
    || !isBoundedString(value.key, 256)
    || !isBoundedString(value.message, 4096)
    || (value.when !== undefined && !isProviderSettingsAuthPromptWhen(value.when))
  ) {
    return false;
  }
  if (value.type === 'text') {
    return value.placeholder === undefined || isBoundedString(value.placeholder, 4096);
  }
  return Array.isArray(value.options)
    && value.options.length <= 100
    && value.options.every((option) => isObject(option)
      && isBoundedString(option.label, 2048)
      && isBoundedString(option.value, 2048)
      && (option.hint === undefined || isBoundedString(option.hint, 2048)));
}

export function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

export function isProviderSettingsHeader(value: unknown): value is ProviderSettingsHeader {
  return isObject(value)
    && isBoundedString(value.name, 512)
    && isBoundedString(value.value, 16_384)
    && typeof value.hasStoredValue === 'boolean';
}

export function isProviderSettingsHeaders(value: unknown): value is ProviderSettingsHeader[] {
  return Array.isArray(value)
    && value.length <= 100
    && value.every(isProviderSettingsHeader);
}

export function isProviderSettingsCostTiersJson(value: unknown, tieredOnly = true): value is string {
  if (!isBoundedString(value, 200_000)) return false;
  try {
    const tiers: unknown = JSON.parse(value);
    return Array.isArray(tiers) && tiers.every((tier) => {
      if (!isObject(tier) || Array.isArray(tier)) return false;
      for (const key of ['input', 'output'] as const) {
        if (tier[key] !== undefined && (typeof tier[key] !== 'number' || !Number.isFinite(tier[key]) || tier[key] < 0)) return false;
      }
      const cache = tier.cache;
      if (cache !== undefined && (!isObject(cache) || Array.isArray(cache) || ['read', 'write'].some((key) => {
        const cost = cache[key];
        return cost !== undefined && (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0);
      }))) return false;
      return tier.tier === undefined ? !tieredOnly : (isObject(tier.tier) && !Array.isArray(tier.tier)
        && tier.tier.type === 'context' && typeof tier.tier.size === 'number'
        && Number.isSafeInteger(tier.tier.size) && tier.tier.size > 0);
    }) && isFiniteProviderSettingsJson(tiers);
  } catch {
    return false;
  }
}

export function isFiniteProviderSettingsJson(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isFiniteProviderSettingsJson);
  return !isObject(value) || Object.entries(value).every(([key, child]) =>
    !['__proto__', 'constructor', 'prototype'].includes(key) && isFiniteProviderSettingsJson(child));
}

export function isProviderSettingsJsonObject(value: unknown): value is string {
  if (!isBoundedString(value, 200_000)) return false;
  try {
    const parsed: unknown = JSON.parse(value.trim() || '{}');
    return isObject(parsed) && !Array.isArray(parsed) && isFiniteProviderSettingsJson(parsed);
  } catch {
    return false;
  }
}

export function isProviderSettingsModelDraft(value: unknown): value is ProviderSettingsModelDraft {
  if (!isObject(value)) {
    return false;
  }

  if ((value.originalId !== undefined && value.originalId !== null && !isBoundedString(value.originalId, 512))
    || (value.nativeJson !== undefined && !isProviderSettingsJsonObject(value.nativeJson))) {
    return false;
  }

  for (const key of ['id', 'apiModelId', 'name', 'description', 'api', 'npm', 'family', 'releaseDate', 'optionsJson', 'variantsJson', 'extrasJson'] as const) {
    if (!isBoundedString(value[key], key.endsWith('Json') ? 200_000 : 2048)) {
      return false;
    }
  }

  if (!['optionsJson', 'variantsJson', 'extrasJson'].every((key) => isProviderSettingsJsonObject(value[key]))) return false;

  if (!['', 'alpha', 'beta', 'deprecated', 'active'].includes(String(value.status))) {
    return false;
  }

  for (const key of ['experimental', 'attachment', 'reasoning', 'temperature', 'toolCall'] as const) {
    if (value[key] !== null && typeof value[key] !== 'boolean') {
      return false;
    }
  }

  if (
    value.interleaved !== null
    && typeof value.interleaved !== 'boolean'
    && !isBoundedString(value.interleaved, 512)
    && !(isObject(value.interleaved) && isBoundedString(value.interleaved.field, 512))
  ) {
    return false;
  }

  if (!isObject(value.limit) || !isObject(value.cost) || !isObject(value.modalities)) {
    return false;
  }

  for (const key of ['context', 'input', 'output'] as const) {
    if (!isNullableFiniteNumber(value.limit[key]) || (typeof value.limit[key] === 'number' && value.limit[key] < 0)) {
      return false;
    }
  }
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) {
    if (!isNullableFiniteNumber(value.cost[key]) || (typeof value.cost[key] === 'number' && value.cost[key] < 0)) {
      return false;
    }
  }
  if (value.cost.tiersJson !== undefined && !isProviderSettingsCostTiersJson(value.cost.tiersJson)) {
    return false;
  }
  if (!isObject(value.cost.contextOver200k)) {
    return false;
  }
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) {
    if (!isNullableFiniteNumber(value.cost.contextOver200k[key]) || (typeof value.cost.contextOver200k[key] === 'number' && value.cost.contextOver200k[key] < 0)) {
      return false;
    }
  }

  const modalitySet = new Set(['text', 'audio', 'image', 'video', 'pdf']);
  for (const key of ['input', 'output'] as const) {
    const list = value.modalities[key];
    if (list !== null && (!Array.isArray(list) || list.length > 5 || !list.every((item) => typeof item === 'string' && modalitySet.has(item)))) {
      return false;
    }
  }

  return isProviderSettingsHeaders(value.headers);
}

export function isProviderSettingsDraft(value: unknown): value is ProviderSettingsDraft {
  if (!isObject(value)) {
    return false;
  }
  if (value.originalId !== null && !isBoundedString(value.originalId, 256)) {
    return false;
  }

  for (const key of ['id', 'configId', 'name', 'api', 'npm', 'baseURL', 'enterpriseUrl'] as const) {
    if (!isBoundedString(value[key], 4096)) {
      return false;
    }
  }
  if (!isProviderSettingsJsonObject(value.optionExtrasJson) || !isProviderSettingsJsonObject(value.providerExtrasJson)
    || (value.nativeJson !== undefined && !isProviderSettingsJsonObject(value.nativeJson))) {
    return false;
  }
  if (typeof value.custom !== 'boolean' || !isStringArray(value.env) || !isStringArray(value.whitelist) || !isStringArray(value.blacklist)) {
    return false;
  }
  if (value.setCacheKey !== null && typeof value.setCacheKey !== 'boolean') {
    return false;
  }
  for (const key of ['timeout', 'headerTimeout'] as const) {
    const candidate = value[key];
    if (candidate !== null && candidate !== false && (typeof candidate !== 'number' || !Number.isFinite(candidate))) {
      return false;
    }
  }
  if (!isNullableFiniteNumber(value.chunkTimeout) || !isProviderSettingsHeaders(value.headers)) {
    return false;
  }

  if (!isObject(value.credential)) {
    return false;
  }
  if (!['store', 'env', 'config', 'none'].includes(String(value.credential.mode))) {
    return false;
  }
  if (!['store', 'env', 'config', 'none'].includes(String(value.credential.initialMode))) {
    return false;
  }
  if (
    !isBoundedString(value.credential.value, 32_768)
    || !isBoundedString(value.credential.env, 512)
    || typeof value.credential.hasConfigValue !== 'boolean'
    || typeof value.credential.hasStoreValue !== 'boolean'
    || typeof value.credential.connected !== 'boolean'
  ) {
    return false;
  }

  return Array.isArray(value.models)
    && value.models.length <= 200
    && value.models.every(isProviderSettingsModelDraft);
}

export function isProviderSettingsCatalogEntry(value: unknown): value is ProviderSettingsCatalogEntry {
  return isObject(value)
    && isNonEmptyString(value.id)
    && isBoundedString(value.label, 2048)
    && isBoundedString(value.source, 128)
    && isBoundedString(value.api, 4096)
    && isBoundedString(value.npm, 4096)
    && typeof value.builtIn === 'boolean'
    && typeof value.connected === 'boolean'
    && typeof value.credentialStored === 'boolean'
    && (value.credentialType === null || value.credentialType === 'api' || value.credentialType === 'oauth')
    && typeof value.configuredInScope === 'boolean'
    && isStringArray(value.env, 100, 512)
    && isNonNegativeInteger(value.modelCount)
    && Array.isArray(value.authMethods)
    && value.authMethods.length <= 20
    && value.authMethods.every((method) => isObject(method)
      && (method.type === 'api' || method.type === 'oauth')
      && isBoundedString(method.label, 2048)
      && Array.isArray(method.prompts)
      && method.prompts.length <= 50
      && method.prompts.every(isProviderSettingsAuthPrompt)
      && (method.fields === undefined || isV2FormFields(method.fields)));
}

export function isProviderSettingsCatalogModel(value: unknown): value is ProviderSettingsCatalogModel {
  return isProviderSettingsModelDraft(value);
}

export function isProviderSettingsSourceId(value: unknown): value is string {
  return isNonEmptyString(value) && isBoundedString(value, 128) && !value.includes('\0');
}

export function isProviderSettingsSnapshot(value: unknown): value is ProviderSettingsSnapshot {
  return isObject(value)
    && isProviderSettingsScope(value.scope)
    && isBoundedString(value.path, 16_384)
    && typeof value.exists === 'boolean'
    && isBoundedString(value.revision, 256)
    && typeof value.workspaceAvailable === 'boolean'
    && (value.customConfigPath === undefined || isBoundedString(value.customConfigPath, 16_384))
    && (value.sourceId === undefined || isProviderSettingsSourceId(value.sourceId))
    && (value.sources === undefined || (Array.isArray(value.sources) && value.sources.length <= 128
      && value.sources.every((source) => isObject(source) && isProviderSettingsSourceId(source.id)
        && isBoundedString(source.path, 16_384) && Array.isArray(source.providerIds)
        && source.providerIds.length <= 1000 && source.providerIds.every((id) => isBoundedString(id, 512)))))
    && Array.isArray(value.catalog)
    && value.catalog.length <= 1000
    && value.catalog.every(isProviderSettingsCatalogEntry)
    && Array.isArray(value.configured)
    && value.configured.length <= 500
    && value.configured.every(isProviderSettingsDraft);
}
