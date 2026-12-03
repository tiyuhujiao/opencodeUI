import { useCallback, useEffect, useRef, useState } from 'react'
import { isExtensionResponseMessage } from '../../src/shared/protocol'
import type {
  ResourceAgentMode,
  ResourceConfigurationKind,
  ResourceConfigurationScope,
  ResourceDefinitionKind
} from '../../src/shared/resourceConfiguration'
import {
  initialResourceConfigurationState,
  ResourceConfigurationStateController,
  type ResourceConfigurationRequest
} from './resourceConfigurationState'
import { createRequestId, getVsCodeApi } from './vscodeApi'

const REQUEST_TIMEOUT_MS = 30_000

export function useResourceConfiguration(kind: ResourceConfigurationKind | null) {
  const [state, setState] = useState(initialResourceConfigurationState)
  const controllerRef = useRef<ResourceConfigurationStateController | null>(null)
  if (!controllerRef.current) {
    controllerRef.current = new ResourceConfigurationStateController(setState)
  }
  const controller = controllerRef.current
  const timersRef = useRef(new Map<string, number>())

  const clearTimer = useCallback((requestId: string) => {
    const timer = timersRef.current.get(requestId)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timersRef.current.delete(requestId)
    }
  }, [])

  const post = useCallback((request: ResourceConfigurationRequest | null) => {
    if (!request) {
      return
    }
    const api = getVsCodeApi()
    if (!api) {
      controller.fail(request.requestId, 'Not running in VS Code')
      return
    }
    const timer = window.setTimeout(() => {
      timersRef.current.delete(request.requestId)
      controller.fail(request.requestId, 'Configuration request timed out.')
    }, REQUEST_TIMEOUT_MS)
    timersRef.current.set(request.requestId, timer)
    try {
      api.postMessage(request)
    } catch (error) {
      clearTimer(request.requestId)
      controller.fail(request.requestId, error instanceof Error ? error.message : String(error))
    }
  }, [clearTimer, controller])

  const refresh = useCallback(() => post(controller.list(createRequestId())), [controller, post])

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      if (isExtensionResponseMessage(event.data) && controller.receive(event.data)) {
        clearTimer(event.data.requestId)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [clearTimer, controller])

  useEffect(() => {
    controller.activate(kind)
    if (kind) {
      refresh()
    }
    return () => controller.activate(null)
  }, [controller, kind, refresh])

  useEffect(() => () => {
    for (const timer of timersRef.current.values()) {
      window.clearTimeout(timer)
    }
    timersRef.current.clear()
    controller.dispose()
  }, [controller])

  const selectScope = useCallback((scope: ResourceConfigurationScope) => {
    if (controller.selectScope(scope)) {
      refresh()
    }
  }, [controller, refresh])

  const openSource = useCallback((sourceId: string, line?: number, column?: number) => {
    post(controller.open(createRequestId(), sourceId, line, column))
  }, [controller, post])

  const validateSource = useCallback((sourceId: string) => {
    post(controller.validate(createRequestId(), sourceId))
  }, [controller, post])

  const createSource = useCallback((definition: ResourceDefinitionKind, name?: string, mode?: ResourceAgentMode) => {
    post(controller.create(createRequestId(), definition, name, mode))
  }, [controller, post])

  return {
    state: state.kind === kind ? state : { ...initialResourceConfigurationState(), kind, scope: state.scope, creating: state.creating },
    refresh,
    selectScope,
    openSource,
    validateSource,
    createSource
  }
}

export type ResourceConfigurationControls = ReturnType<typeof useResourceConfiguration>
