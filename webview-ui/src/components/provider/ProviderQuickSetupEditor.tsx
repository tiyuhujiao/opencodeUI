import { useEffect, useId, useState } from 'react'
import { Brain, ChevronRight, CloudDownload, Copy, ListPlus, LoaderCircle, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { type ProviderSettingsCatalogEntry, type ProviderSettingsDraft, type ProviderSettingsModelDraft, type ProviderUpstreamModel } from '../../../../src/shared/protocol'
import { addProviderVariant, createEmptyProviderModelDraft, defaultUpstreamModelsEndpoint, duplicateProviderModelDraft, duplicateProviderVariant, getModelThinkingAvailability, getOrderedThinkingVariantEntries, getRequestOptionValue, isNativeRequestOverlay, nextEditableJsonKey, removeEditableJsonEntry, renameThinkingLevelEntry, replaceProviderVariant, setVariantRequestOption, supportsOpenAiServiceTier, usesNativeModelVariants } from '../../providerSettings'
import { useI18n } from '../../i18n'
import { FormField, FormGrid, FormSection, HeaderEditor, isJsonObject, NumberField, SERVICE_TIERS, type ConfirmState } from './ProviderEditorFields'
import { UpstreamModelPicker } from './ProviderAdvancedEditor'

const ADAPTER_PRESETS = [
  '@ai-sdk/openai-compatible',
  '@ai-sdk/openai',
  '@ai-sdk/anthropic',
  '@ai-sdk/google',
  '@ai-sdk/azure'
]

export function QuickSetupEditor({
  draft,
  catalog,
  originalModelIds,
  upstreamModels,
  loadingUpstream,
  upstreamError,
  onRequestUpstream,
  onChange,
  onManageModels,
  onAdvanced,
  onConfirm
}: {
  draft: ProviderSettingsDraft
  catalog?: ProviderSettingsCatalogEntry
  originalModelIds: ReadonlySet<string>
  upstreamModels: { endpoint: string; models: ProviderUpstreamModel[] } | null
  loadingUpstream: boolean
  upstreamError: string | null
  onRequestUpstream: (endpoint: string) => void
  onChange: (draft: ProviderSettingsDraft) => void
  onManageModels: () => void
  onAdvanced: () => void
  onConfirm: (state: ConfirmState, action: () => void) => void
}) {
  const { t } = useI18n()
  const [upstreamOpen, setUpstreamOpen] = useState(false)
  const adapterPreset = ADAPTER_PRESETS.includes(draft.npm) ? draft.npm : '__custom'
  const update = <K extends keyof ProviderSettingsDraft>(key: K, value: ProviderSettingsDraft[K]) =>
    onChange({ ...draft, [key]: value })
  const updateModel = (index: number, next: ProviderSettingsModelDraft) => {
    const models = [...draft.models]
    models[index] = next
    onChange({ ...draft, models })
  }
  const addModel = () => {
    const models = [...draft.models, createEmptyProviderModelDraft(nextQuickModelId(draft.models))]
    onChange({ ...draft, models })
  }
  const fetchUpstreamModels = () => {
    if (!draft.baseURL.trim() || loadingUpstream) {
      return
    }
    setUpstreamOpen(true)
    onRequestUpstream(defaultUpstreamModelsEndpoint(draft.baseURL))
  }
  const duplicateModel = (index: number) => {
    const source = draft.models[index]
    if (!source) {
      return
    }
    const copy = duplicateProviderModelDraft(source, draft.models)
    const models = [...draft.models]
    models.splice(index + 1, 0, copy)
    onChange({ ...draft, models })
  }
  const removeModel = (index: number) => {
    const model = draft.models[index]
    const remove = () => onChange({
      ...draft,
      models: draft.models.filter((_, modelIndex) => modelIndex !== index)
    })
    if (!model || !originalModelIds.has(model.id)) {
      remove()
      return
    }
    onConfirm(
      {
        title: `Remove ${model.name || model.id || 'model'}?`,
        detail: t('The model will be removed when the provider is saved.'),
        confirmLabel: t('Remove model'),
        danger: true
      },
      remove
    )
  }

  return (
    <div className="provider-settings__form provider-settings__quick-form">
      <FormSection title="Connection">
        <FormGrid>
          <FormField label="Provider ID">
            <input
              value={draft.id}
              disabled={Boolean(draft.originalId) || !draft.custom}
              onChange={(event) => update('id', event.target.value)}
              spellCheck={false}
            />
          </FormField>
          <FormField label="Display name">
            <input value={draft.name} onChange={(event) => update('name', event.target.value)} />
          </FormField>
          <FormField label="Adapter">
            <select
              value={adapterPreset}
              onChange={(event) => update('npm', event.target.value === '__custom' ? '' : event.target.value)}
            >
              {ADAPTER_PRESETS.map((adapter) => <option key={adapter} value={adapter}>{adapter}</option>)}
              <option value="__custom">{t('Custom package')}</option>
            </select>
          </FormField>
          {adapterPreset === '__custom' ? (
            <FormField label="npm package">
              <input value={draft.npm} onChange={(event) => update('npm', event.target.value)} spellCheck={false} />
            </FormField>
          ) : null}
          <FormField label="Base URL" wide>
            <input
              value={draft.baseURL}
              onChange={(event) => update('baseURL', event.target.value)}
              placeholder="https://api.example.com/v1"
              spellCheck={false}
            />
          </FormField>
          {!catalog?.builtIn ? (
            <FormField label="API key" wide>
              <input
                type="password"
                value={draft.credential.value}
                onChange={(event) => onChange({
                  ...draft,
                  credential: {
                    ...draft.credential,
                    mode: event.target.value ? 'store' : draft.credential.mode,
                    value: event.target.value
                  }
                })}
                placeholder={
                  draft.credential.hasStoreValue || draft.credential.hasConfigValue || draft.credential.mode === 'env'
                    ? t('Saved value unchanged')
                    : t('Enter API key')
                }
                autoComplete="new-password"
              />
            </FormField>
          ) : null}
        </FormGrid>
      </FormSection>

      <FormSection title="Models" icon={<Brain size={14} />}>
        <div className="provider-settings__quick-models">
          <div className="provider-settings__quick-models-toolbar">
            <span>{String(draft.models.length)} {t('configured')}</span>
            <div className="provider-settings__quick-model-actions">
              <button
                type="button"
                className="provider-settings__add-row"
                onClick={fetchUpstreamModels}
                disabled={!draft.baseURL.trim() || loadingUpstream}
                title={draft.baseURL.trim() ? t('Fetch models from the provider endpoint') : t('Enter Base URL first')}
              >
                {loadingUpstream ? <LoaderCircle className="is-spinning" size={14} /> : <CloudDownload size={14} aria-hidden="true" />}
                {loadingUpstream ? t('Fetching') : t('Fetch models')}
              </button>
              <button type="button" className="provider-settings__add-row" onClick={addModel}>
                <Plus size={14} aria-hidden="true" />
                {t('Add model')}
              </button>
            </div>
          </div>
          {draft.models.length === 0 ? (
            <button type="button" className="provider-settings__add-model-empty" onClick={addModel}>
              <Plus size={14} aria-hidden="true" />
              {t('Add your first model')}
            </button>
          ) : null}
          {draft.models.map((model, index) => (
            <QuickModelEditor
              key={String(index)}
              model={model}
              providerNpm={draft.npm}
              idLocked={originalModelIds.has(model.id)}
              initiallyOpen={index === 0 || !originalModelIds.has(model.id)}
              onChange={(next) => updateModel(index, next)}
              onDuplicate={() => duplicateModel(index)}
              onRemove={() => removeModel(index)}
            />
          ))}
        </div>
      </FormSection>

      <FormSection title="Provider headers">
        <HeaderEditor headers={draft.headers} onChange={(headers) => update('headers', headers)} />
      </FormSection>

      <div className="provider-settings__configuration-links">
        <button type="button" onClick={onManageModels}>
          <span className="provider-settings__configuration-icon"><ListPlus size={15} /></span>
          <span><strong>{t('Manage models')}</strong><small>{String(draft.models.length)} {t('configured')}</small></span>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
        <button type="button" onClick={onAdvanced}>
          <span className="provider-settings__configuration-icon"><SlidersHorizontal size={15} /></span>
          <span><strong>{t('Advanced configuration')}</strong><small>{t('Credentials, runtime and raw adapter options')}</small></span>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      </div>

      {upstreamOpen ? (
        <UpstreamModelPicker
          draft={draft}
          result={upstreamModels}
          loading={loadingUpstream}
          error={upstreamError}
          onClose={() => setUpstreamOpen(false)}
          onChange={onChange}
        />
      ) : null}
    </div>
  )
}

function QuickModelEditor({
  model,
  providerNpm,
  idLocked,
  initiallyOpen,
  onChange,
  onDuplicate,
  onRemove
}: {
  model: ProviderSettingsModelDraft
  providerNpm: string
  idLocked: boolean
  initiallyOpen: boolean
  onChange: (model: ProviderSettingsModelDraft) => void
  onDuplicate: () => void
  onRemove: () => void
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(initiallyOpen)
  const supportsImages = model.modalities.input?.includes('image') ?? false
  const update = <K extends keyof ProviderSettingsModelDraft>(key: K, value: ProviderSettingsModelDraft[K]) =>
    onChange({ ...model, [key]: value })
  const updateLimit = (key: 'context' | 'output', value: number | null) =>
    update('limit', { ...model.limit, [key]: value })
  const updateCost = (key: 'input' | 'output', value: number | null) =>
    update('cost', { ...model.cost, [key]: value })
  const setSupportsImages = (enabled: boolean) => {
    const current = model.modalities.input ?? ['text']
    const input = enabled
      ? [...new Set([...current, 'image' as const])]
      : current.filter((item) => item !== 'image')
    update('modalities', { ...model.modalities, input })
  }

  return (
    <section className={`provider-settings__quick-model${expanded ? ' is-expanded' : ''}`}>
      <header>
        <button
          type="button"
          className="provider-settings__quick-model-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          <ChevronRight size={14} aria-hidden="true" />
          <span>
            <strong>{model.name || model.id || t('New model')}</strong>
            <small>{model.id || t('Model ID required')}</small>
          </span>
        </button>
        <ThinkingAvailabilityBadge model={model} />
        <button
          type="button"
          className="provider-settings__icon-button"
          onClick={onDuplicate}
          aria-label={`${t('Duplicate model')}: ${model.name || model.id || t('Model')}`}
          title={t('Duplicate model')}
        >
          <Copy size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="provider-settings__icon-button is-danger"
          onClick={onRemove}
          aria-label={`Remove ${model.name || model.id || 'model'}`}
          title={t('Remove model')}
        >
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </header>
      {expanded ? (
        <div className="provider-settings__quick-model-body">
          <FormGrid>
            <FormField label="Model ID">
              <input
                value={model.id}
                disabled={idLocked}
                onChange={(event) => {
                  const id = event.target.value
                  if (!model.name || model.name === model.id) {
                    onChange({ ...model, id, name: id })
                  } else {
                    update('id', id)
                  }
                }}
                placeholder="model-id"
                spellCheck={false}
                aria-invalid={!model.id.trim()}
              />
            </FormField>
            <FormField label="Display name">
              <input
                value={model.name}
                onChange={(event) => update('name', event.target.value)}
                placeholder={model.id || t('Model name')}
              />
            </FormField>
            <NumberField label="Context window" value={model.limit.context} onChange={(value) => updateLimit('context', value)} />
            <NumberField label="Max output tokens" value={model.limit.output} onChange={(value) => updateLimit('output', value)} />
            <NumberField label="Input price / 1M" value={model.cost.input} onChange={(value) => updateCost('input', value)} step="any" />
            <NumberField label="Output price / 1M" value={model.cost.output} onChange={(value) => updateCost('output', value)} step="any" />
          </FormGrid>
          {!model.id.trim() ? <output className="provider-settings__field-error">{t('Model ID is required')}</output> : null}
          <div className="provider-settings__quick-capabilities">
            <label>
              <input type="checkbox" checked={supportsImages} onChange={(event) => setSupportsImages(event.target.checked)} />
              <span>{t('Supports images')}</span>
            </label>
          </div>
          <QuickThinkingLevelsEditor
            model={model}
            native={usesNativeModelVariants(model, providerNpm)}
            showServiceTier={supportsOpenAiServiceTier(model, providerNpm)}
            onChange={(variantsJson) => update('variantsJson', variantsJson)}
          />
        </div>
      ) : null}
    </section>
  )
}

function ThinkingAvailabilityBadge({ model }: { model: Pick<ProviderSettingsModelDraft, 'reasoning' | 'variantsJson'> }) {
  const { t } = useI18n()
  const availability = getModelThinkingAvailability(model)
  const metadataLabel = availability.metadata === true
    ? t('enabled')
    : availability.metadata === false
      ? t('disabled')
      : t('unspecified')
  const label = availability.activeLevelCount > 0
    ? `${String(availability.activeLevelCount)} ${t(availability.activeLevelCount === 1 ? 'level' : 'levels')}`
    : availability.source === 'metadata'
      ? 'Metadata'
      : t('Not configured')
  const title = availability.activeLevelCount > 0
    ? t('Thinking is available through {count} enabled request variants. Reasoning capability metadata is {metadata}.', {
        count: availability.activeLevelCount,
        metadata: metadataLabel
      }) + (availability.metadataConflict ? ` ${t('The variants still apply to requests.')}` : '')
    : availability.source === 'metadata'
      ? t('Reasoning capability metadata is enabled, but no selectable thinking levels are configured.')
      : t('No enabled reasoning variants are configured. Reasoning capability metadata is {metadata}.', { metadata: metadataLabel })

  return (
    <span
      className={`provider-settings__thinking-badge${availability.available ? ' is-available' : ''}`}
      title={title}
    >
      <span aria-hidden="true" />
      {label}
    </span>
  )
}

function QuickThinkingLevelsEditor({
  model,
  native,
  showServiceTier,
  onChange
}: {
  model: Pick<ProviderSettingsModelDraft, 'reasoning' | 'variantsJson'>
  native: boolean
  showServiceTier: boolean
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  const entries = getOrderedThinkingVariantEntries(model.variantsJson)
  const tierListId = useId()
  const addLevel = () => {
    const id = nextEditableJsonKey(model.variantsJson, 'medium')
    const updated = addProviderVariant(model.variantsJson, id, native, true)
    if (updated !== null) {
      onChange(updated)
    }
  }

  return (
    <div className="provider-settings__quick-thinking">
      <div className="provider-settings__quick-thinking-header">
        <span><Brain size={14} aria-hidden="true" /><strong>{t('Thinking levels')}</strong></span>
        <ThinkingAvailabilityBadge model={model} />
        <button type="button" className="provider-settings__add-row" onClick={addLevel} disabled={!entries}>
          <Plus size={13} aria-hidden="true" />
          {t('Add level')}
        </button>
      </div>
      {entries ? (
        <>
          {entries.length > 0 ? (
            <div className={`provider-settings__quick-level-headings${showServiceTier ? ' has-service-tier' : ''}`} aria-hidden="true">
              <span>{t('On')}</span>
              <span>{t('Thinking level')}</span>
              {showServiceTier ? <span>Service tier</span> : null}
              <span />
              <span />
            </div>
          ) : <div className="provider-settings__quick-level-empty">{t('No thinking levels')}</div>}
          {entries.map(([id, rawOptions]) => (
            <QuickThinkingLevelRow
              key={id}
              source={model.variantsJson}
              id={id}
              native={native}
              options={isJsonObject(rawOptions) ? rawOptions : null}
              tierListId={tierListId}
              showServiceTier={showServiceTier}
              onChange={onChange}
            />
          ))}
          {showServiceTier ? (
            <datalist id={tierListId}>
              {SERVICE_TIERS.map((tier) => <option key={tier} value={tier} />)}
            </datalist>
          ) : null}
        </>
      ) : <output className="provider-settings__banner is-error">{t('Invalid variants JSON. Open Manage models to repair it.')}</output>}
    </div>
  )
}

function QuickThinkingLevelRow({
  source,
  id,
  native,
  options,
  tierListId,
  showServiceTier,
  onChange
}: {
  source: string
  id: string
  native: boolean
  options: Record<string, unknown> | null
  tierListId: string
  showServiceTier: boolean
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  const [idDraft, setIdDraft] = useState(id)
  const [idError, setIdError] = useState(false)
  const enabled = options?.disabled !== true
  const updateOption = (key: string, value: unknown | undefined) => {
    const scopedSource = native && options && !isNativeRequestOverlay(options)
      ? replaceProviderVariant(source, id, { ...options, settings: {} }) ?? source
      : source
    const updated = setVariantRequestOption(scopedSource, id, key, value)
    if (updated !== null) {
      onChange(updated)
    }
  }
  const commitId = () => {
    const updated = renameThinkingLevelEntry(source, id, idDraft)
    if (updated === null) {
      setIdError(true)
      return
    }
    setIdError(false)
    onChange(updated)
  }
  const duplicate = () => {
    if (!options) {
      return
    }
    const updated = duplicateProviderVariant(source, id)
    if (updated !== null) {
      onChange(updated)
    }
  }
  const remove = () => {
    const updated = removeEditableJsonEntry(source, id)
    if (updated !== null) {
      onChange(updated)
    }
  }

  useEffect(() => {
    setIdDraft(id)
    setIdError(false)
  }, [id])

  return (
    <div className={`provider-settings__quick-level-row${showServiceTier ? ' has-service-tier' : ''}`}>
      <label className="provider-settings__quick-level-enabled" title={native ? t('Remove a V2 variant to disable it') : enabled ? t('Disable level') : t('Enable level')}>
        <input
          type="checkbox"
          checked={enabled}
          disabled={!options || native}
          onChange={(event) => updateOption('disabled', event.target.checked ? undefined : true)}
          aria-label={`${enabled ? 'Disable' : 'Enable'} ${id} level`}
        />
      </label>
      <input
        className="provider-settings__quick-level-id"
        value={idDraft}
        onChange={(event) => {
          setIdDraft(event.target.value)
          setIdError(false)
        }}
        onBlur={commitId}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.blur()
          }
          if (event.key === 'Escape') {
            setIdDraft(id)
            setIdError(false)
            event.currentTarget.blur()
          }
        }}
        aria-label={`${id} level ID`}
        aria-invalid={idError}
        title={idError ? t('Level ID must be unique and non-empty') : 'Level ID'}
        spellCheck={false}
      />
      {showServiceTier ? (
        <input
          className="provider-settings__quick-level-tier"
          value={options && typeof getRequestOptionValue(options, 'serviceTier') === 'string' ? String(getRequestOptionValue(options, 'serviceTier')) : ''}
          list={tierListId}
          disabled={!options}
          onChange={(event) => updateOption('serviceTier', event.target.value || undefined)}
          aria-label={`${id} service tier`}
          aria-invalid={options !== null && getRequestOptionValue(options, 'serviceTier') !== undefined && typeof getRequestOptionValue(options, 'serviceTier') !== 'string'}
          placeholder="Service tier"
          spellCheck={false}
        />
      ) : null}
      <button
        type="button"
        className="provider-settings__icon-button provider-settings__quick-level-copy"
        onClick={duplicate}
        disabled={!options}
        aria-label={`Duplicate ${id} level`}
        title={t('Duplicate level')}
      >
        <Copy size={13} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="provider-settings__icon-button is-danger provider-settings__quick-level-remove"
        onClick={remove}
        aria-label={`Remove ${id} level`}
        title={t('Remove level')}
      >
        <Trash2 size={13} aria-hidden="true" />
      </button>
    </div>
  )
}

function nextQuickModelId(models: ProviderSettingsModelDraft[]): string {
  const ids = new Set(models.map((model) => model.id))
  if (!ids.has('model')) {
    return 'model'
  }
  let index = 2
  while (ids.has(`model-${String(index)}`)) {
    index += 1
  }
  return `model-${String(index)}`
}
