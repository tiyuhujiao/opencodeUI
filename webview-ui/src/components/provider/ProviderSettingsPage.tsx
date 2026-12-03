import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ArrowLeft,
  Check,
  FileJson,
  Languages,
  LoaderCircle,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react'
import {
  isExtensionResponseMessage,
  type ProviderSettingsCatalogModel,
  type ProviderSettingsDraft,
  type ProviderSettingsScope,
  type ProviderSettingsSnapshot,
  type ProviderUpstreamModel
} from '../../../../src/shared/protocol'
import {
  cloneProviderDraft,
  createEmptyProviderDraft,
  createEmptyProviderModelDraft,
  createProviderFormGuard,
  providerDraftFromCatalog,
} from '../../providerSettings'
import { createRequestId, getVsCodeApi } from '../../vscodeApi'
import { useI18n } from '../../i18n'
import type { V2FormAnswer } from '../../../../src/shared/opencodeV2Form'
import {
  ProviderConnectDialog,
  type ProviderAuthFlow
} from './ProviderConnectDialog'
import './providerSettings.css'

import {
  AdvancedEditor,
  ConnectionBadge,
  ConfirmDialog,
  ModelsEditor,
  ProviderListItem,
  QuickSetupEditor,
  type ConfirmState
} from './ProviderSettingsEditors'
type ProviderSettingsPageProps = {
  onClose: () => void
  onCatalogChanged: () => void
}

type SettingsView = 'quick' | 'models' | 'advanced'

type PendingRequest = { generation?: number } & (
  | { kind: 'get'; scope: ProviderSettingsScope; preferredId?: string }
  | { kind: 'models'; providerId: string }
  | { kind: 'upstream-models'; providerId: string }
  | { kind: 'save'; providerId: string; draft: ProviderSettingsDraft }
  | { kind: 'delete'; providerId: string }
  | { kind: 'open' }
  | { kind: 'auth-api'; providerId: string; flowId: string }
  | { kind: 'auth-authorize'; providerId: string; method: number; flowId: string }
  | { kind: 'auth-callback'; providerId: string; flowId: string; attemptID?: string }
  | { kind: 'auth-disconnect'; providerId: string; flowId: string }
  | { kind: 'auth-open-external'; url: string; flowId: string }
)

export function ProviderSettingsPage({ onClose, onCatalogChanged }: ProviderSettingsPageProps) {
  const { language, setLanguage, t } = useI18n()
  const [scope, setScope] = useState<ProviderSettingsScope>('global')
  const [snapshot, setSnapshot] = useState<ProviderSettingsSnapshot | null>(null)
  const [selectedProviderId, setSelectedProviderId] = useState('')
  const [draft, setDraft] = useState<ProviderSettingsDraft | null>(null)
  const [view, setView] = useState<SettingsView>('quick')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [openingConfig, setOpeningConfig] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [mobileListOnly, setMobileListOnly] = useState(true)
  const [catalogModels, setCatalogModels] = useState<Map<string, ProviderSettingsCatalogModel[]>>(new Map())
  const [loadingCatalogProvider, setLoadingCatalogProvider] = useState<string | null>(null)
  const [upstreamModels, setUpstreamModels] = useState<null | {
    providerId: string
    endpoint: string
    models: ProviderUpstreamModel[]
  }>(null)
  const [loadingUpstreamProvider, setLoadingUpstreamProvider] = useState<string | null>(null)
  const [upstreamError, setUpstreamError] = useState<string | null>(null)
  const [authFlow, setAuthFlowState] = useState<ProviderAuthFlow | null>(null)
  const authFlowRef = useRef<ProviderAuthFlow | null>(null)

  const setAuthFlow = useCallback((next: ProviderAuthFlow | null | ((current: ProviderAuthFlow | null) => ProviderAuthFlow | null)) => {
    const value = typeof next === 'function' ? next(authFlowRef.current) : next
    authFlowRef.current = value
    setAuthFlowState(value)
  }, [])

  const pendingRequestsRef = useRef<Map<string, PendingRequest>>(new Map())
  const pendingActionRef = useRef<(() => void) | null>(null)
  const baselineRef = useRef('')
  const draftRef = useRef<ProviderSettingsDraft | null>(null)
  const selectedProviderIdRef = useRef('')
  const originalModelIdsRef = useRef<Set<string>>(new Set())
  const formGuardRef = useRef(createProviderFormGuard())
  const snapshotRef = useRef<ProviderSettingsSnapshot | null>(null)
  const latestSnapshotRequestRef = useRef('')

  const isDirty = useMemo(
    () => Boolean(draft) && JSON.stringify(draft) !== baselineRef.current,
    [draft]
  )

  const setLoadedDraft = useCallback((next: ProviderSettingsDraft | null, selectedId: string) => {
    formGuardRef.current.edited()
    const cloned = next ? cloneProviderDraft(next) : null
    draftRef.current = cloned
    selectedProviderIdRef.current = selectedId
    baselineRef.current = cloned ? JSON.stringify(cloned) : ''
    originalModelIdsRef.current = new Set(cloned?.models.map((model) => model.id) ?? [])
    setUpstreamModels(null)
    setLoadingUpstreamProvider(null)
    setUpstreamError(null)
    setDraft(cloned)
    setSelectedProviderId(selectedId)
  }, [])

  const updateDraft = useCallback((next: ProviderSettingsDraft) => {
    formGuardRef.current.edited()
    draftRef.current = next
    setDraft(next)
  }, [])

  const applySnapshot = useCallback(
    (next: ProviderSettingsSnapshot, preferredId?: string, keepMobileDetail = false) => {
      snapshotRef.current = next
      setSnapshot(next)
      setScope(next.scope)
      const availableIds = new Set(next.catalog.map((entry) => entry.id))
      const candidate = preferredId && availableIds.has(preferredId) ? preferredId : ''
      const configured = next.configured.find((provider) => provider.id === candidate)
      const catalog = next.catalog.find((provider) => provider.id === candidate)
      setLoadedDraft(configured ?? (catalog ? providerDraftFromCatalog(catalog) : null), candidate)
      if (!keepMobileDetail) {
        setMobileListOnly(true)
      }
    },
    [setLoadedDraft]
  )

  const postRequest = useCallback((message: Record<string, unknown>, pending: PendingRequest) => {
    const vscode = getVsCodeApi()
    if (!vscode) {
      setError('Not running in VS Code')
      setLoading(false)
      return
    }
    const requestId = createRequestId()
    pendingRequestsRef.current.set(requestId, { ...pending, generation: formGuardRef.current.capture() })
    if (pending.kind === 'get') latestSnapshotRequestRef.current = requestId
    vscode.postMessage({ ...message, requestId })
  }, [])

  const cancelAuthFlow = useCallback((flow: ProviderAuthFlow | null) => {
    if (!flow) return
    for (const [requestId, pending] of pendingRequestsRef.current) {
      if ('flowId' in pending && pending.flowId === flow.id) pendingRequestsRef.current.delete(requestId)
    }
    if (flow.methodIndex !== null && (flow.authorization || flow.busy === 'authorize' || flow.busy === 'callback')) {
      getVsCodeApi()?.postMessage({
        type: 'provider.auth.oauth.cancel', requestId: createRequestId(),
        payload: {
          providerId: flow.entry.id, method: flow.methodIndex, flowId: flow.id,
          ...(flow.authorization?.attemptID ? { attemptID: flow.authorization.attemptID } : {})
        }
      })
    }
  }, [])

  const closeAuthFlow = useCallback(() => {
    cancelAuthFlow(authFlowRef.current)
    setAuthFlow(null)
  }, [cancelAuthFlow, setAuthFlow])

  useEffect(() => () => {
    cancelAuthFlow(authFlowRef.current)
    authFlowRef.current = null
  }, [cancelAuthFlow])

  const requestSnapshot = useCallback(
    (targetScope: ProviderSettingsScope, forceRefresh = false, preferredId?: string, sourceId?: string) => {
      setError(null)
      setNotice(null)
      if (forceRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      postRequest(
        {
          type: 'provider.settings.get',
          payload: {
            scope: targetScope,
            forceRefresh,
            sourceId: sourceId ?? (snapshotRef.current?.scope === targetScope ? snapshotRef.current.sourceId : undefined)
          }
        },
        { kind: 'get', scope: targetScope, preferredId }
      )
    },
    [postRequest]
  )

  useEffect(() => {
    requestSnapshot('global')
  }, [requestSnapshot])

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      const message = event.data
      if (!isExtensionResponseMessage(message)) {
        return
      }
      const pending = pendingRequestsRef.current.get(message.requestId)
      if (!pending) {
        return
      }
      pendingRequestsRef.current.delete(message.requestId)
      if (pending.kind === 'get' && message.requestId !== latestSnapshotRequestRef.current) return
      if ('flowId' in pending && pending.flowId !== authFlowRef.current?.id) return

      if (message.type === 'webview.error' && !message.ok) {
        if (
          pending.kind === 'auth-api'
          || pending.kind === 'auth-authorize'
          || pending.kind === 'auth-callback'
          || pending.kind === 'auth-disconnect'
          || pending.kind === 'auth-open-external'
        ) {
          setAuthFlow((current) => current ? {
            ...current,
            busy: pending.kind === 'auth-open-external' ? current.busy : null,
            authorization: pending.kind === 'auth-callback' ? null : current.authorization,
            openingUrl: false,
            error: message.error
          } : current)
          return
        }
        setError(message.error)
        if (pending.kind === 'get') {
          setLoading(false)
          setRefreshing(false)
        } else if (pending.kind === 'models') {
          setLoadingCatalogProvider(null)
        } else if (pending.kind === 'upstream-models') {
          setLoadingUpstreamProvider(null)
          setUpstreamError(message.error)
        } else if (pending.kind === 'save') {
          setSaving(false)
        } else if (pending.kind === 'delete') {
          setDeleting(false)
        } else if (pending.kind === 'open') {
          setOpeningConfig(false)
        }
        return
      }

      if (pending.kind === 'get' && message.type === 'provider.settings.get.response' && message.ok) {
        if (pending.generation !== undefined && formGuardRef.current.accepts(pending.generation)) {
          applySnapshot(message.payload, pending.preferredId)
        } else {
          setNotice('Newer edits were preserved. Refresh after saving or discarding them.')
        }
        setLoading(false)
        setRefreshing(false)
        return
      }
      if (pending.kind === 'models' && message.type === 'provider.settings.models.response' && message.ok) {
        setCatalogModels((current) => new Map(current).set(message.payload.providerId, message.payload.models))
        setLoadingCatalogProvider(null)
        return
      }
      if (
        pending.kind === 'upstream-models'
        && message.type === 'provider.settings.upstreamModels.response'
        && message.ok
      ) {
        if (pending.generation !== undefined && formGuardRef.current.accepts(pending.generation)) {
          setUpstreamModels(message.payload)
        }
        setLoadingUpstreamProvider(null)
        setUpstreamError(null)
        return
      }
      if (pending.kind === 'save' && message.type === 'provider.settings.save.response' && message.ok) {
        const accepts = pending.generation !== undefined && formGuardRef.current.accepts(pending.generation)
        if (accepts) {
          applySnapshot(message.payload, pending.providerId, true)
        } else if (snapshotRef.current?.scope === message.payload.scope && snapshotRef.current.sourceId === message.payload.sourceId) {
          snapshotRef.current = message.payload
          setSnapshot(message.payload)
          if (draftRef.current?.id === pending.providerId) baselineRef.current = JSON.stringify(pending.draft)
        }
        setSaving(false)
        setNotice(accepts ? 'Provider saved' : 'Provider saved; newer edits are still unsaved')
        onCatalogChanged()
        return
      }
      if (pending.kind === 'delete' && message.type === 'provider.settings.delete.response' && message.ok) {
        if (pending.generation !== undefined && formGuardRef.current.accepts(pending.generation)) {
          applySnapshot(message.payload)
        }
        setDeleting(false)
        setNotice('Provider removed from this scope')
        onCatalogChanged()
        return
      }
      if (pending.kind === 'open' && message.type === 'provider.settings.openConfig.response' && message.ok) {
        setOpeningConfig(false)
        setNotice(`Opened ${message.payload.path}`)
        return
      }
      if (pending.kind === 'auth-authorize' && message.type === 'provider.auth.oauth.authorize.response' && message.ok) {
        if (message.payload.flowId !== undefined && message.payload.flowId !== pending.flowId) return
        const authorization = message.payload.authorization
        setAuthFlow((current) => current && current.id === pending.flowId ? {
          ...current,
          methodIndex: pending.method,
          authorization,
          busy: authorization.method === 'auto' ? 'callback' : null,
          error: null
        } : current)
        if (authorization.method === 'auto') {
          postRequest(
            {
              type: 'provider.auth.oauth.callback',
              payload: {
                providerId: pending.providerId, method: pending.method, flowId: pending.flowId,
                ...(authorization.attemptID ? { attemptID: authorization.attemptID } : {})
              }
            },
            { kind: 'auth-callback', providerId: pending.providerId, flowId: pending.flowId, attemptID: authorization.attemptID }
          )
        }
        return
      }
      if (pending.kind === 'auth-open-external' && message.type === 'provider.auth.openExternal.response' && message.ok) {
        setAuthFlow((current) => current ? { ...current, openingUrl: false, error: null } : current)
        return
      }
      if (pending.kind === 'auth-api' && message.type === 'provider.auth.api.response' && message.ok) {
        setAuthFlow(null)
        requestSnapshot(scope, true)
        setNotice(`${message.payload.providerId} connected`)
        onCatalogChanged()
        return
      }
      if (pending.kind === 'auth-callback' && message.type === 'provider.auth.oauth.callback.response' && message.ok) {
        if ((message.payload.flowId !== undefined && message.payload.flowId !== pending.flowId)
          || (pending.attemptID !== undefined && message.payload.attemptID !== pending.attemptID)) return
        setAuthFlow(null)
        requestSnapshot(scope, true)
        setNotice(`${message.payload.providerId} signed in`)
        onCatalogChanged()
        return
      }
      if (pending.kind === 'auth-disconnect' && message.type === 'provider.auth.disconnect.response' && message.ok) {
        setAuthFlow(null)
        requestSnapshot(scope, true)
        setNotice(`${message.payload.providerId} credential removed`)
        onCatalogChanged()
      }
    }

    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [applySnapshot, onCatalogChanged, postRequest, requestSnapshot, scope, setAuthFlow])

  const runAfterDiscard = useCallback((action: () => void) => {
    const current = draftRef.current
    if (current && JSON.stringify(current) !== baselineRef.current) {
      pendingActionRef.current = action
      setConfirm({
        title: t('Discard unsaved changes?'),
        detail: t('Changes in the current provider have not been saved.'),
        confirmLabel: t('Discard'),
        danger: true
      })
      return
    }
    action()
  }, [t])

  const selectProvider = useCallback(
    (providerId: string) => {
      const catalog = snapshot?.catalog.find((provider) => provider.id === providerId)
      if (catalog?.builtIn) {
        const methods = catalog.authMethods.length > 0 ? catalog.authMethods : [{ type: 'api' as const }]
        cancelAuthFlow(authFlowRef.current)
        setAuthFlow({
          id: createRequestId(),
          entry: catalog,
          methodIndex: methods.length === 1 ? 0 : null,
          authorization: null,
          busy: null,
          openingUrl: false,
          error: null
        })
        return
      }
      runAfterDiscard(() => {
        const configured = snapshot?.configured.find((provider) => provider.id === providerId)
        setLoadedDraft(configured ?? (catalog ? providerDraftFromCatalog(catalog) : null), providerId)
        setView('quick')
        setError(null)
        setNotice(null)
        setMobileListOnly(false)
      })
    },
    [cancelAuthFlow, runAfterDiscard, setAuthFlow, setLoadedDraft, snapshot]
  )

  const createCustomProvider = useCallback(() => {
    runAfterDiscard(() => {
      const next = createEmptyProviderDraft()
      next.models = [createEmptyProviderModelDraft()]
      setLoadedDraft(next, '__new__')
      originalModelIdsRef.current = new Set()
      setView('quick')
      setMobileListOnly(false)
      setError(null)
      setNotice(null)
    })
  }, [runAfterDiscard, setLoadedDraft])

  const requestSave = useCallback(() => {
    if (!snapshot || !draftRef.current || saving) {
      return
    }
    setSaving(true)
    setError(null)
    setNotice(null)
    postRequest(
      {
        type: 'provider.settings.save',
        payload: {
          scope,
          sourceId: snapshot.sourceId,
          revision: snapshot.revision,
          draft: draftRef.current
        }
      },
      { kind: 'save', providerId: draftRef.current.id, draft: cloneProviderDraft(draftRef.current) }
    )
  }, [postRequest, saving, scope, snapshot])

  const confirmDeleteProvider = useCallback(() => {
    const current = draftRef.current
    if (!snapshot || !current?.originalId || deleting) {
      return
    }
    const providerId = current.originalId
    pendingActionRef.current = () => {
      setDeleting(true)
      setError(null)
      postRequest(
        {
          type: 'provider.settings.delete',
          payload: {
            scope,
            sourceId: snapshot.sourceId,
            revision: snapshot.revision,
            providerId
          }
        },
        { kind: 'delete', providerId }
      )
    }
    setConfirm({
      title: `Remove ${current.name || current.id}?`,
      detail: `The provider block will be removed from ${scope} opencode.json. Stored credentials are kept.`,
      confirmLabel: 'Remove provider',
      danger: true
    })
  }, [deleting, postRequest, scope, snapshot])

  const requestCatalogModels = useCallback(
    (providerId: string, forceRefresh = false) => {
      if (!providerId || loadingCatalogProvider) {
        return
      }
      setLoadingCatalogProvider(providerId)
      setError(null)
      postRequest(
        {
          type: 'provider.settings.models',
          payload: { providerId, forceRefresh }
        },
        { kind: 'models', providerId }
      )
    },
    [loadingCatalogProvider, postRequest]
  )

  const requestUpstreamModels = useCallback(
    (endpoint: string) => {
      const current = draftRef.current
      if (!current?.id || loadingUpstreamProvider) {
        return
      }
      setLoadingUpstreamProvider(current.id)
      setUpstreamModels(null)
      setUpstreamError(null)
      setError(null)
      postRequest(
        {
          type: 'provider.settings.upstreamModels',
          payload: { scope, sourceId: snapshotRef.current?.sourceId, draft: current, endpoint }
        },
        { kind: 'upstream-models', providerId: current.id }
      )
    },
    [loadingUpstreamProvider, postRequest, scope]
  )

  const selectAuthMethod = useCallback((methodIndex: number | null) => {
    cancelAuthFlow(authFlowRef.current)
    setAuthFlow((current) => current ? {
      ...current,
      id: createRequestId(),
      methodIndex,
      authorization: null,
      busy: null,
      openingUrl: false,
      error: null
    } : current)
  }, [cancelAuthFlow, setAuthFlow])

  const requestApiConnect = useCallback((method: number, key: string, metadata: V2FormAnswer) => {
    const current = authFlowRef.current
    const providerId = current?.entry.id
    if (!current || !providerId || current.busy) {
      return
    }
    setAuthFlow((current) => current ? { ...current, methodIndex: method, busy: 'api', error: null } : current)
    postRequest(
      { type: 'provider.auth.api', payload: { providerId, key, metadata } },
      { kind: 'auth-api', providerId, flowId: current.id }
    )
  }, [postRequest, setAuthFlow])

  const requestOAuthAuthorize = useCallback((method: number, inputs: V2FormAnswer) => {
    const current = authFlowRef.current
    const providerId = current?.entry.id
    if (!current || !providerId || current.busy) {
      return
    }
    cancelAuthFlow(current)
    const flowId = createRequestId()
    setAuthFlow((current) => current ? {
      ...current,
      id: flowId,
      methodIndex: method,
      authorization: null,
      busy: 'authorize',
      error: null
    } : current)
    postRequest(
      { type: 'provider.auth.oauth.authorize', payload: { providerId, method, inputs, flowId } },
      { kind: 'auth-authorize', providerId, method, flowId }
    )
  }, [cancelAuthFlow, postRequest, setAuthFlow])

  const requestOAuthCallback = useCallback((code?: string) => {
    const current = authFlowRef.current
    const providerId = current?.entry.id
    const method = current?.methodIndex
    if (!current?.authorization || !providerId || method === null || method === undefined || current.busy) {
      return
    }
    setAuthFlow((current) => current ? { ...current, busy: 'callback', error: null } : current)
    postRequest(
      {
        type: 'provider.auth.oauth.callback',
        payload: { providerId, method, flowId: current.id, ...(code ? { code } : {}),
          ...(current.authorization.attemptID ? { attemptID: current.authorization.attemptID } : {}) }
      },
      { kind: 'auth-callback', providerId, flowId: current.id, attemptID: current.authorization.attemptID }
    )
  }, [postRequest, setAuthFlow])

  const reopenAuthUrl = useCallback(() => {
    const current = authFlowRef.current
    const url = current?.authorization?.url
    if (!current || !url || current.openingUrl) {
      return
    }
    setAuthFlow((current) => current ? { ...current, openingUrl: true, error: null } : current)
    postRequest(
      { type: 'provider.auth.openExternal', payload: { url } },
      { kind: 'auth-open-external', url, flowId: current.id }
    )
  }, [postRequest, setAuthFlow])

  const disconnectProvider = useCallback(() => {
    const current = authFlowRef.current
    const providerId = current?.entry.id
    if (!current || !providerId || current.busy) {
      return
    }
    setAuthFlow((current) => current ? { ...current, busy: 'disconnect', error: null } : current)
    postRequest(
      { type: 'provider.auth.disconnect', payload: { providerId } },
      { kind: 'auth-disconnect', providerId, flowId: current.id }
    )
  }, [postRequest, setAuthFlow])

  const editProviderOverrides = useCallback(() => {
    const entry = authFlow?.entry
    if (!entry) {
      return
    }
    closeAuthFlow()
    runAfterDiscard(() => {
      const configured = snapshot?.configured.find((provider) => provider.id === entry.id)
      setLoadedDraft(configured ?? providerDraftFromCatalog(entry), entry.id)
      setView('quick')
      setMobileListOnly(false)
      setError(null)
      setNotice(null)
    })
  }, [authFlow, closeAuthFlow, runAfterDiscard, setLoadedDraft, snapshot])

  const visibleProviders = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    if (!normalizedQuery) {
      return snapshot?.catalog ?? []
    }
    return (snapshot?.catalog ?? []).filter((provider) =>
      `${provider.label} ${provider.id} ${provider.source}`.toLowerCase().includes(normalizedQuery)
    )
  }, [query, snapshot])

  const selectedCatalogEntry = snapshot?.catalog.find((entry) => entry.id === draft?.id)
  const customModelsValid = !draft?.custom || (draft.models.length > 0 && draft.models.every((model) => model.id.trim().length > 0))
  const canSave = Boolean(draft?.id.trim()) && customModelsValid && !saving && !deleting && (isDirty || draft?.originalId === null)

  return (
    <main className="provider-settings" aria-label={t('Provider settings')}>
      <header className="provider-settings__header">
        <button
          type="button"
          className="provider-settings__icon-button"
          onClick={() => runAfterDiscard(onClose)}
          aria-label={t('Back to chat')}
          title={t('Back to chat')}
        >
          <ArrowLeft size={17} aria-hidden="true" />
        </button>
        <div className="provider-settings__heading">
          <Settings2 size={16} aria-hidden="true" />
          <strong>{t('Provider settings')}</strong>
        </div>
        <div className="provider-settings__header-actions">
          <button
            type="button"
            className={`provider-settings__icon-button${openingConfig ? ' is-loading' : ''}`}
            onClick={() => {
              setOpeningConfig(true)
              setError(null)
              postRequest({ type: 'provider.settings.openConfig', payload: { scope, sourceId: snapshot?.sourceId } }, { kind: 'open' })
            }}
            disabled={openingConfig || (scope === 'workspace' && snapshot?.workspaceAvailable === false)}
            aria-label={t('Open opencode config')}
            title={t('Open opencode config')}
          >
            <FileJson size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`provider-settings__icon-button${refreshing ? ' is-loading' : ''}`}
            onClick={() => runAfterDiscard(() => requestSnapshot(scope, true, selectedProviderIdRef.current))}
            disabled={loading || refreshing || saving || deleting}
            aria-label={t('Refresh providers')}
            title={t('Refresh providers')}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
          <label className="provider-settings__language" title={t('Interface language')}>
            <Languages size={14} aria-hidden="true" />
            <select
              value={language}
              onChange={(event) => setLanguage(event.target.value === 'zh-CN' ? 'zh-CN' : 'en')}
              aria-label={t('Interface language')}
            >
              <option value="zh-CN">简体中文</option>
              <option value="en">English</option>
            </select>
          </label>
        </div>
      </header>

      <div className="provider-settings__scope-row">
        <fieldset className="provider-settings__segmented">
          <legend className="provider-settings__sr-only">{t('Configuration scope')}</legend>
          {(['global', 'workspace'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={scope === value ? 'is-selected' : ''}
              disabled={loading || refreshing || saving || deleting || (value === 'workspace' && snapshot?.workspaceAvailable === false)}
              onClick={() => {
                if (value !== scope) {
                  runAfterDiscard(() => requestSnapshot(value))
                }
              }}
            >
              {value === 'global' ? t('Global') : t('Workspace')}
            </button>
          ))}
        </fieldset>
        {snapshot?.sources && snapshot.sources.length > 0 ? (
          <label className="provider-settings__source">
            <span className="provider-settings__sr-only">{t('Configuration source')}</span>
            <select
              aria-label={t('Configuration source')}
              title={snapshot.path}
              value={snapshot.sourceId ?? ''}
              disabled={loading || refreshing || saving || deleting}
              onChange={(event) => {
                const sourceId = event.target.value
                runAfterDiscard(() => requestSnapshot(scope, false, selectedProviderIdRef.current, sourceId))
              }}
            >
              <option value="">{t('Highest priority source')}</option>
              {snapshot.sources.map((source) => <option key={source.id} value={source.id}>{source.path}</option>)}
            </select>
          </label>
        ) : <span className="provider-settings__path" title={snapshot?.path}>{snapshot?.path || t('No workspace config')}</span>}
      </div>

      {error ? <div className="provider-settings__banner is-error">{t(error)}</div> : null}
      {notice ? (
        <div className="provider-settings__banner is-success">
          <Check size={14} aria-hidden="true" />
          <span>{t(notice)}</span>
        </div>
      ) : null}

      <fieldset className={`provider-settings__body${mobileListOnly ? ' is-mobile-list' : ''}`} disabled={loading || refreshing || saving || deleting}>
        <aside className="provider-settings__sidebar">
          <div className="provider-settings__search-row">
            <label className="provider-settings__search">
              <Search size={14} aria-hidden="true" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('Search providers')}
                aria-label={t('Search providers')}
              />
            </label>
            <button
              type="button"
              className="provider-settings__icon-button"
              onClick={createCustomProvider}
              aria-label={t('Add custom provider')}
              title={t('Add custom provider')}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="provider-settings__provider-list" role="listbox" aria-label={t('Providers')}>
            {loading ? (
              <div className="provider-settings__empty"><LoaderCircle className="is-spinning" size={18} /></div>
            ) : visibleProviders.length === 0 ? (
              <div className="provider-settings__empty">{t('No providers')}</div>
            ) : (
              visibleProviders.map((provider) => (
                <ProviderListItem
                  key={provider.id}
                  provider={provider}
                  selected={provider.id === selectedProviderId}
                  onSelect={() => selectProvider(provider.id)}
                />
              ))
            )}
          </div>
        </aside>

        <section className="provider-settings__detail" aria-label={t('Provider editor')}
          onInputCapture={() => formGuardRef.current.edited()}
          onChangeCapture={() => formGuardRef.current.edited()}
        >
          {draft ? (
            <>
              <div className="provider-settings__detail-header">
                <button
                  type="button"
                  className="provider-settings__mobile-back"
                  onClick={() => setMobileListOnly(true)}
                  aria-label={t('Back to provider list')}
                  title={t('Back to provider list')}
                >
                  <ArrowLeft size={15} aria-hidden="true" />
                </button>
                <div className="provider-settings__provider-title">
                  <div>
                    <strong>{draft.name || draft.id || t('New provider')}</strong>
                    <span>{draft.id || t('Custom provider')}</span>
                  </div>
                  <ConnectionBadge entry={selectedCatalogEntry} configured={Boolean(draft.originalId)} />
                </div>
                <div className="provider-settings__detail-actions">
                  {draft.originalId ? (
                    <button
                      type="button"
                      className="provider-settings__icon-button is-danger"
                      onClick={confirmDeleteProvider}
                      disabled={deleting || saving}
                      aria-label={t('Remove provider')}
                      title={t('Remove provider')}
                    >
                      {deleting ? <LoaderCircle className="is-spinning" size={15} /> : <Trash2 size={15} />}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="provider-settings__save"
                    onClick={requestSave}
                    disabled={!canSave}
                  >
                    {saving ? <LoaderCircle className="is-spinning" size={15} /> : <Save size={15} />}
                    <span>{saving ? t('Saving') : t('Save')}</span>
                  </button>
                </div>
              </div>

              {view !== 'quick' ? (
                <div className="provider-settings__subview-header">
                  <button type="button" onClick={() => setView('quick')}>
                    <ArrowLeft size={14} aria-hidden="true" />
                    {t('Quick setup')}
                  </button>
                  <strong>{view === 'models' ? `${t('Models')} (${String(draft.models.length)})` : t('Advanced configuration')}</strong>
                </div>
              ) : null}

              <div className="provider-settings__editor-scroll">
                {view === 'quick' ? (
                  <QuickSetupEditor
                    draft={draft}
                    catalog={selectedCatalogEntry}
                    originalModelIds={originalModelIdsRef.current}
                    upstreamModels={upstreamModels?.providerId === draft.id ? upstreamModels : null}
                    loadingUpstream={loadingUpstreamProvider === draft.id}
                    upstreamError={upstreamError}
                    onRequestUpstream={requestUpstreamModels}
                    onChange={updateDraft}
                    onManageModels={() => setView('models')}
                    onAdvanced={() => setView('advanced')}
                    onConfirm={(state, action) => {
                      pendingActionRef.current = action
                      setConfirm(state)
                    }}
                  />
                ) : null}
                {view === 'advanced' ? <AdvancedEditor draft={draft} catalog={selectedCatalogEntry} onChange={updateDraft} /> : null}
                {view === 'models' ? (
                  <ModelsEditor
                    key={`${scope}:${selectedProviderId}`}
                    draft={draft}
                    originalModelIds={originalModelIdsRef.current}
                    catalogModels={catalogModels.get(draft.id)}
                    loadingCatalog={loadingCatalogProvider === draft.id}
                    onRequestCatalog={() => requestCatalogModels(draft.id)}
                    onChange={updateDraft}
                    onConfirm={(state, action) => {
                      pendingActionRef.current = action
                      setConfirm(state)
                    }}
                  />
                ) : null}
              </div>
            </>
          ) : (
            <div className="provider-settings__empty">{t('Select a provider')}</div>
          )}
        </section>
      </fieldset>

      {confirm ? (
        <ConfirmDialog
          state={confirm}
          onCancel={() => {
            pendingActionRef.current = null
            setConfirm(null)
          }}
          onConfirm={() => {
            const action = pendingActionRef.current
            pendingActionRef.current = null
            setConfirm(null)
            action?.()
          }}
        />
      ) : null}
      {authFlow ? (
        <ProviderConnectDialog
          flow={authFlow}
          onClose={closeAuthFlow}
          onSelectMethod={selectAuthMethod}
          onApiConnect={requestApiConnect}
          onAuthorize={requestOAuthAuthorize}
          onCallback={requestOAuthCallback}
          onOpenExternal={reopenAuthUrl}
          onDisconnect={disconnectProvider}
          onAdvanced={editProviderOverrides}
        />
      ) : null}
    </main>
  )
}
