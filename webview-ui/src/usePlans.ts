import { useCallback, useEffect, useRef, useState } from 'react'
import { isExtensionResponseMessage, type ActiveRunSnapshot, type TerminalRunSnapshot } from '../../src/shared/protocol'
import type { PlanExecutionOptions } from '../../src/shared/plans'
import { initialPlanState, PlanStateController, type PlansRequest, type PlanSourceTarget } from './planState'
import { createRequestId, getVsCodeApi } from './vscodeApi'

const PLAN_REQUEST_TIMEOUT_MS = 30_000

export function usePlans(
  open: boolean,
  sourceTarget: PlanSourceTarget | null,
  defaultOptions: PlanExecutionOptions,
  onExecution: (snapshot: ActiveRunSnapshot | TerminalRunSnapshot, currentView: boolean) => void
) {
  const [state, setState] = useState(initialPlanState)
  const callbackRef = useRef(onExecution)
  const defaultsRef = useRef(defaultOptions)
  callbackRef.current = onExecution
  defaultsRef.current = defaultOptions
  const controllerRef = useRef<PlanStateController | null>(null)
  if (!controllerRef.current) {
    controllerRef.current = new PlanStateController(setState, (snapshot, currentView) => callbackRef.current(snapshot, currentView))
  }
  const controller = controllerRef.current
  const timersRef = useRef(new Map<string, number>())
  const sourceSessionId = sourceTarget?.sessionId
  const sourceMessageId = sourceTarget?.messageId

  const clearTimer = useCallback((requestId: string) => {
    const timer = timersRef.current.get(requestId)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timersRef.current.delete(requestId)
    }
  }, [])

  const post = useCallback((request: PlansRequest | null) => {
    if (!request) return
    const api = getVsCodeApi()
    if (!api) {
      controller.fail(request.requestId, 'Not running in VS Code')
      return
    }
    const timer = window.setTimeout(() => {
      timersRef.current.delete(request.requestId)
      controller.timeout(request.requestId)
    }, PLAN_REQUEST_TIMEOUT_MS)
    timersRef.current.set(request.requestId, timer)
    try {
      api.postMessage(request)
    } catch (error) {
      clearTimer(request.requestId)
      controller.fail(request.requestId, error instanceof Error ? error.message : String(error))
    }
  }, [clearTimer, controller])

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      if (!isExtensionResponseMessage(event.data)) return
      const message = event.data
      if (controller.receive(message)) {
        clearTimer(message.requestId)
        return
      }
      if (message.ok && (message.type === 'run.snapshot' || message.type === 'webview.ready.ack')) {
        for (const snapshot of [message.payload.activeRun, message.payload.terminalRun]) {
          if (snapshot) {
            const requestId = controller.observeRun(snapshot)
            if (requestId) clearTimer(requestId)
          }
        }
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [clearTimer, controller])

  useEffect(() => {
    const target = sourceSessionId && sourceMessageId ? { sessionId: sourceSessionId, messageId: sourceMessageId } : null
    controller.activate(open, target, defaultsRef.current)
    if (open) {
      post(controller.list(createRequestId()))
      if (target) post(controller.source(createRequestId()))
    }
    return () => controller.activate(false, null, defaultsRef.current)
  }, [controller, open, post, sourceMessageId, sourceSessionId])

  useEffect(() => {
    if (state.open && state.needsPreparation && !state.loading && !state.action && !state.executionPending && !state.error) {
      post(controller.prepare(createRequestId()))
    }
  }, [controller, post, state.action, state.error, state.executionPending, state.loading, state.needsPreparation, state.open])

  useEffect(() => () => {
    for (const timer of timersRef.current.values()) window.clearTimeout(timer)
    timersRef.current.clear()
    controller.dispose()
  }, [controller])

  const refresh = useCallback(() => post(controller.list(createRequestId())), [controller, post])
  const refreshSource = useCallback(() => post(controller.source(createRequestId())), [controller, post])
  const selectPlan = useCallback((id: string) => controller.select(id), [controller])
  const back = useCallback(() => controller.back(), [controller])
  const setTitle = useCallback((title: string) => controller.setTitle(title), [controller])
  const setOptions = useCallback((options: PlanExecutionOptions) => controller.setOptions(options), [controller])
  const approve = useCallback((approved: boolean) => controller.approve(approved), [controller])
  const createPlan = useCallback(() => post(controller.create(createRequestId())), [controller, post])
  const openFile = useCallback(() => post(controller.openFile(createRequestId())), [controller, post])
  const reviewPlan = useCallback(() => post(controller.prepare(createRequestId())), [controller, post])
  const executePlan = useCallback(() => post(controller.execute(createRequestId())), [controller, post])
  const isExecutionPending = useCallback(() => controller.isExecutionPending(), [controller])

  return {
    state,
    refresh,
    refreshSource,
    selectPlan,
    back,
    setTitle,
    setOptions,
    approve,
    createPlan,
    openFile,
    reviewPlan,
    executePlan,
    isExecutionPending
  }
}

export type PlansControls = ReturnType<typeof usePlans>
