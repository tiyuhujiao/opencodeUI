import { useEffect, useId, useRef, useState } from 'react'
import { Braces, ChevronRight, Copy, LoaderCircle, Plus, Search, Trash2, X } from 'lucide-react'
import { type ProviderSettingsCatalogModel, type ProviderSettingsDraft, type ProviderSettingsModelDraft } from '../../../../src/shared/protocol'
import { addProviderVariant, createEmptyProviderModelDraft, duplicateProviderModelDraft, duplicateProviderVariant, formatEditableJsonObject, getNativeCostTiersJson, getRequestOptionValue, isNativeRequestOverlay, linesToList, listToLines, nextEditableJsonKey, parseEditableJsonObject, parseEditableVariantEntries, removeEditableJsonEntry, renameEditableJsonEntry, replaceProviderVariant, setRequestOption, supportsOpenAiServiceTier, modelRequestOptionsJson, updateModelRequestOptions, usesNativeModelVariants } from '../../providerSettings'
import { useI18n } from '../../i18n'
import { FormField, FormGrid, FormSection, HeaderEditor, InterleavedField, isJsonObject, JsonField, NumberField, priceLabel, TriStateField, SERVICE_TIERS, type ConfirmState } from './ProviderEditorFields'

const MODALITIES = ['text', 'audio', 'image', 'video', 'pdf'] as const

const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

const TEXT_VERBOSITIES = ['low', 'medium', 'high'] as const

const OPENAI_INCLUDE_FIELDS = [
  'reasoning.encrypted_content',
  'file_search_call.results',
  'web_search_call.results',
  'web_search_call.action.sources',
  'message.input_image.image_url',
  'computer_call_output.output.image_url',
  'code_interpreter_call.outputs',
  'message.output_text.logprobs'
] as const

export function ModelsEditor({
  draft,
  originalModelIds,
  catalogModels,
  loadingCatalog,
  onRequestCatalog,
  onChange,
  onConfirm
}: {
  draft: ProviderSettingsDraft
  originalModelIds: ReadonlySet<string>
  catalogModels?: ProviderSettingsCatalogModel[]
  loadingCatalog: boolean
  onRequestCatalog: () => void
  onChange: (draft: ProviderSettingsDraft) => void
  onConfirm: (state: ConfirmState, action: () => void) => void
}) {
  const { t } = useI18n()
  const [selectedIndex, setSelectedIndex] = useState(draft.models.length ? 0 : -1)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [catalogQuery, setCatalogQuery] = useState('')
  const catalogSearchRef = useRef<HTMLInputElement>(null)
  const selectedModel = selectedIndex >= 0 ? draft.models[selectedIndex] : undefined

  const updateModel = (next: ProviderSettingsModelDraft) => {
    const models = [...draft.models]
    models[selectedIndex] = next
    onChange({ ...draft, models })
  }
  const addModel = () => {
    const models = [...draft.models, createEmptyProviderModelDraft()]
    onChange({ ...draft, models })
    setSelectedIndex(models.length - 1)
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
    setSelectedIndex(index + 1)
  }
  const importModel = (model: ProviderSettingsCatalogModel) => {
    const existingIndex = draft.models.findIndex((entry) => entry.id === model.id)
    if (existingIndex >= 0) {
      setSelectedIndex(existingIndex)
      setCatalogOpen(false)
      return
    }
    const models = [...draft.models, JSON.parse(JSON.stringify(model)) as ProviderSettingsModelDraft]
    onChange({ ...draft, models })
    setSelectedIndex(models.length - 1)
    setCatalogOpen(false)
  }
  const filteredCatalog = (catalogModels ?? []).filter((model) =>
    `${model.name} ${model.id}`.toLowerCase().includes(catalogQuery.trim().toLowerCase())
  )

  useEffect(() => {
    if (!catalogOpen) {
      return
    }
    const frame = window.requestAnimationFrame(() => catalogSearchRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [catalogOpen])

  return (
    <div className="provider-settings__models">
      <div className="provider-settings__model-sidebar">
        <div className="provider-settings__model-actions">
          <button type="button" onClick={addModel}><Plus size={14} /> {t('Custom')}</button>
          <button
            type="button"
            onClick={() => {
              setCatalogOpen(true)
              if (!catalogModels) {
                onRequestCatalog()
              }
            }}
            disabled={!draft.id}
          >
            {loadingCatalog ? <LoaderCircle className="is-spinning" size={14} /> : <Search size={14} />}
            {t('Catalog')}
          </button>
        </div>
        <div className="provider-settings__model-list">
          {draft.models.length === 0 ? <div className="provider-settings__empty">{t('No configured models')}</div> : null}
          {draft.models.map((model, index) => (
            <button
              key={`${model.id}:${String(index)}`}
              type="button"
              className={selectedIndex === index ? 'is-selected' : ''}
              onClick={() => setSelectedIndex(index)}
            >
              <span><strong>{model.name || model.id || t('New model')}</strong><small>{model.id || t('Model ID required')}</small></span>
              <ChevronRight size={13} />
            </button>
          ))}
        </div>
      </div>
      <div className="provider-settings__model-editor">
        {selectedModel ? (
          <>
            <div className="provider-settings__model-editor-header">
              <strong>{selectedModel.name || selectedModel.id || t('New model')}</strong>
              <button
                type="button"
                className="provider-settings__icon-button"
                onClick={() => duplicateModel(selectedIndex)}
                aria-label={t('Duplicate model')}
                title={t('Duplicate model')}
              >
                <Copy size={14} />
              </button>
              <button
                type="button"
                className="provider-settings__icon-button is-danger"
                onClick={() => onConfirm(
                  {
                    title: `Remove ${selectedModel.name || selectedModel.id || 'model'}?`,
                    detail: t('The model will be removed when the provider is saved.'),
                    confirmLabel: t('Remove model'),
                    danger: true
                  },
                  () => {
                    const models = draft.models.filter((_, index) => index !== selectedIndex)
                    onChange({ ...draft, models })
                    setSelectedIndex(Math.min(selectedIndex, models.length - 1))
                  }
                )}
                aria-label={t('Remove model')}
                title={t('Remove model')}
              >
                <Trash2 size={14} />
              </button>
            </div>
            <ModelEditor
              model={selectedModel}
              providerNpm={draft.npm}
              idLocked={originalModelIds.has(selectedModel.id)}
              onChange={updateModel}
            />
          </>
        ) : (
          <div className="provider-settings__empty">{t('Add or import a model')}</div>
        )}
      </div>

      {catalogOpen ? (
        <div className="provider-settings__overlay" role="presentation">
          <section className="provider-settings__picker" role="dialog" aria-modal="true" aria-label={t('Model catalog')}>
            <header>
              <strong>{t('Model catalog')}</strong>
              <button type="button" className="provider-settings__icon-button" onClick={() => setCatalogOpen(false)} aria-label={t('Close model catalog')} title={t('Close')}>
                <X size={15} />
              </button>
            </header>
            <label className="provider-settings__search">
              <Search size={14} />
              <input ref={catalogSearchRef} value={catalogQuery} onChange={(event) => setCatalogQuery(event.target.value)} placeholder={t('Search models')} aria-label={t('Search models')} />
            </label>
            <div className="provider-settings__picker-list">
              {loadingCatalog ? <div className="provider-settings__empty"><LoaderCircle className="is-spinning" size={18} /></div> : null}
              {!loadingCatalog && filteredCatalog.length === 0 ? <div className="provider-settings__empty">{t('No catalog models')}</div> : null}
              {filteredCatalog.map((model) => (
                <button key={model.id} type="button" onClick={() => importModel(model)}>
                  <span><strong>{model.name}</strong><small>{model.id}</small></span>
                  <Plus size={14} />
                </button>
              ))}
            </div>
          </section>
        </div>
      ) : null}

    </div>
  )
}

function ModelEditor({
  model,
  providerNpm,
  idLocked,
  onChange
}: {
  model: ProviderSettingsModelDraft
  providerNpm: string
  idLocked: boolean
  onChange: (model: ProviderSettingsModelDraft) => void
}) {
  const { t } = useI18n()
  const update = <K extends keyof ProviderSettingsModelDraft>(key: K, value: ProviderSettingsModelDraft[K]) =>
    onChange({ ...model, [key]: value })
  const updateLimit = (key: keyof ProviderSettingsModelDraft['limit'], value: number | null) =>
    update('limit', { ...model.limit, [key]: value })
  const updateCost = (key: 'input' | 'output' | 'cacheRead' | 'cacheWrite', value: number | null, over200k = false) => {
    if (over200k) {
      update('cost', { ...model.cost, contextOver200k: { ...model.cost.contextOver200k, [key]: value } })
    } else {
      update('cost', { ...model.cost, [key]: value })
    }
  }
  const showServiceTier = supportsOpenAiServiceTier(model, providerNpm)

  return (
    <div className="provider-settings__model-form">
      <FormSection title="Identity">
        <FormGrid>
          <FormField label="OpenCode model ID"><input value={model.id} disabled={idLocked} onChange={(event) => update('id', event.target.value)} spellCheck={false} /></FormField>
          <FormField label="Upstream API model ID"><input value={model.apiModelId} onChange={(event) => update('apiModelId', event.target.value)} spellCheck={false} /></FormField>
          <FormField label="Display name"><input value={model.name} onChange={(event) => update('name', event.target.value)} /></FormField>
          <FormField label="Family"><input value={model.family} onChange={(event) => update('family', event.target.value)} /></FormField>
          <FormField label="Release date"><input value={model.releaseDate} onChange={(event) => update('releaseDate', event.target.value)} placeholder="YYYY-MM-DD" /></FormField>
          <FormField label="Status">
            <select value={model.status} onChange={(event) => update('status', event.target.value as ProviderSettingsModelDraft['status'])}>
              <option value="">{t('Unspecified')}</option>
              <option value="active">{t('Active')}</option>
              <option value="alpha">{t('Alpha')}</option>
              <option value="beta">{t('Beta')}</option>
              <option value="deprecated">{t('Deprecated')}</option>
            </select>
          </FormField>
          <FormField label="Description" wide><textarea value={model.description} onChange={(event) => update('description', event.target.value)} rows={3} /></FormField>
        </FormGrid>
      </FormSection>

      <FormSection title="Capabilities">
        <div className="provider-settings__capability-grid">
          <TriStateField label="Reasoning capability metadata" value={model.reasoning} onChange={(value) => update('reasoning', value)} />
          <TriStateField label="Attachments" value={model.attachment} onChange={(value) => update('attachment', value)} />
          <TriStateField label="Temperature" value={model.temperature} onChange={(value) => update('temperature', value)} />
          <TriStateField label="Tool calls" value={model.toolCall} onChange={(value) => update('toolCall', value)} />
          <TriStateField label="Experimental" value={model.experimental} onChange={(value) => update('experimental', value)} />
          <InterleavedField value={model.interleaved} onChange={(value) => update('interleaved', value)} />
        </div>
        <div className="provider-settings__modalities">
          {(['input', 'output'] as const).map((direction) => (
            <fieldset key={direction}>
              <legend>{t(direction === 'input' ? 'Input modalities' : 'Output modalities')}</legend>
              <select
                aria-label={t('{direction} modalities mode', { direction: t(direction) })}
                value={model.modalities[direction] === null ? 'inherit' : 'configured'}
                onChange={(event) => update('modalities', {
                  ...model.modalities,
                  [direction]: event.target.value === 'inherit' ? null : []
                })}
              >
                <option value="inherit">{t('Unspecified')}</option>
                <option value="configured">{t('Configured')}</option>
              </select>
              {model.modalities[direction] !== null ? (
                <div>
                  {MODALITIES.map((modality) => (
                    <label key={modality}>
                      <input
                        type="checkbox"
                        checked={model.modalities[direction]?.includes(modality) ?? false}
                        onChange={(event) => {
                          const current = model.modalities[direction] ?? []
                          const next = event.target.checked ? [...current, modality] : current.filter((item) => item !== modality)
                          update('modalities', { ...model.modalities, [direction]: next })
                        }}
                      />
                      <span>{modality}</span>
                    </label>
                  ))}
                </div>
              ) : null}
            </fieldset>
          ))}
        </div>
      </FormSection>

      <FormSection title="Limits and pricing">
        <div className="provider-settings__number-grid">
          {(['context', 'input', 'output'] as const).map((key) => (
            <NumberField key={key} label={`${key} tokens`} value={model.limit[key]} onChange={(value) => updateLimit(key, value)} />
          ))}
        </div>
        <div className="provider-settings__price-block">
          <span>{t('Standard context')}</span>
          <div className="provider-settings__number-grid">
            {(['input', 'output', 'cacheRead', 'cacheWrite'] as const).map((key) => (
              <NumberField key={key} label={priceLabel(key)} value={model.cost[key]} onChange={(value) => updateCost(key, value)} step="any" />
            ))}
          </div>
        </div>
        {getNativeCostTiersJson(model.cost) !== undefined ? (
          <div className="provider-settings__price-block">
            <span>{t('Native context pricing tiers')}</span>
            <p>{t('Keep every tier and its threshold. This JSON array is saved without converting thresholds to 200k.')}</p>
            <JsonField label="Pricing tiers JSON" value={model.cost.tiersJson ?? '[]'} onChange={(tiersJson) => update('cost', { ...model.cost, tiersJson })} />
          </div>
        ) : (
          <div className="provider-settings__price-block">
            <span>{t('Context over 200k')}</span>
            <div className="provider-settings__number-grid">
              {(['input', 'output', 'cacheRead', 'cacheWrite'] as const).map((key) => (
                <NumberField key={key} label={priceLabel(key)} value={model.cost.contextOver200k[key]} onChange={(value) => updateCost(key, value, true)} step="any" />
              ))}
            </div>
          </div>
        )}
      </FormSection>

      <FormSection title="Model adapter override">
        <FormGrid>
          <FormField label="API"><input value={model.api} onChange={(event) => update('api', event.target.value)} spellCheck={false} /></FormField>
          <FormField label="npm"><input value={model.npm} onChange={(event) => update('npm', event.target.value)} spellCheck={false} /></FormField>
        </FormGrid>
      </FormSection>
      <FormSection title="Headers"><HeaderEditor headers={model.headers} onChange={(headers) => update('headers', headers)} /></FormSection>
      <FormSection title="Request options">
        <ModelRequestOptionsEditor
          value={modelRequestOptionsJson(model)}
          rawValue={model.optionsJson}
          onRawChange={(value) => update('optionsJson', value)}
          showServiceTier={showServiceTier}
          onChange={(value) => {
            const updated = updateModelRequestOptions(model, value)
            if (updated) onChange(updated)
          }}
        />
      </FormSection>
      <FormSection title="Variants">
        <VariantsEditor
          value={model.variantsJson}
          native={usesNativeModelVariants(model, providerNpm)}
          showServiceTier={showServiceTier}
          onChange={(value) => update('variantsJson', value)}
        />
      </FormSection>
      <FormSection title="Additional model fields">
        <JsonField label="Additional model fields" value={model.extrasJson} onChange={(value) => update('extrasJson', value)} />
        {model.nativeJson !== undefined ? <JsonField label="Native model metadata" value={model.nativeJson} onChange={(value) => update('nativeJson', value)} /> : null}
      </FormSection>
    </div>
  )
}

function ModelRequestOptionsEditor({
  value,
  rawValue,
  onRawChange,
  showServiceTier,
  onChange,
  variant = false
}: {
  value: string
  rawValue?: string
  onRawChange?: (value: string) => void
  showServiceTier: boolean
  onChange: (value: string) => void
  variant?: boolean
}) {
  const { t } = useI18n()
  const options = parseEditableJsonObject(value)
  const updateOption = (key: string, next: unknown | undefined) => {
    const updated = setRequestOption(value, key, next)
    if (updated !== null) {
      onChange(updated)
    }
  }

  return (
    <div className="provider-settings__request-options">
      {options ? (
        <>
          <div className="provider-settings__option-grid">
            {variant && !isNativeRequestOverlay(options) ? (
              <JsonBooleanOptionField
                label="Variant availability"
                value={options.disabled}
                trueLabel="Disabled"
                falseLabel="Enabled"
                onChange={(next) => updateOption('disabled', next)}
              />
            ) : null}
            <JsonStringOptionField
              label="Reasoning effort"
              value={getRequestOptionValue(options, 'reasoningEffort')}
              suggestions={REASONING_EFFORTS}
              onChange={(next) => updateOption('reasoningEffort', next)}
            />
            <JsonStringOptionField
              label="Reasoning summary"
              value={getRequestOptionValue(options, 'reasoningSummary')}
              suggestions={['auto']}
              onChange={(next) => updateOption('reasoningSummary', next)}
            />
            <JsonStringOptionField
              label="Text verbosity"
              value={getRequestOptionValue(options, 'textVerbosity')}
              suggestions={TEXT_VERBOSITIES}
              onChange={(next) => updateOption('textVerbosity', next)}
            />
            {showServiceTier ? (
              <JsonStringOptionField
                label="Service tier"
                value={getRequestOptionValue(options, 'serviceTier')}
                suggestions={SERVICE_TIERS}
                onChange={(next) => updateOption('serviceTier', next)}
              />
            ) : null}
            <JsonBooleanOptionField
              label="Store responses"
              value={getRequestOptionValue(options, 'store')}
              trueLabel="Enabled"
              falseLabel="Disabled"
              onChange={(next) => updateOption('store', next)}
            />
            <JsonStringOptionField
              label="Prompt cache key"
              value={getRequestOptionValue(options, 'promptCacheKey')}
              onChange={(next) => updateOption('promptCacheKey', next)}
            />
          </div>
          <JsonStringListOptionField
            label="Include response fields"
            value={getRequestOptionValue(options, 'include')}
            suggestions={OPENAI_INCLUDE_FIELDS}
            onChange={(next) => updateOption('include', next)}
          />
        </>
      ) : (
        <output className="provider-settings__banner is-error">{t('Invalid options JSON')}</output>
      )}
      {!variant ? (
        <details className="provider-settings__raw-json" open={!options}>
          <summary><Braces size={13} /> {t('Raw options JSON')}</summary>
          <JsonField label="Options" value={rawValue ?? value} onChange={onRawChange ?? onChange} />
        </details>
      ) : null}
    </div>
  )
}

function VariantsEditor({
  value,
  native,
  showServiceTier,
  onChange
}: {
  value: string
  native: boolean
  showServiceTier: boolean
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  const variants = parseEditableVariantEntries(value)
  const entries = variants ?? []
  const addVariant = () => {
    const id = nextEditableJsonKey(value, 'custom')
    const updated = addProviderVariant(value, id, native)
    if (updated !== null) {
      onChange(updated)
    }
  }

  return (
    <div className="provider-settings__variants">
      {native ? <p>{t('Remove a V2 variant to disable it')}</p> : null}
      <div className="provider-settings__variant-actions">
        <button type="button" className="provider-settings__add-row" onClick={addVariant} disabled={!variants}>
          <Plus size={14} /> {t('Add variant')}
        </button>
      </div>
      {variants && entries.length === 0 ? <div className="provider-settings__empty">{t('No custom variants')}</div> : null}
      {variants ? entries.map(([id, rawOptions], index) => (
        <VariantEditorRow
          key={id}
          source={value}
          id={id}
          native={native}
          options={isJsonObject(rawOptions) ? rawOptions : null}
          showServiceTier={showServiceTier}
          initiallyOpen={index === 0}
          onChange={onChange}
        />
      )) : <output className="provider-settings__banner is-error">{t('Invalid variants JSON')}</output>}
      <details className="provider-settings__raw-json" open={!variants}>
        <summary><Braces size={13} /> {t('Raw variants JSON')}</summary>
        <JsonField label="Variants" value={value} onChange={onChange} />
      </details>
    </div>
  )
}

function VariantEditorRow({
  source,
  id,
  native,
  options,
  showServiceTier,
  initiallyOpen,
  onChange
}: {
  source: string
  id: string
  native: boolean
  options: Record<string, unknown> | null
  showServiceTier: boolean
  initiallyOpen: boolean
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(initiallyOpen)
  const [idDraft, setIdDraft] = useState(id)
  const [idError, setIdError] = useState(false)

  useEffect(() => {
    setIdDraft(id)
    setIdError(false)
  }, [id])

  const commitId = () => {
    const updated = renameEditableJsonEntry(source, id, idDraft)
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
  const updateOptions = (next: string) => {
    const parsed = parseEditableJsonObject(next)
    if (!parsed) {
      return
    }
    const updated = replaceProviderVariant(source, id, parsed)
    if (updated !== null) {
      onChange(updated)
    }
  }

  return (
    <section className={`provider-settings__variant${expanded ? ' is-expanded' : ''}`}>
      <header>
        <button
          type="button"
          className="provider-settings__variant-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          <ChevronRight size={13} />
          <strong>{id}</strong>
        </button>
        <button type="button" className="provider-settings__icon-button" onClick={duplicate} disabled={!options} aria-label={`${t('Duplicate variant')}: ${id}`} title={t('Duplicate variant')}>
          <Copy size={13} />
        </button>
        <button type="button" className="provider-settings__icon-button is-danger" onClick={remove} aria-label={`${t('Remove variant')}: ${id}`} title={t('Remove variant')}>
          <Trash2 size={13} />
        </button>
      </header>
      {expanded ? (
        <div className="provider-settings__variant-body">
          <FormField label="Variant ID">
            <input
              value={idDraft}
              aria-invalid={idError}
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
              spellCheck={false}
            />
          </FormField>
          {idError ? <output className="provider-settings__field-error">{t('Variant ID must be unique and non-empty')}</output> : null}
          {options ? (
            <ModelRequestOptionsEditor
              value={formatEditableJsonObject(native && !isNativeRequestOverlay(options) ? { ...options, settings: {} } : options)}
              showServiceTier={showServiceTier}
              onChange={updateOptions}
              variant
            />
          ) : (
            <output className="provider-settings__banner is-error">{t('Variant value must be a JSON object')}</output>
          )}
        </div>
      ) : null}
    </section>
  )
}

function JsonStringOptionField({
  label,
  value,
  suggestions = [],
  onChange
}: {
  label: string
  value: unknown
  suggestions?: readonly string[]
  onChange: (value: string | undefined) => void
}) {
  const listId = useId()
  return (
    <>
      <FormField label={label}>
        <input
          value={typeof value === 'string' ? value : ''}
          list={suggestions.length ? listId : undefined}
          aria-invalid={value !== undefined && typeof value !== 'string'}
          onChange={(event) => onChange(event.target.value || undefined)}
          spellCheck={false}
        />
      </FormField>
      {suggestions.length ? <datalist id={listId}>{suggestions.map((item) => <option key={item} value={item} />)}</datalist> : null}
    </>
  )
}

function JsonBooleanOptionField({
  label,
  value,
  trueLabel,
  falseLabel,
  onChange
}: {
  label: string
  value: unknown
  trueLabel: string
  falseLabel: string
  onChange: (value: boolean | undefined) => void
}) {
  const { t } = useI18n()
  const current = typeof value === 'boolean' ? String(value) : 'inherit'
  return (
    <FormField label={label}>
      <select
        value={current}
        aria-invalid={value !== undefined && typeof value !== 'boolean'}
        onChange={(event) => onChange(event.target.value === 'inherit' ? undefined : event.target.value === 'true')}
      >
        <option value="inherit">{t('Unspecified')}</option>
        <option value="true">{t(trueLabel)}</option>
        <option value="false">{t(falseLabel)}</option>
      </select>
    </FormField>
  )
}

function JsonStringListOptionField({
  label,
  value,
  suggestions,
  onChange
}: {
  label: string
  value: unknown
  suggestions: readonly string[]
  onChange: (value: string[] | undefined) => void
}) {
  const values = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  return (
    <FormField label={label} wide>
      <textarea
        value={listToLines(values)}
        placeholder={suggestions[0]}
        aria-invalid={value !== undefined && (!Array.isArray(value) || values.length !== value.length)}
        onChange={(event) => {
          const next = linesToList(event.target.value)
          onChange(next.length ? next : undefined)
        }}
        rows={3}
        spellCheck={false}
      />
    </FormField>
  )
}
