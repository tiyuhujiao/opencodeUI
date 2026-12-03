import type {
  ExtensionResponseMessage,
  ResourceConfigurationCreateRequest,
  ResourceConfigurationListRequest,
  ResourceConfigurationOpenRequest,
  ResourceConfigurationValidateRequest
} from '../../src/shared/protocol'
import type {
  ResourceAgentMode,
  ResourceConfigurationKind,
  ResourceConfigurationScope,
  ResourceConfigurationSnapshot,
  ResourceConfigurationSource,
  ResourceConfigurationValidation,
  ResourceDefinitionKind
} from '../../src/shared/resourceConfiguration'

export type ResourceConfigurationRequest =
  | ResourceConfigurationListRequest
  | ResourceConfigurationOpenRequest
  | ResourceConfigurationCreateRequest
  | ResourceConfigurationValidateRequest

type ResourceConfigurationAction = {
  requestId: string
  operation: 'open' | 'create' | 'validate'
  sourceId?: string
}

export type ResourceConfigurationState = {
  kind: ResourceConfigurationKind | null
  scope: ResourceConfigurationScope
  snapshot: ResourceConfigurationSnapshot | null
  loading: boolean
  creating: boolean
  action: ResourceConfigurationAction | null
  error: string | null
  createdSource: ResourceConfigurationSource | null
  validations: Record<string, ResourceConfigurationValidation>
}

type PendingRequest = {
  request: ResourceConfigurationRequest
  generation: number
  kind: ResourceConfigurationKind
  scope: ResourceConfigurationScope
}

export function initialResourceConfigurationState(): ResourceConfigurationState {
  return {
    kind: null,
    scope: 'workspace',
    snapshot: null,
    loading: false,
    creating: false,
    action: null,
    error: null,
    createdSource: null,
    validations: {}
  }
}

export class ResourceConfigurationStateController {
  state = initialResourceConfigurationState()
  private generation = 0
  private readonly pending = new Map<string, PendingRequest>()

  constructor(private readonly onChange: (state: ResourceConfigurationState) => void) {}

  activate(kind: ResourceConfigurationKind | null) {
    this.generation += 1
    this.replace({
      ...initialResourceConfigurationState(),
      kind,
      scope: this.state.scope,
      creating: this.hasPendingCreate()
    })
  }

  selectScope(scope: ResourceConfigurationScope): boolean {
    if (!this.state.kind || scope === this.state.scope
      || (scope === 'workspace' && this.state.snapshot?.workspaceAvailable === false)) {
      return false
    }
    this.generation += 1
    this.replace({
      ...this.state,
      scope,
      loading: false,
      action: null,
      error: null,
      createdSource: null,
      validations: {}
    })
    return true
  }

  list(requestId: string): ResourceConfigurationListRequest | null {
    const kind = this.state.kind
    if (!kind || this.state.loading || this.state.action?.operation === 'create') {
      return null
    }
    this.generation += 1
    const request: ResourceConfigurationListRequest = {
      type: 'resources.config.list',
      requestId,
      payload: { kind }
    }
    this.register(request)
    this.replace({
      ...this.state,
      loading: true,
      action: null,
      error: null,
      createdSource: null,
      validations: {}
    })
    return request
  }

  open(requestId: string, sourceId: string, line?: number, column?: number): ResourceConfigurationOpenRequest | null {
    const source = this.findSource(sourceId)
    const kind = this.state.kind
    if (!kind || !source?.exists || !source.path || !this.canStartAction()) {
      return null
    }
    const request: ResourceConfigurationOpenRequest = {
      type: 'resources.config.open',
      requestId,
      payload: {
        kind,
        sourceId,
        ...(line === undefined ? {} : { line }),
        ...(column === undefined ? {} : { column })
      }
    }
    this.startAction(request, 'open', sourceId)
    return request
  }

  validate(requestId: string, sourceId: string): ResourceConfigurationValidateRequest | null {
    const source = this.findSource(sourceId)
    const kind = this.state.kind
    if (!kind || source?.kind !== 'config' || !source.exists || !source.path || !this.canStartAction()) {
      return null
    }
    const request: ResourceConfigurationValidateRequest = {
      type: 'resources.config.validate',
      requestId,
      payload: { kind, sourceId }
    }
    this.startAction(request, 'validate', sourceId)
    return request
  }

  create(
    requestId: string,
    kind: ResourceDefinitionKind,
    name?: string,
    mode?: ResourceAgentMode
  ): ResourceConfigurationCreateRequest | null {
    const scope = this.state.scope
    if (!this.state.kind || scope === 'other' || !this.state.snapshot?.canCreate
      || (scope === 'workspace' && !this.state.snapshot.workspaceAvailable)
      || !this.canStartAction() || this.hasPendingCreate()
      || (kind !== 'config' && !name?.trim())) {
      return null
    }
    const request: ResourceConfigurationCreateRequest = {
      type: 'resources.config.create',
      requestId,
      payload: {
        kind,
        scope,
        ...(kind === 'config' ? {} : { name: name?.trim() }),
        ...(kind === 'agent' && mode ? { mode } : {})
      }
    }
    this.startAction(request, 'create')
    this.replace({ ...this.state, creating: true })
    return request
  }

  receive(message: ExtensionResponseMessage): boolean {
    const pending = this.pending.get(message.requestId)
    if (!pending || !this.matchesResponse(pending, message)) {
      return false
    }
    this.pending.delete(message.requestId)
    const creating = this.hasPendingCreate()
    if (pending.generation !== this.generation || pending.kind !== this.state.kind
      || pending.scope !== this.state.scope) {
      if (creating !== this.state.creating) {
        this.replace({ ...this.state, creating })
      }
      return true
    }

    const next = {
      ...this.state,
      loading: false,
      creating,
      action: null,
      error: null
    }
    if (!message.ok) {
      this.replace({ ...next, error: message.error })
      return true
    }

    if (message.type === 'resources.config.list.response') {
      this.replace({
        ...next,
        snapshot: message.payload.snapshot,
        scope: next.scope === 'workspace' && !message.payload.snapshot.workspaceAvailable ? 'global' : next.scope
      })
    } else if (message.type === 'resources.config.validate.response') {
      this.replace({
        ...next,
        validations: { ...next.validations, [message.payload.sourceId]: message.payload }
      })
    } else if (message.type === 'resources.config.create.response') {
      const source = message.payload.source
      const sources = next.snapshot?.sources ?? []
      const isSameSource = (entry: ResourceConfigurationSource) => entry.id === source.id
        || (Boolean(entry.path) && entry.path === source.path && entry.kind === source.kind && entry.scope === source.scope)
      const exists = sources.some(isSameSource)
      this.replace({
        ...next,
        createdSource: source,
        snapshot: next.snapshot ? {
          ...next.snapshot,
          sources: exists
            ? sources.map((entry) => isSameSource(entry) ? source : entry)
            : [...sources, source]
        } : null
      })
    } else {
      this.replace(next)
    }
    return true
  }

  fail(requestId: string, error: string): boolean {
    return this.receive({ type: 'webview.error', requestId, ok: false, error })
  }

  dispose() {
    this.generation += 1
    this.pending.clear()
  }

  private matchesResponse(pending: PendingRequest, message: ExtensionResponseMessage): boolean {
    if (!message.ok) {
      return message.type === 'webview.error'
    }
    const request = pending.request
    if (request.type === 'resources.config.list') {
      return message.type === 'resources.config.list.response' && message.payload.kind === request.payload.kind
    }
    if (request.type === 'resources.config.create') {
      return message.type === 'resources.config.create.response'
        && message.payload.source.kind === request.payload.kind
        && message.payload.source.scope === request.payload.scope
    }
    if (request.type === 'resources.config.open') {
      return message.type === 'resources.config.open.response' && message.payload.sourceId === request.payload.sourceId
    }
    return message.type === 'resources.config.validate.response' && message.payload.sourceId === request.payload.sourceId
  }

  private findSource(sourceId: string) {
    return this.state.snapshot?.sources.find((source) => source.id === sourceId && source.scope === this.state.scope)
  }

  private canStartAction() {
    return !this.state.loading && !this.state.action && !this.state.creating
  }

  private hasPendingCreate() {
    return [...this.pending.values()].some((pending) => pending.request.type === 'resources.config.create')
  }

  private register(request: ResourceConfigurationRequest) {
    const kind = this.state.kind
    if (kind) {
      this.pending.set(request.requestId, { request, generation: this.generation, kind, scope: this.state.scope })
    }
  }

  private startAction(request: ResourceConfigurationRequest, operation: ResourceConfigurationAction['operation'], sourceId?: string) {
    this.register(request)
    this.replace({
      ...this.state,
      action: { requestId: request.requestId, operation, sourceId },
      error: null,
      createdSource: null
    })
  }

  private replace(state: ResourceConfigurationState) {
    this.state = state
    this.onChange(state)
  }
}
