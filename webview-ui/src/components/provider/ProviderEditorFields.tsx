import { cloneElement, isValidElement, useEffect, useId, useRef, type ReactElement, type ReactNode } from 'react'
import { ChevronRight, Plus, Trash2 } from 'lucide-react'
import { type ProviderSettingsCatalogEntry, type ProviderSettingsHeader, type ProviderSettingsModelDraft } from '../../../../src/shared/protocol'
import { useI18n } from '../../i18n'

export type ConfirmState = {
  title: string
  detail: string
  confirmLabel: string
  danger: boolean
}

export const SERVICE_TIERS = ['auto', 'default', 'flex', 'priority'] as const

export function ProviderListItem({
  provider,
  selected,
  onSelect
}: {
  provider: ProviderSettingsCatalogEntry
  selected: boolean
  onSelect: () => void
}) {
  const { t } = useI18n()
  const stateClass = provider.connected ? 'is-connected' : provider.configuredInScope ? 'is-disconnected' : 'is-available'
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      className={`provider-settings__provider-item${selected ? ' is-selected' : ''}`}
      onClick={onSelect}
    >
      <span className={`provider-settings__status-dot ${stateClass}`} aria-hidden="true" />
      <span className="provider-settings__provider-copy">
        <strong>{provider.label}</strong>
        <span>{provider.id}</span>
      </span>
      <span className="provider-settings__provider-meta">
        {provider.connected ? t('Connected') : provider.builtIn ? t('Built-in') : t('Custom')}
      </span>
      <ChevronRight size={14} aria-hidden="true" />
    </button>
  )
}

export function ConnectionBadge({ entry, configured }: { entry?: ProviderSettingsCatalogEntry; configured: boolean }) {
  const { t } = useI18n()
  const connected = entry?.connected === true
  return (
    <span className={`provider-settings__connection${connected ? ' is-connected' : configured ? ' is-disconnected' : ''}`}>
      <span aria-hidden="true" />
      {connected ? t('Connected') : configured ? t('Not connected') : t('Available')}
    </span>
  )
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function FormSection({ title, icon, children }: { title: string; icon?: ReactNode; children: ReactNode }) {
  const { t } = useI18n()
  return <section className="provider-settings__section"><h3>{icon}{t(title)}</h3>{children}</section>
}

export function FormGrid({ children }: { children: ReactNode }) {
  return <div className="provider-settings__form-grid">{children}</div>
}

export function FormField({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  const { t } = useI18n()
  const id = useId()
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<{ id?: string }>, { id })
    : children
  return <div className={`provider-settings__field${wide ? ' is-wide' : ''}`}><label htmlFor={id}>{t(label)}</label>{control}</div>
}

export function TriStateField({ label, value, onChange }: { label: string; value: boolean | null; onChange: (value: boolean | null) => void }) {
  const { t } = useI18n()
  return (
    <FormField label={label}>
      <select value={value === null ? 'inherit' : String(value)} onChange={(event) => onChange(event.target.value === 'inherit' ? null : event.target.value === 'true')}>
        <option value="inherit">{t('Unspecified')}</option>
        <option value="true">{t('Enabled')}</option>
        <option value="false">{t('Disabled')}</option>
      </select>
    </FormField>
  )
}

export function TimeoutField({
  label,
  value,
  allowFalse,
  onChange
}: {
  label: string
  value: number | false | null
  allowFalse?: boolean
  onChange: (value: number | false | null) => void
}) {
  const { t } = useI18n()
  const mode = value === null ? 'inherit' : value === false ? 'disabled' : 'value'
  return (
    <div className="provider-settings__timeout-field">
      <span>{t(label)}</span>
      <div>
        <select
          value={mode}
          onChange={(event) => onChange(event.target.value === 'inherit' ? null : event.target.value === 'disabled' ? false : 60000)}
        >
          <option value="inherit">{t('Unspecified')}</option>
          {allowFalse ? <option value="disabled">{t('Disabled')}</option> : null}
          <option value="value">{t('Milliseconds')}</option>
        </select>
        {mode === 'value' ? (
          <input type="number" min={1} step={1} value={value === false || value === null ? '' : value} onChange={(event) => onChange(numberFromInput(event.target.value))} />
        ) : null}
      </div>
    </div>
  )
}

export function InterleavedField({
  value,
  onChange
}: {
  value: ProviderSettingsModelDraft['interleaved']
  onChange: (value: ProviderSettingsModelDraft['interleaved']) => void
}) {
  const { t } = useI18n()
  const mode = value === null ? 'inherit' : typeof value === 'object' ? 'field' : typeof value === 'string' ? 'string' : String(value)
  return (
    <div className="provider-settings__interleaved">
      <FormField label="Interleaved">
        <select
          value={mode}
          onChange={(event) => {
            const next = event.target.value
            onChange(next === 'inherit' ? null : next === 'true' ? true : next === 'false' ? false : next === 'field' ? { field: '' } : '')
          }}
        >
          <option value="inherit">{t('Unspecified')}</option>
          <option value="true">{t('Enabled')}</option>
          <option value="false">{t('Disabled')}</option>
          <option value="field">{t('Field mapping')}</option>
          <option value="string">{t('String value')}</option>
        </select>
      </FormField>
      {mode === 'field' ? <input value={typeof value === 'object' && value !== null ? value.field : ''} onChange={(event) => onChange({ field: event.target.value })} placeholder="reasoning_content" /> : null}
      {mode === 'string' ? <input value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value)} /> : null}
    </div>
  )
}

export function NumberField({ label, value, step = '1', onChange }: { label: string; value: number | null; step?: string; onChange: (value: number | null) => void }) {
  return (
    <FormField label={label}>
      <input type="number" min={0} step={step} value={value ?? ''} onChange={(event) => onChange(numberFromInput(event.target.value))} />
    </FormField>
  )
}

export function HeaderEditor({ headers, onChange }: { headers: ProviderSettingsHeader[]; onChange: (headers: ProviderSettingsHeader[]) => void }) {
  const { t } = useI18n()
  return (
    <div className="provider-settings__headers">
      {headers.map((header, index) => (
        <div key={`${header.name}:${String(index)}`} className="provider-settings__header-row">
          <input
            value={header.name}
            onChange={(event) => {
              const next = [...headers]
              next[index] = { ...header, name: event.target.value, hasStoredValue: false }
              onChange(next)
            }}
            placeholder={t('Header name')}
            spellCheck={false}
          />
          <input
            type={header.hasStoredValue ? 'password' : 'text'}
            value={header.value}
            onChange={(event) => {
              const next = [...headers]
              next[index] = { ...header, value: event.target.value }
              onChange(next)
            }}
            placeholder={header.hasStoredValue ? t('Saved value unchanged') : t('Value')}
            spellCheck={false}
          />
          <button type="button" className="provider-settings__icon-button is-danger" onClick={() => onChange(headers.filter((_, itemIndex) => itemIndex !== index))} aria-label={`${t('Remove header')}: ${header.name || 'header'}`} title={t('Remove header')}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="provider-settings__add-row" onClick={() => onChange([...headers, { name: '', value: '', hasStoredValue: false }])}>
        <Plus size={14} /> {t('Add header')}
      </button>
    </div>
  )
}

export function JsonField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const { t } = useI18n()
  return (
    <label className="provider-settings__json-field">
      <span>{t(label)}</span>
      <textarea value={value} onChange={(event) => onChange(event.target.value)} rows={7} spellCheck={false} />
    </label>
  )
}

export function ConfirmDialog({ state, onCancel, onConfirm }: { state: ConfirmState; onCancel: () => void; onConfirm: () => void }) {
  const { t } = useI18n()
  const cancelButtonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => cancelButtonRef.current?.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [])
  return (
    <div className="provider-settings__overlay" role="presentation">
      <section className="provider-settings__confirm" role="alertdialog" aria-modal="true" aria-labelledby="provider-confirm-title">
        <h2 id="provider-confirm-title">{state.title}</h2>
        <p>{state.detail}</p>
        <div>
          <button ref={cancelButtonRef} type="button" onClick={onCancel}>{t('Cancel')}</button>
          <button type="button" className={state.danger ? 'is-danger' : 'is-primary'} onClick={onConfirm}>{state.confirmLabel}</button>
        </div>
      </section>
    </div>
  )
}

function numberFromInput(value: string): number | null {
  if (!value.trim()) {
    return null
  }
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function priceLabel(key: 'input' | 'output' | 'cacheRead' | 'cacheWrite'): string {
  if (key === 'cacheRead') return 'cache read'
  if (key === 'cacheWrite') return 'cache write'
  return key
}
