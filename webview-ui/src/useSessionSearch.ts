import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ExtensionResponseMessage,
  WebviewErrorMessage
} from '../../src/shared/protocol'
import type { DebugEntry } from './appPresentation'
import {
  initialSessionSearchState,
  SessionSearchController
} from './sessionSearchState'
import { createRequestId, getVsCodeApi } from './vscodeApi'

export function useSessionSearch(pushDebug: (entry: DebugEntry) => void) {
  const [state, setState] = useState(initialSessionSearchState)
  const controllerRef = useRef<SessionSearchController | null>(null)
  if (!controllerRef.current) {
    controllerRef.current = new SessionSearchController(setState)
  }
  const controller = controllerRef.current

  const request = useCallback((query: string) => {
    const normalized = query.trim()
    const api = getVsCodeApi()
    if (!api) {
      controller.unavailable()
      return
    }

    const requestId = createRequestId()
    controller.start(requestId, normalized)
    pushDebug({
      at: new Date().toISOString(),
      kind: 'tx',
      type: 'sessions.search',
      requestId,
      detail: normalized
    })
    api.postMessage({
      type: 'sessions.search',
      requestId,
      payload: { query: normalized }
    })
  }, [controller, pushDebug])

  const receiveResponse = useCallback(
    (message: ExtensionResponseMessage) => controller.receiveResponse(message),
    [controller]
  )
  const receiveError = useCallback(
    (message: WebviewErrorMessage) => controller.receiveError(message),
    [controller]
  )

  useEffect(() => () => controller.dispose(), [controller])

  return {
    hits: state.hits,
    loading: state.loading,
    request,
    receiveResponse,
    receiveError
  }
}
