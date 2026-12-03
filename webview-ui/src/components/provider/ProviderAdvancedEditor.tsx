import { useEffect, useRef, useState } from 'react'
import { CloudDownload, KeyRound, LoaderCircle, Plus, Search, X } from 'lucide-react'
import { type ProviderSettingsCatalogEntry, type ProviderSettingsDraft, type ProviderUpstreamModel } from '../../../../src/shared/protocol'
import { linesToList, listToLines, providerModelDraftFromUpstream } from '../../providerSettings'
import { useI18n } from '../../i18n'
import { FormField, FormGrid, FormSection, JsonField, TimeoutField, TriStateField } from './ProviderEditorFields'

export function AdvancedEditor({
  draft,
  catalog,
  onChange
}: {
  draft: ProviderSettingsDraft
  catalog?: ProviderSettingsCatalogEntry
  onChange: (draft: ProviderSettingsDraft) => void
}) {
  const { t } = useI18n()
  const update = <K extends keyof ProviderSettingsDraft>(key: K, value: ProviderSettingsDraft[K]) =>
    onChange({ ...draft, [key]: value })
  return (
    <div className="provider-settings__form">
      <FormSection title="Provider details">
        <FormGrid>
          <FormField label="Provider object ID">
            <input value={draft.configId} onChange={(event) => update('configId', event.target.value)} spellCheck={false} />
          </FormField>
          <FormField label="Provider API">
            <input value={draft.api} onChange={(event) => update('api', event.target.value)} spellCheck={false} />
          </FormField>
          <FormField label="npm package">
            <input value={draft.npm} onChange={(event) => update('npm', event.target.value)} spellCheck={false} />
          </FormField>
          <FormField label="Enterprise URL">
            <input value={draft.enterpriseUrl} onChange={(event) => update('enterpriseUrl', event.target.value)} spellCheck={false} />
          </FormField>
        </FormGrid>
      </FormSection>
      <FormSection title="Credential source" icon={<KeyRound size={14} />}>
        <FormGrid>
          <FormField label="Source">
            <select
              value={draft.credential.mode}
              onChange={(event) => onChange({
                ...draft,
                credential: {
                  ...draft.credential,
                  mode: event.target.value as ProviderSettingsDraft['credential']['mode'],
                  value: ''
                }
              })}
            >
              <option value="store">{t('OpenCode credential store')}</option>
              <option value="env">{t('Environment reference')}</option>
              <option value="config">{t('Plaintext opencode.json')}</option>
              <option value="none">{t('None')}</option>
            </select>
          </FormField>
          {draft.credential.mode === 'store' || draft.credential.mode === 'config' ? (
            <FormField label="API key" wide>
              <input
                type="password"
                value={draft.credential.value}
                onChange={(event) => onChange({ ...draft, credential: { ...draft.credential, value: event.target.value } })}
                placeholder={draft.credential.hasStoreValue || draft.credential.hasConfigValue ? t('Saved value unchanged') : t('Enter API key')}
                autoComplete="new-password"
              />
            </FormField>
          ) : null}
          {draft.credential.mode === 'env' ? (
            <FormField label="Environment variable" wide>
              <input
                value={draft.credential.env}
                onChange={(event) => onChange({ ...draft, credential: { ...draft.credential, env: event.target.value } })}
                placeholder={catalog?.env[0] ?? 'OPENAI_API_KEY'}
                spellCheck={false}
              />
            </FormField>
          ) : null}
        </FormGrid>
      </FormSection>
      <FormSection title="Runtime options">
        <div className="provider-settings__timeout-grid">
          <TimeoutField label="Timeout" value={draft.timeout} onChange={(value) => update('timeout', value)} allowFalse />
          <TimeoutField label="Header timeout" value={draft.headerTimeout} onChange={(value) => update('headerTimeout', value)} allowFalse />
          <TimeoutField label="Chunk timeout" value={draft.chunkTimeout} onChange={(value) => update('chunkTimeout', value as number | null)} />
          <TriStateField label="Set cache key" value={draft.setCacheKey} onChange={(value) => update('setCacheKey', value)} />
        </div>
      </FormSection>
      <FormSection title="Model filters">
        <FormGrid>
          <FormField label="Environment variables">
            <textarea value={listToLines(draft.env)} onChange={(event) => update('env', linesToList(event.target.value))} rows={4} spellCheck={false} />
          </FormField>
          <FormField label="Whitelist">
            <textarea value={listToLines(draft.whitelist)} onChange={(event) => update('whitelist', linesToList(event.target.value))} rows={4} spellCheck={false} />
          </FormField>
          <FormField label="Blacklist">
            <textarea value={listToLines(draft.blacklist)} onChange={(event) => update('blacklist', linesToList(event.target.value))} rows={4} spellCheck={false} />
          </FormField>
        </FormGrid>
      </FormSection>
      <FormSection title="Raw configuration">
        <JsonField label="Additional provider options" value={draft.optionExtrasJson} onChange={(value) => update('optionExtrasJson', value)} />
        <JsonField label="Additional provider fields" value={draft.providerExtrasJson} onChange={(value) => update('providerExtrasJson', value)} />
        {draft.nativeJson !== undefined ? <JsonField label="Native provider metadata" value={draft.nativeJson} onChange={(value) => update('nativeJson', value)} /> : null}
      </FormSection>
    </div>
  )
}

export function UpstreamModelPicker({
  draft,
  result,
  loading,
  error,
  onClose,
  onChange
}: {
  draft: ProviderSettingsDraft
  result: { endpoint: string; models: ProviderUpstreamModel[] } | null
  loading: boolean
  error: string | null
  onClose: () => void
  onChange: (draft: ProviderSettingsDraft) => void
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const searchRef = useRef<HTMLInputElement>(null)
  const configuredIds = new Set(draft.models.map((model) => model.id))
  const filteredModels = (result?.models ?? []).filter((model) =>
    `${model.name} ${model.id} ${model.ownedBy}`.toLowerCase().includes(query.trim().toLowerCase())
  )
  const selectableIds = (result?.models ?? [])
    .filter((model) => !configuredIds.has(model.id))
    .map((model) => model.id)

  useEffect(() => {
    if (!result || loading) {
      return
    }
    const frame = window.requestAnimationFrame(() => searchRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [loading, result])

  const addSelected = () => {
    const additions = (result?.models ?? [])
      .filter((model) => selectedIds.has(model.id) && !configuredIds.has(model.id))
      .map(providerModelDraftFromUpstream)
    if (additions.length === 0) {
      return
    }
    onChange({ ...draft, models: [...draft.models, ...additions] })
    onClose()
  }

  return (
    <div className="provider-settings__overlay" role="presentation">
      <section
        className="provider-settings__picker provider-settings__upstream-picker"
        role="dialog"
        aria-modal="true"
        aria-busy={loading}
        aria-label={t('Fetch upstream models')}
      >
        <header>
          <div>
            <strong>{t('Fetch upstream models')}</strong>
            <small>
              {loading
                ? t('Fetching upstream models...')
                : result
                  ? t('Select the models to add. Configured models cannot be selected.')
                  : t('Unable to fetch upstream models.')}
            </small>
          </div>
          <button
            type="button"
            className="provider-settings__icon-button"
            onClick={onClose}
            aria-label={t('Close upstream model preview')}
            title={t('Close')}
          >
            <X size={15} />
          </button>
        </header>

        {loading ? (
          <output className="provider-settings__upstream-empty" aria-live="polite">
            <LoaderCircle className="is-spinning" size={22} aria-hidden="true" />
            <span>{t('Fetching upstream models...')}</span>
          </output>
        ) : error ? (
          <div className="provider-settings__upstream-empty is-error" role="alert">
            <CloudDownload size={22} aria-hidden="true" />
            <span>{t('Unable to fetch upstream models.')}</span>
            <small>{t(error)}</small>
          </div>
        ) : result ? (
          <>
            <div className="provider-settings__upstream-toolbar">
              <label className="provider-settings__search">
                <Search size={14} />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('Search fetched models')}
                  aria-label={t('Search fetched models')}
                />
              </label>
              <span>{String(result.models.length)} {t('fetched')}</span>
              <button type="button" onClick={() => setSelectedIds(new Set(selectableIds))}>{t('Select all')}</button>
              <button type="button" onClick={() => setSelectedIds(new Set())}>{t('Clear')}</button>
            </div>
            <div className="provider-settings__picker-list provider-settings__upstream-list">
              {filteredModels.length === 0 ? <div className="provider-settings__empty">{t('No matching models')}</div> : null}
              {filteredModels.map((model) => {
                const configured = configuredIds.has(model.id)
                return (
                  <label key={model.id} className={configured ? 'is-configured' : ''}>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(model.id)}
                      disabled={configured}
                      onChange={(event) => {
                        setSelectedIds((current) => {
                          const next = new Set(current)
                          if (event.target.checked) {
                            next.add(model.id)
                          } else {
                            next.delete(model.id)
                          }
                          return next
                        })
                      }}
                    />
                    <span>
                      <strong>{model.name || model.id}</strong>
                      <small>{model.id}</small>
                    </span>
                    <span className="provider-settings__upstream-meta">
                      {configured ? t('Configured') : model.ownedBy}
                      {model.contextWindow ? `${model.ownedBy ? ' · ' : ''}${model.contextWindow.toLocaleString()} ctx` : ''}
                    </span>
                  </label>
                )
              })}
            </div>
            <footer className="provider-settings__upstream-footer">
              <span>{String(selectedIds.size)} {t('selected')}</span>
              <button type="button" onClick={onClose}>{t('Cancel')}</button>
              <button
                type="button"
                className="provider-settings__primary-action"
                onClick={addSelected}
                disabled={selectedIds.size === 0}
              >
                <Plus size={14} />
                {t('Add selected')}
              </button>
            </footer>
          </>
        ) : null}
      </section>
    </div>
  )
}
