import type {
  ActiveRunSnapshot,
  ExtensionResponseMessage,
  TerminalRunSnapshot,
  WebviewRequestMessage
} from '../../src/shared/protocol'
import type {
  PlanExecutionOptions,
  PlanListSnapshot,
  PlanPreparation,
  PlanSourcePreview,
  PlanSummary
} from '../../src/shared/plans'

export type PlanSourceTarget = { sessionId: string; messageId: string }
type PlanRequestType = 'plans.list' | 'plans.source' | 'plans.create' | 'plans.open' | 'plans.prepare' | 'plans.execute'
export type PlansRequest = Extract<WebviewRequestMessage, { type: PlanRequestType }>
type RequestOf<T extends PlanRequestType> = Extract<PlansRequest, { type: T }>
type PlanAction = { requestId: string; operation: Exclude<PlanRequestType, 'plans.list'> }

export type PlanState = {
  open: boolean
  page: 'list' | 'save' | 'review'
  snapshot: PlanListSnapshot | null
  sourceTarget: PlanSourceTarget | null
  source: PlanSourcePreview | null
  title: string
  selectedId: string | null
  options: PlanExecutionOptions
  preparation: PlanPreparation | null
  needsPreparation: boolean
  approved: boolean
  loading: boolean
  action: PlanAction | null
  executionPending: boolean
  executionUnknown: boolean
  error: string | null
}

type PendingPlanRequest = {
  request: PlansRequest
  generation: number
  planId: string | null
  sourceTarget: PlanSourceTarget | null
  timedOut?: boolean
}

const emptyOptions: PlanExecutionOptions = { model: '', agent: '', sessionMode: 'new' }

export function initialPlanState(): PlanState {
  return {
    open: false,
    page: 'list',
    snapshot: null,
    sourceTarget: null,
    source: null,
    title: '',
    selectedId: null,
    options: { ...emptyOptions },
    preparation: null,
    needsPreparation: false,
    approved: false,
    loading: false,
    action: null,
    executionPending: false,
    executionUnknown: false,
    error: null
  }
}

export class PlanStateController {
  state = initialPlanState()
  private generation = 0
  private readonly pending = new Map<string, PendingPlanRequest>()

  constructor(
    private readonly onChange: (state: PlanState) => void,
    private readonly onExecution: (snapshot: ActiveRunSnapshot | TerminalRunSnapshot, currentView: boolean) => void,
    private readonly now: () => number = Date.now
  ) {}

  activate(open: boolean, sourceTarget: PlanSourceTarget | null, options: PlanExecutionOptions) {
    this.generation += 1
    this.replace({
      ...initialPlanState(),
      open,
      page: sourceTarget ? 'save' : 'list',
      sourceTarget: sourceTarget ? { ...sourceTarget } : null,
      options: { ...options },
      executionPending: this.hasPendingExecution(),
      executionUnknown: this.hasUnknownExecution()
    })
  }

  list(requestId: string): RequestOf<'plans.list'> | null {
    if (!this.state.open || this.state.loading
      || (this.state.action && !this.state.executionUnknown)) {
      return null
    }
    this.generation += 1
    const request: RequestOf<'plans.list'> = { type: 'plans.list', requestId }
    this.register(request)
    this.replace({
      ...this.state,
      loading: true,
      preparation: null,
      approved: false,
      needsPreparation: this.state.page === 'review',
      error: null
    })
    return request
  }

  source(requestId: string): RequestOf<'plans.source'> | null {
    const target = this.state.sourceTarget
    if (!this.state.open || !target || this.state.action || this.hasPendingExecution()) {
      return null
    }
    const request: RequestOf<'plans.source'> = {
      type: 'plans.source', requestId, payload: { ...target }
    }
    this.start(request)
    this.replace({ ...this.state, source: null, approved: false })
    return request
  }

  setTitle(title: string) {
    if (this.state.action?.operation !== 'plans.create') {
      this.replace({ ...this.state, title })
    }
  }

  select(planId: string): boolean {
    if (!this.state.open || this.hasPendingExecution()
      || !this.state.snapshot?.plans.some((plan) => plan.id === planId)) {
      return false
    }
    this.generation += 1
    this.replace({
      ...this.state,
      page: 'review',
      selectedId: planId,
      sourceTarget: null,
      source: null,
      preparation: null,
      approved: false,
      needsPreparation: true,
      loading: false,
      action: null,
      error: null
    })
    return true
  }

  back() {
    if (!this.state.open) return
    this.generation += 1
    this.replace({
      ...this.state,
      page: 'list',
      selectedId: null,
      sourceTarget: null,
      source: null,
      preparation: null,
      approved: false,
      needsPreparation: false,
      loading: false,
      action: null,
      error: null
    })
  }

  setOptions(options: PlanExecutionOptions): boolean {
    if (!this.state.open || this.hasPendingExecution() || sameOptions(options, this.state.options)) {
      return false
    }
    this.generation += 1
    this.replace({
      ...this.state,
      options: { ...options },
      preparation: null,
      approved: false,
      needsPreparation: this.state.page === 'review',
      action: null,
      loading: false,
      error: null
    })
    return true
  }

  approve(approved: boolean) {
    const preparation = this.state.preparation
    this.replace({
      ...this.state,
      approved: approved && Boolean(preparation && preparation.expiresAt > this.now()
        && !this.state.action && !this.state.loading && !this.hasPendingExecution()
        && preparation.plan.id === this.state.selectedId && sameOptions(preparation.options, this.state.options))
    })
  }

  create(requestId: string): RequestOf<'plans.create'> | null {
    const source = this.state.source
    const title = this.state.title.trim()
    if (!this.canStartAction() || !this.state.snapshot?.canCreate || !source
      || source.expiresAt <= this.now() || !title) {
      return null
    }
    const request: RequestOf<'plans.create'> = {
      type: 'plans.create', requestId, payload: { sourceId: source.sourceId, title }
    }
    this.start(request)
    return request
  }

  openFile(requestId: string): RequestOf<'plans.open'> | null {
    const id = this.state.selectedId
    if (!id || !this.selectedPlan() || !this.canStartAction()) return null
    const request: RequestOf<'plans.open'> = { type: 'plans.open', requestId, payload: { id } }
    this.start(request)
    this.replace({ ...this.state, preparation: null, approved: false, needsPreparation: false })
    return request
  }

  prepare(requestId: string): RequestOf<'plans.prepare'> | null {
    const id = this.state.selectedId
    const options = this.state.options
    if (!id || !this.selectedPlan() || !this.canStartAction() || !options.model.trim() || !options.agent.trim()) {
      return null
    }
    const request: RequestOf<'plans.prepare'> = {
      type: 'plans.prepare', requestId, payload: { id, options: { ...options } }
    }
    this.start(request)
    this.replace({ ...this.state, preparation: null, approved: false, needsPreparation: false })
    return request
  }

  execute(requestId: string): RequestOf<'plans.execute'> | null {
    const preparation = this.state.preparation
    if (!this.canStartAction() || !this.state.approved || !preparation
      || preparation.expiresAt <= this.now() || preparation.plan.id !== this.state.selectedId
      || !sameOptions(preparation.options, this.state.options)) {
      return null
    }
    const request: RequestOf<'plans.execute'> = {
      type: 'plans.execute', requestId, payload: { preparationId: preparation.id }
    }
    this.start(request)
    this.replace({
      ...this.state,
      preparation: null,
      approved: false,
      needsPreparation: false,
      executionPending: true,
      executionUnknown: false
    })
    return request
  }

  receive(message: ExtensionResponseMessage): boolean {
    const pending = this.pending.get(message.requestId)
    if (!pending || !this.matches(pending, message)) return false
    this.pending.delete(message.requestId)
    const executionPending = this.hasPendingExecution()
    const executionUnknown = this.hasUnknownExecution()

    if (message.ok && message.type === 'plans.execute.response') {
      this.onExecution(message.payload.snapshot, pending.generation === this.generation && this.state.open)
    }
    if (pending.generation !== this.generation || !this.state.open) {
      if (executionPending !== this.state.executionPending || executionUnknown !== this.state.executionUnknown) {
        this.replace({ ...this.state, executionPending, executionUnknown })
      }
      return true
    }

    const isList = pending.request.type === 'plans.list'
    const next: PlanState = {
      ...this.state,
      loading: isList ? false : this.state.loading,
      action: this.state.action?.requestId === message.requestId ? null : this.state.action,
      executionPending,
      executionUnknown,
      error: null
    }
    if (!message.ok) {
      this.replace({
        ...next,
        source: pending.request.type === 'plans.create' ? null : next.source,
        preparation: pending.request.type === 'plans.execute' ? null : next.preparation,
        approved: false,
        needsPreparation: false,
        error: message.error
      })
      return true
    }

    if (message.type === 'plans.list.response') {
      const selectedExists = message.payload.snapshot.plans.some((plan) => plan.id === next.selectedId)
      this.replace({
        ...next,
        snapshot: message.payload.snapshot,
        ...(next.selectedId && !selectedExists ? { selectedId: null, page: 'list' as const, needsPreparation: false } : {})
      })
    } else if (message.type === 'plans.source.response') {
      this.replace({ ...next, source: message.payload, title: next.title || message.payload.title })
    } else if (message.type === 'plans.create.response') {
      const plan = message.payload.plan
      this.replace({
        ...next,
        page: 'review',
        sourceTarget: null,
        source: null,
        selectedId: plan.id,
        preparation: null,
        needsPreparation: true,
        approved: false,
        snapshot: next.snapshot ? {
          ...next.snapshot,
          plans: [plan, ...next.snapshot.plans.filter((entry) => entry.id !== plan.id)]
        } : null
      })
    } else if (message.type === 'plans.prepare.response') {
      this.replace({ ...next, preparation: message.payload, needsPreparation: false, approved: false })
    } else {
      this.replace(next)
    }
    return true
  }

  timeout(requestId: string): boolean {
    const pending = this.pending.get(requestId)
    if (!pending) return false
    if (pending.request.type !== 'plans.execute') {
      return this.fail(requestId, 'Plan request timed out.')
    }
    pending.timedOut = true
    this.replace({
      ...this.state,
      action: this.state.action?.requestId === requestId ? null : this.state.action,
      executionPending: true,
      executionUnknown: true,
      preparation: null,
      approved: false,
      needsPreparation: false,
      error: pending.generation === this.generation && this.state.open ? 'Execution status unknown.' : this.state.error
    })
    return true
  }

  observeRun(snapshot: ActiveRunSnapshot | TerminalRunSnapshot): string | null {
    const pending = this.pending.get(snapshot.requestId)
    if (pending?.request.type !== 'plans.execute' || snapshot.planExecution?.id !== pending.planId) {
      return null
    }
    this.pending.delete(snapshot.requestId)
    this.replace({
      ...this.state,
      action: this.state.action?.requestId === snapshot.requestId ? null : this.state.action,
      executionPending: this.hasPendingExecution(),
      executionUnknown: this.hasUnknownExecution(),
      error: pending.generation === this.generation && this.state.open ? null : this.state.error
    })
    this.onExecution(snapshot, pending.generation === this.generation && this.state.open)
    return snapshot.requestId
  }

  fail(requestId: string, error: string): boolean {
    return this.receive({ type: 'webview.error', requestId, ok: false, error })
  }

  isExecutionPending() {
    return this.hasPendingExecution()
  }

  dispose() {
    this.generation += 1
    this.pending.clear()
  }

  private selectedPlan(): PlanSummary | undefined {
    return this.state.snapshot?.plans.find((plan) => plan.id === this.state.selectedId)
  }

  private canStartAction() {
    return this.state.open && !this.state.action && !this.state.loading && !this.hasPendingExecution()
  }

  private start(request: PlansRequest) {
    this.register(request)
    this.replace({
      ...this.state,
      action: { requestId: request.requestId, operation: request.type as PlanAction['operation'] },
      error: null
    })
  }

  private register(request: PlansRequest) {
    this.pending.set(request.requestId, {
      request,
      generation: this.generation,
      planId: this.state.selectedId,
      sourceTarget: this.state.sourceTarget ? { ...this.state.sourceTarget } : null
    })
  }

  private matches(pending: PendingPlanRequest, message: ExtensionResponseMessage): boolean {
    if (!message.ok) return message.type === 'webview.error'
    const request = pending.request
    if (request.type === 'plans.list') return message.type === 'plans.list.response'
    if (request.type === 'plans.source') {
      return message.type === 'plans.source.response'
        && message.payload.sessionId === request.payload.sessionId && message.payload.messageId === request.payload.messageId
    }
    if (request.type === 'plans.create') {
      return message.type === 'plans.create.response'
        && message.payload.plan.sourceSessionId === pending.sourceTarget?.sessionId
        && message.payload.plan.sourceMessageId === pending.sourceTarget?.messageId
    }
    if (request.type === 'plans.open') return message.type === 'plans.open.response' && message.payload.id === request.payload.id
    if (request.type === 'plans.prepare') {
      return message.type === 'plans.prepare.response' && message.payload.plan.id === request.payload.id
        && sameOptions(message.payload.options, request.payload.options)
    }
    return message.type === 'plans.execute.response' && message.payload.planId === pending.planId
      && message.payload.snapshot.requestId === request.requestId
      && message.payload.snapshot.planExecution?.id === pending.planId
  }

  private hasPendingExecution() {
    return [...this.pending.values()].some((pending) => pending.request.type === 'plans.execute')
  }

  private hasUnknownExecution() {
    return [...this.pending.values()].some((pending) => pending.request.type === 'plans.execute' && pending.timedOut)
  }

  private replace(state: PlanState) {
    this.state = state
    this.onChange(state)
  }
}

function sameOptions(left: PlanExecutionOptions, right: PlanExecutionOptions) {
  return left.model === right.model && left.agent === right.agent && left.sessionMode === right.sessionMode
    && (left.thinking ?? false) === (right.thinking ?? false) && (left.variant ?? '') === (right.variant ?? '')
}
