import type {
  ProviderSettingsCatalogEntry,
  ProviderSettingsDraft,
  ProviderSettingsModelDraft,
  ProviderUpstreamModel
} from '../../src/shared/protocol'

export type EditableJsonObject = Record<string, unknown>

export type ModelThinkingAvailability = {
  available: boolean
  source: 'metadata' | 'variants' | 'metadata-and-variants' | 'none'
  activeLevelCount: number
  metadata: boolean | null
  metadataConflict: boolean
}

const THINKING_OPTION_KEYS = [
  'reasoningEffort',
  'reasoningSummary',
  'reasoning',
  'thinking',
  'thinkingBudget',
  'thinkingConfig',
  'reasoning_effort'
] as const

const THINKING_DEPTH_ORDER = new Map(
  ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((option, index) => [option, index])
)

const OPENAI_SERVICE_TIER_ADAPTER = /^(?:aisdk:)?@ai-sdk\/openai$/
const NATIVE_OPENAI_ADAPTER = /^@opencode\/ai\/providers\/openai(?:-(?:chat|responses)|\/(?:chat|responses))?$/
const REDACTED_SECRET_KEY = /(?:authorization|api[-_]?key|token|cookie|secret|password|credential)/i
const OPENAI_SERVICE_TIER_MODEL_PATTERN = /^(?:gpt-\d|chatgpt-|o\d(?:-|$))/i

export function createEmptyProviderModelDraft(id = ''): ProviderSettingsModelDraft {
  return {
    id,
    ...{ originalId: null },
    apiModelId: '',
    name: id,
    description: '',
    api: '',
    npm: '',
    family: '',
    releaseDate: '',
    status: '',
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
        cacheWrite: null
      }
    },
    modalities: { input: null, output: null },
    headers: [],
    optionsJson: '{}',
    variantsJson: '{}',
    extrasJson: '{}'
  }
}

export function createEmptyProviderDraft(): ProviderSettingsDraft {
  return {
    originalId: null,
    id: '',
    configId: '',
    custom: true,
    name: '',
    api: '',
    npm: '@ai-sdk/openai-compatible',
    env: [],
    whitelist: [],
    blacklist: [],
    baseURL: '',
    enterpriseUrl: '',
    setCacheKey: null,
    timeout: null,
    headerTimeout: null,
    chunkTimeout: null,
    headers: [],
    credential: {
      mode: 'store',
      initialMode: 'none',
      value: '',
      env: '',
      hasConfigValue: false,
      hasStoreValue: false,
      connected: false
    },
    optionExtrasJson: '{}',
    providerExtrasJson: '{}',
    models: []
  }
}

export function providerDraftFromCatalog(entry: ProviderSettingsCatalogEntry): ProviderSettingsDraft {
  return {
    ...createEmptyProviderDraft(),
    id: entry.id,
    custom: !entry.builtIn,
    name: entry.label === entry.id ? '' : entry.label,
    api: entry.api,
    npm: entry.npm,
    env: [...entry.env],
    credential: {
      mode: entry.credentialStored ? 'store' : 'none',
      initialMode: entry.credentialStored ? 'store' : 'none',
      value: '',
      env: entry.env[0] ?? '',
      hasConfigValue: false,
      hasStoreValue: entry.credentialStored,
      connected: entry.connected
    }
  }
}

export function cloneProviderDraft(draft: ProviderSettingsDraft): ProviderSettingsDraft {
  return JSON.parse(JSON.stringify(draft)) as ProviderSettingsDraft
}

export function duplicateProviderModelDraft(
  model: ProviderSettingsModelDraft,
  models: ProviderSettingsModelDraft[]
): ProviderSettingsModelDraft {
  const copy = JSON.parse(JSON.stringify(model)) as ProviderSettingsModelDraft & { originalId?: string | null }
  copy.originalId = null
  const baseId = model.id.trim() || 'model'
  const ids = new Set(models.map((entry) => entry.id))
  let id = `${baseId}-copy`
  let index = 2
  while (ids.has(id)) {
    id = `${baseId}-copy-${String(index)}`
    index += 1
  }
  copy.id = id
  copy.name = model.name.trim() ? `${model.name} copy` : id
  // 脱敏后的空值只引用来源模型的凭据，不能自动继承给新 ID。
  copy.headers = copy.headers.filter((header) => !(header.hasStoredValue && !header.value))
    .map((header) => ({ ...header, hasStoredValue: false }))
  for (const key of ['optionsJson', 'extrasJson'] as const) {
    const parsed = parseEditableJsonObject(copy[key])
    if (parsed) copy[key] = formatEditableJsonObject(stripCopiedRedactedSecrets(parsed))
  }
  const variants = parseEditableVariantEntries(copy.variantsJson)
  if (variants) copy.variantsJson = formatVariantEntries(copy.variantsJson, variants.map(([key, value]) => [key,
    isEditableJsonObject(value) ? stripCopiedRedactedSecrets(value) : value]))
  const native = copy as ProviderSettingsModelDraft & { nativeJson?: string }
  if (native.nativeJson) {
    const parsed = parseEditableJsonObject(native.nativeJson)
    if (parsed) native.nativeJson = formatEditableJsonObject(stripCopiedRedactedSecrets(parsed))
  }
  return copy
}

export function providerModelDraftFromUpstream(model: ProviderUpstreamModel): ProviderSettingsModelDraft {
  const draft = createEmptyProviderModelDraft(model.id)
  draft.name = model.name || model.id
  draft.description = model.description
  draft.limit.context = model.contextWindow
  draft.limit.output = model.maxOutputTokens
  return draft
}

export function defaultUpstreamModelsEndpoint(baseURL: string): string {
  try {
    const url = new URL(baseURL.trim())
    url.search = ''
    url.hash = ''
    if (!url.pathname.toLowerCase().endsWith('/models')) {
      url.pathname = `${url.pathname.replace(/\/+$/, '')}/models`
    }
    return url.toString()
  } catch {
    return baseURL.trim()
  }
}

export function linesToList(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function listToLines(value: string[]): string {
  return value.join('\n')
}

export function parseEditableJsonObject(value: string): EditableJsonObject | null {
  try {
    const parsed = JSON.parse(value.trim() || '{}') as unknown
    return isEditableJsonObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function formatEditableJsonObject(value: EditableJsonObject): string {
  return JSON.stringify(value, null, 2)
}

export function setEditableJsonProperty(
  source: string,
  key: string,
  value: unknown | undefined
): string | null {
  const object = parseEditableJsonObject(source)
  if (!object) {
    return null
  }
  return formatEditableJsonObject(setObjectProperty(object, key, value))
}

export function setNestedEditableJsonProperty(
  source: string,
  parentKey: string,
  key: string,
  value: unknown | undefined
): string | null {
  const object = parseEditableJsonObject(source)
  const child = object && isEditableJsonObject(object[parentKey]) ? object[parentKey] : null
  if (!object || !child) {
    return null
  }
  return formatEditableJsonObject(setObjectProperty(object, parentKey, setObjectProperty(child, key, value)))
}

export function parseEditableVariantEntries(source: string): Array<[string, unknown]> | null {
  try {
    const parsed: unknown = JSON.parse(source.trim() || '{}')
    if (isEditableJsonObject(parsed)) return Object.entries(parsed)
    if (!Array.isArray(parsed)) return null
    const ids = new Set<string>()
    const entries: Array<[string, unknown]> = []
    for (const entry of parsed) {
      if (!isEditableJsonObject(entry) || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id)) return null
      ids.add(entry.id)
      entries.push([entry.id, entry])
    }
    return entries
  } catch {
    return null
  }
}

function formatVariantEntries(source: string, entries: Array<[string, unknown]>): string {
  return JSON.stringify(source.trim().startsWith('[')
    ? entries.map(([id, value]) => ({ ...(isEditableJsonObject(value) ? value : {}), id }))
    : Object.fromEntries(entries), null, 2)
}

export function addEditableJsonEntry(source: string, key: string, value: EditableJsonObject = {}): string | null {
  const entries = parseEditableVariantEntries(source)
  if (!entries || !key || entries.some(([id]) => id === key)) return null
  return formatVariantEntries(source, [...entries, [key, value]])
}

export function renameEditableJsonEntry(source: string, currentKey: string, nextKey: string): string | null {
  const entries = parseEditableVariantEntries(source)
  const trimmed = nextKey.trim()
  if (!entries || !entries.some(([id]) => id === currentKey) || !trimmed
    || (trimmed !== currentKey && entries.some(([id]) => id === trimmed))) return null
  return formatVariantEntries(source, entries.map(([id, value]) => [id === currentKey ? trimmed : id, value]))
}

export function renameThinkingLevelEntry(source: string, currentKey: string, nextKey: string): string | null {
  const currentValue = parseEditableVariantEntries(source)?.find(([id]) => id === currentKey)?.[1]
  const renamed = renameEditableJsonEntry(source, currentKey, nextKey)
  if (!renamed || !isEditableJsonObject(currentValue)) return renamed
  const effort = thinkingEffortFromLevelId(nextKey)
  if (!effort || getRequestOptionValue(currentValue, 'reasoningEffort') === undefined) return renamed

  return setVariantRequestOption(renamed, nextKey.trim(), 'reasoningEffort', effort) ?? renamed
}

export function removeEditableJsonEntry(source: string, key: string): string | null {
  const entries = parseEditableVariantEntries(source)
  if (!entries || !entries.some(([id]) => id === key)) return null
  return formatVariantEntries(source, entries.filter(([id]) => id !== key))
}

export function nextEditableJsonKey(source: string, base: string): string {
  const ids = new Set(parseEditableVariantEntries(source)?.map(([id]) => id) ?? [])
  if (!ids.has(base)) return base
  let index = 2
  while (ids.has(`${base}-${String(index)}`)) index += 1
  return `${base}-${String(index)}`
}

export function getModelThinkingAvailability(
  model: Pick<ProviderSettingsModelDraft, 'reasoning' | 'variantsJson'>
): ModelThinkingAvailability {
  const variants = parseEditableVariantEntries(model.variantsJson)
  const activeLevelCount = variants ? variants.filter(([, value]) => isReasoningVariant(value)).length : 0
  const fromMetadata = model.reasoning === true
  const fromVariants = activeLevelCount > 0
  const source = fromMetadata && fromVariants
    ? 'metadata-and-variants'
    : fromVariants
      ? 'variants'
      : fromMetadata
        ? 'metadata'
        : 'none'

  return {
    available: fromMetadata || fromVariants,
    source,
    activeLevelCount,
    metadata: model.reasoning,
    metadataConflict: model.reasoning === false && fromVariants
  }
}

export function getOrderedThinkingVariantEntries(source: string): Array<[string, unknown]> | null {
  const variants = parseEditableVariantEntries(source)
  if (!variants) return null

  return variants
    .map(([id, value], index) => ({ id, value, index, rank: thinkingVariantRank(id, value) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ id, value }) => [id, value])
}

export function supportsOpenAiServiceTier(
  model: Pick<ProviderSettingsModelDraft, 'id' | 'apiModelId' | 'name' | 'family' | 'npm'>,
  providerNpm: string
): boolean {
  const effectiveAdapter = model.npm.trim() || providerNpm.trim()
  if (!OPENAI_SERVICE_TIER_ADAPTER.test(effectiveAdapter) && !NATIVE_OPENAI_ADAPTER.test(effectiveAdapter)) {
    return false
  }

  if (model.family.trim().toLowerCase() === 'gpt') {
    return true
  }

  return [model.id, model.apiModelId, model.name].some((value) => {
    const normalized = value.trim().toLowerCase().replace(/^openai[/:]/, '')
    return OPENAI_SERVICE_TIER_MODEL_PATTERN.test(normalized)
  })
}

export function isNativeRequestOverlay(value: EditableJsonObject): boolean {
  return ['settings', 'headers', 'body'].some((key) => hasOwn(value, key))
}

export function usesNativeModelVariants(model: Pick<ProviderSettingsModelDraft, 'npm' | 'cost' | 'variantsJson'> & { nativeJson?: string }, providerNpm: string): boolean {
  const variants = parseEditableVariantEntries(model.variantsJson)
  return model.nativeJson !== undefined
    || model.variantsJson.trim().startsWith('[')
    || Boolean(variants && variants.some(([, value]) => isEditableJsonObject(value) && isNativeRequestOverlay(value)))
    || getNativeCostTiersJson(model.cost) !== undefined
    || /^(?:@opencode\/ai\/providers\/|aisdk:)/.test(model.npm.trim() || providerNpm.trim())
}

export function getNativeCostTiersJson(cost: ProviderSettingsModelDraft['cost']): string | undefined {
  return (cost as ProviderSettingsModelDraft['cost'] & { tiersJson?: string }).tiersJson
}

const REQUEST_BODY_PATHS: Record<string, string[][]> = {
  reasoningEffort: [['reasoning_effort'], ['reasoning', 'effort']],
  reasoningSummary: [['reasoning', 'summary']],
  textVerbosity: [['text', 'verbosity']],
  serviceTier: [['service_tier']],
  promptCacheKey: [['prompt_cache_key']]
}

function requestOptionPath(object: EditableJsonObject, key: string): string[] {
  const aliases = REQUEST_BODY_PATHS[key] ?? [[key]]
  if (!isNativeRequestOverlay(object)) {
    return [[key], ...aliases].find((path) => hasObjectPath(object, path)) ?? [key]
  }
  // 原生 body 在 settings 之后覆盖；已有请求字段时直接编辑实际生效的字段。
  const bodyPath = [...aliases, [key]].find((path) => hasObjectPath(object, ['body', ...path]))
  if (bodyPath) return ['body', ...bodyPath]
  const settingsPath = [[key], ...aliases].find((path) => hasObjectPath(object, ['settings', ...path]))
  return ['settings', ...(settingsPath ?? [key])]
}

export function getRequestOptionValue(object: EditableJsonObject, key: string): unknown {
  return readObjectPath(object, requestOptionPath(object, key))
}

export function setRequestOption(source: string, key: string, value: unknown | undefined): string | null {
  const object = parseEditableJsonObject(source)
  if (!object || (key === 'disabled' && isNativeRequestOverlay(object))) return null
  const updated = setObjectPath(object, requestOptionPath(object, key), value)
  return updated ? formatEditableJsonObject(updated) : null
}

export function modelRequestOptionsJson(model: Pick<ProviderSettingsModelDraft, 'optionsJson' | 'nativeJson'>): string {
  const settings = parseEditableJsonObject(model.optionsJson)
  const metadata = model.nativeJson === undefined ? null : parseEditableJsonObject(model.nativeJson)
  if (!settings || !metadata) return model.optionsJson
  return formatEditableJsonObject({ settings, ...(isEditableJsonObject(metadata.body) ? { body: metadata.body } : {}) })
}

export function updateModelRequestOptions(
  model: ProviderSettingsModelDraft,
  value: string
): ProviderSettingsModelDraft | null {
  if (model.nativeJson === undefined) return { ...model, optionsJson: value }
  const overlay = parseEditableJsonObject(value)
  const metadata = parseEditableJsonObject(model.nativeJson)
  if (!overlay || !metadata || !isEditableJsonObject(overlay.settings)) return null
  const nextMetadata = { ...metadata }
  if (isEditableJsonObject(overlay.body)) nextMetadata.body = overlay.body
  else delete nextMetadata.body
  return { ...model, optionsJson: formatEditableJsonObject(overlay.settings), nativeJson: formatEditableJsonObject(nextMetadata) }
}

export function replaceProviderVariant(source: string, id: string, value: EditableJsonObject): string | null {
  const entries = parseEditableVariantEntries(source)
  if (!entries || !entries.some(([key]) => key === id)) return null
  return formatVariantEntries(source, entries.map(([key, current]) => [key, key === id ? value : current]))
}

export function setVariantRequestOption(source: string, id: string, key: string, value: unknown | undefined): string | null {
  const variant = parseEditableVariantEntries(source)?.find(([key]) => key === id)?.[1]
  if (!isEditableJsonObject(variant) || (key === 'disabled' && source.trim().startsWith('['))) return null
  const updated = setRequestOption(formatEditableJsonObject(variant), key, value)
  const parsed = updated === null ? null : parseEditableJsonObject(updated)
  return parsed ? replaceProviderVariant(source, id, parsed) : null
}

export function addProviderVariant(source: string, id: string, native: boolean, thinking = false): string | null {
  const settings = thinking ? { reasoningEffort: thinkingEffortFromLevelId(id) ?? 'medium' } : {}
  return addEditableJsonEntry(source, id, native || source.trim().startsWith('[') ? { settings } : settings)
}

export function duplicateProviderVariant(source: string, id: string): string | null {
  const variant = parseEditableVariantEntries(source)?.find(([key]) => key === id)?.[1]
  if (!isEditableJsonObject(variant)) return null
  return addEditableJsonEntry(source, nextEditableJsonKey(source, `${id}-copy`), stripCopiedRedactedSecrets(variant))
}

function stripCopiedRedactedSecrets(object: EditableJsonObject): EditableJsonObject {
  return Object.fromEntries(Object.entries(object)
    .filter(([key, value]) => !(value === '' && REDACTED_SECRET_KEY.test(key)))
    .map(([key, value]) => [key, isEditableJsonObject(value)
      ? stripCopiedRedactedSecrets(value)
      : Array.isArray(value)
        ? value.map((item) => isEditableJsonObject(item) ? stripCopiedRedactedSecrets(item) : item)
        : value]))
}

function hasObjectPath(object: EditableJsonObject, path: string[]): boolean {
  const [key, ...rest] = path
  return hasOwn(object, key) && (rest.length === 0 || (isEditableJsonObject(object[key]) && hasObjectPath(object[key], rest)))
}

function readObjectPath(object: EditableJsonObject, path: string[]): unknown {
  const [key, ...rest] = path
  return rest.length === 0 ? object[key] : isEditableJsonObject(object[key]) ? readObjectPath(object[key], rest) : undefined
}

function setObjectPath(object: EditableJsonObject, path: string[], value: unknown | undefined): EditableJsonObject | null {
  const [key, ...rest] = path
  if (rest.length === 0) return setObjectProperty(object, key, value)
  if (hasOwn(object, key) && !isEditableJsonObject(object[key])) return null
  if (!hasOwn(object, key) && value === undefined) return object
  const child = setObjectPath(isEditableJsonObject(object[key]) ? object[key] : {}, rest, value)
  return child ? setObjectProperty(object, key, child) : null
}

// 也跟踪尚未失焦提交的本地编辑，包括修改后又撤回的情况。
export function createProviderFormGuard() {
  let generation = 0
  return {
    edited: () => { generation += 1 },
    capture: () => generation,
    accepts: (requestGeneration: number) => requestGeneration === generation
  }
}

function setObjectProperty(object: EditableJsonObject, key: string, value: unknown | undefined): EditableJsonObject {
  const entries = Object.entries(object)
  if (value === undefined) {
    return Object.fromEntries(entries.filter(([entryKey]) => entryKey !== key))
  }
  if (hasOwn(object, key)) {
    return Object.fromEntries(entries.map(([entryKey, entryValue]) => [entryKey, entryKey === key ? value : entryValue]))
  }
  return Object.fromEntries([...entries, [key, value]])
}

function isEditableJsonObject(value: unknown): value is EditableJsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isReasoningVariant(value: unknown): boolean {
  if (!isEditableJsonObject(value) || value.disabled === true) return false
  return THINKING_OPTION_KEYS.some((key) => hasMeaningfulThinkingValue(getRequestOptionValue(value, key)))
}

function hasMeaningfulThinkingValue(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.trim().length > 0
  }
  if (typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0
  }
  if (Array.isArray(value)) {
    return value.length > 0
  }
  return isEditableJsonObject(value) && Object.keys(value).length > 0
}

function thinkingVariantRank(id: string, value: unknown): number {
  const options = isEditableJsonObject(value) ? value : null
  const rawEffort = options ? getRequestOptionValue(options, 'reasoningEffort') : undefined
  const effort = typeof rawEffort === 'string' ? rawEffort.trim().toLowerCase() : ''
  return THINKING_DEPTH_ORDER.get(effort)
    ?? THINKING_DEPTH_ORDER.get(thinkingEffortFromLevelId(id) ?? '')
    ?? Number.MAX_SAFE_INTEGER
}

function thinkingEffortFromLevelId(id: string): string | null {
  const normalizedId = id.trim().toLowerCase()
  const idDepth = normalizedId.split(/[-_.:/]/, 1)[0]
  if (THINKING_DEPTH_ORDER.has(normalizedId)) {
    return normalizedId
  }
  return THINKING_DEPTH_ORDER.has(idDepth) ? idDepth : null
}

function hasOwn(object: EditableJsonObject, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key)
}
