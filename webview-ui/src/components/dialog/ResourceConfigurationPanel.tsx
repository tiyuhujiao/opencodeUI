import { useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft, CheckCircle2, FilePenLine, LoaderCircle, Plus, ShieldCheck } from 'lucide-react'
import type {
  ResourceAgentMode,
  ResourceConfigurationKind,
  ResourceConfigurationScope,
  ResourceConfigurationSource,
  ResourceConfigurationValidation
} from '../../../../src/shared/resourceConfiguration'
import type { ResourceConfigurationControls } from '../../useResourceConfiguration'
import { useI18n } from '../../i18n'
import './resourceConfiguration.css'

type ResourceConfigurationPanelProps = {
  kind: ResourceConfigurationKind
  controls: ResourceConfigurationControls
}

const scopes: Array<{ value: ResourceConfigurationScope; label: string }> = [
  { value: 'workspace', label: 'Project' },
  { value: 'global', label: 'Global' },
  { value: 'other', label: 'Other' }
]

export function ResourceConfigurationPanel({ kind, controls }: ResourceConfigurationPanelProps) {
  const { t } = useI18n()
  const { state } = controls
  const formId = useId()
  const nameRef = useRef<HTMLInputElement | null>(null)
  const [creatingDefinition, setCreatingDefinition] = useState(false)
  const [name, setName] = useState('')
  const [mode, setMode] = useState<ResourceAgentMode>('primary')
  const formContextRef = useRef(`${kind}:${state.scope}`)
  const snapshot = state.snapshot
  const sources = snapshot?.sources.filter((source) => source.scope === state.scope) ?? []
  const busy = state.loading || state.action !== null || state.creating
  const canCreate = snapshot?.canCreate === true && state.scope !== 'other'
    && (state.scope !== 'workspace' || snapshot.workspaceAvailable)
  const definition = kind === 'agents' ? 'agent' : 'skill'
  const title = kind === 'agents' ? 'New agent' : 'New skill'

  useEffect(() => {
    const context = `${kind}:${state.scope}`
    if (formContextRef.current === context) {
      return
    }
    formContextRef.current = context
    setCreatingDefinition(false)
    setName('')
    setMode('primary')
  }, [kind, state.scope])

  useEffect(() => {
    if (creatingDefinition) {
      const frame = window.requestAnimationFrame(() => nameRef.current?.focus({ preventScroll: true }))
      return () => window.cancelAnimationFrame(frame)
    }
  }, [creatingDefinition])

  useEffect(() => {
    if (state.createdSource) {
      setCreatingDefinition(false)
      setName('')
    }
  }, [state.createdSource])

  return (
    <div className="resource-config">
      <div className="resource-config__toolbar">
        <fieldset className="resource-config__scopes" aria-label={t('Configuration scope')}>
          {scopes.map((scope) => (
            <button
              key={scope.value}
              type="button"
              aria-pressed={state.scope === scope.value}
              disabled={scope.value === 'workspace' && snapshot?.workspaceAvailable === false}
              onClick={() => controls.selectScope(scope.value)}
            >
              {t(scope.label)}
            </button>
          ))}
        </fieldset>
        {kind !== 'mcp' ? (
          <button
            type="button"
            className="icon-button resource-config__new"
            aria-label={t(title)}
            title={t(title)}
            disabled={!canCreate || busy}
            onClick={() => setCreatingDefinition(true)}
          >
            <Plus size={15} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="resource-config__body" aria-live="polite">
        {state.error ? <p className="resource-config__error" role="alert">{t(state.error)}</p> : null}
        {[...new Set(snapshot?.errors ?? [])].map((error) => (
          <p className="resource-config__error" role="alert" key={error}>{t(error)}</p>
        ))}

        {creatingDefinition ? (
          <form className="resource-config__form" onSubmit={(event) => {
            event.preventDefault()
            if (canCreate && !busy && name.trim()) {
              controls.createSource(definition, name.trim(), kind === 'agents' ? mode : undefined)
            }
          }}>
            <div className="resource-config__formHeading">
              <button
                type="button"
                className="icon-button"
                aria-label={t('Back to configuration files')}
                title={t('Back')}
                onClick={() => setCreatingDefinition(false)}
              >
                <ArrowLeft size={14} aria-hidden="true" />
              </button>
              <h3>{t(title)}</h3>
            </div>
            <label className="resource-config__field" htmlFor={`${formId}-name`}>
              <span>{t('Name')}</span>
              <input
                id={`${formId}-name`}
                ref={nameRef}
                value={name}
                onChange={(event) => setName(event.target.value)}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                maxLength={64}
                autoComplete="off"
                required
                disabled={state.creating}
              />
            </label>
            {kind === 'agents' ? (
              <label className="resource-config__field" htmlFor={`${formId}-mode`}>
                <span>{t('Agent mode')}</span>
                <select
                  id={`${formId}-mode`}
                  value={mode}
                  onChange={(event) => setMode(event.target.value as ResourceAgentMode)}
                  disabled={state.creating}
                >
                  <option value="primary">{t('Primary agent')}</option>
                  <option value="subagent">{t('Subagent')}</option>
                  <option value="all">{t('All modes')}</option>
                </select>
              </label>
            ) : null}
            <div className="resource-config__formActions">
              <button type="submit" disabled={!canCreate || busy || !name.trim()}>
                {state.creating ? <LoaderCircle className="resource-config__spinner" size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                {t(state.creating ? 'Creating...' : 'Create')}
              </button>
            </div>
          </form>
        ) : (
          <div className="resource-config__sources">
            {sources.map((source) => (
              <ConfigurationSource
                key={source.id}
                source={source}
                validation={state.validations[source.id]}
                busy={busy}
                pending={state.action?.sourceId === source.id ? state.action.operation : null}
                canCreate={canCreate}
                controls={controls}
              />
            ))}
            {sources.length === 0 ? (
              <div className="dialog__empty">{t(state.loading ? 'Loading configuration files...' : 'No configuration files')}</div>
            ) : null}
          </div>
        )}

        {state.createdSource ? <output className="resource-config__result">{t('Created {name}', { name: state.createdSource.name })}</output> : null}
        {snapshot?.truncated ? <output className="resource-config__notice">{t('Source list truncated')}</output> : null}
      </div>
    </div>
  )
}

type ConfigurationSourceProps = {
  source: ResourceConfigurationSource
  validation: ResourceConfigurationValidation | undefined
  busy: boolean
  pending: 'open' | 'validate' | 'create' | null
  canCreate: boolean
  controls: ResourceConfigurationControls
}

function ConfigurationSource({ source, validation, busy, pending, canCreate, controls }: ConfigurationSourceProps) {
  const { t } = useI18n()
  const canOpen = source.exists && Boolean(source.path)
  const canCreateConfig = source.kind === 'config' && !source.exists && Boolean(source.path)
    && source.scope !== 'other' && canCreate
  const diagnostics = [...new Map((validation?.diagnostics ?? []).map((diagnostic) => [
    `${diagnostic.line}:${diagnostic.column}:${diagnostic.message}`, diagnostic
  ])).values()]

  return (
    <div className="resource-config__source" aria-busy={pending !== null}>
      <div className="resource-config__sourceRow">
        {canOpen ? (
          <button
            type="button"
            className="resource-config__sourceMain"
            onClick={() => controls.openSource(source.id)}
            disabled={busy}
            title={t('Open configuration file')}
          >
            <span className="resource-config__name">{source.name}</span>
            <span className="resource-config__path">{source.path}</span>
          </button>
        ) : (
          <div className="resource-config__sourceMain">
            <span className="resource-config__name">{source.name}</span>
            <span className="resource-config__path">{source.path || t('No file path')}</span>
          </div>
        )}
        <div className="resource-config__sourceActions">
          {canOpen ? (
            <button
              type="button"
              className="icon-button"
              aria-label={t('Open {name}', { name: source.name })}
              title={t('Open configuration file')}
              onClick={() => controls.openSource(source.id)}
              disabled={busy}
            >
              {pending === 'open' ? <LoaderCircle className="resource-config__spinner" size={14} aria-hidden="true" /> : <FilePenLine size={14} aria-hidden="true" />}
            </button>
          ) : null}
          {source.kind === 'config' && canOpen ? (
            <button
              type="button"
              className="icon-button"
              aria-label={t('Check syntax: {name}', { name: source.name })}
              title={t('Check syntax')}
              onClick={() => controls.validateSource(source.id)}
              disabled={busy}
            >
              {pending === 'validate' ? <LoaderCircle className="resource-config__spinner" size={14} aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />}
            </button>
          ) : null}
          {canCreateConfig ? (
            <button
              type="button"
              className="icon-button"
              aria-label={t('Create {name}', { name: source.name })}
              title={t('Create configuration file')}
              onClick={() => controls.createSource('config')}
              disabled={busy}
            >
              <Plus size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      {!source.exists ? <span className="resource-config__sourceStatus">{t('Not created')}</span> : null}
      {validation ? (
        <div className="resource-config__validation">
          {validation.dirty ? <span className="resource-config__unsaved">{t('Not saved')}</span> : null}
          {validation.diagnostics.length === 0 ? (
            <span className="resource-config__valid"><CheckCircle2 size={12} aria-hidden="true" />{t('Syntax valid')}</span>
          ) : (
            <ul className="resource-config__diagnostics">
              {diagnostics.map((diagnostic) => (
                <li key={`${diagnostic.line}:${diagnostic.column}:${diagnostic.message}`}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => controls.openSource(source.id, diagnostic.line, diagnostic.column)}
                    title={t('Open diagnostic')}
                  >
                    <span className="resource-config__diagnosticLocation">{diagnostic.line}:{diagnostic.column}</span>
                    <span>{t(diagnostic.message)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  )
}
