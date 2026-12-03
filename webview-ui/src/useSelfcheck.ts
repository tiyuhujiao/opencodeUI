import { useCallback, useEffect, useRef, useState } from 'react'
import type { SelfcheckResponseMessage } from '../../src/shared/protocol'
import { createRequestId, getVsCodeApi } from './vscodeApi'
import type { DebugEntry, SelfcheckSnapshot, SelfcheckState } from './appPresentation'

type SelfcheckKey = keyof SelfcheckSnapshot

const SELF_CHECK_KEYS: SelfcheckKey[] = ['opencode', 'health', 'sessions', 'models', 'agents']

function idleSnapshot(): SelfcheckSnapshot {
  return {
    opencode: { state: 'idle' },
    health: { state: 'idle' },
    sessions: { state: 'idle' },
    models: { state: 'idle' },
    agents: { state: 'idle' }
  }
}

export function useSelfcheck(pushDebug: (entry: DebugEntry) => void) {
  const [selfcheck, setSelfcheck] = useState<SelfcheckSnapshot>(idleSnapshot)
  const timersRef = useRef<Partial<Record<SelfcheckKey, number>>>({})
  const latestRequestIdRef = useRef<string | null>(null)
  const recoveryTimerRef = useRef<number | undefined>(undefined)

  const startTimer = useCallback((key: SelfcheckKey, requestId: string) => {
    const existing = timersRef.current[key]
    if (existing) window.clearTimeout(existing)

    timersRef.current[key] = window.setTimeout(() => {
      setSelfcheck((current) => {
        const target = current[key]
        if (target.state !== 'pending' || target.lastRequestId !== requestId) return current
        return {
          ...current,
          [key]: { state: 'timeout', detail: 'No response from extension', lastRequestId: requestId }
        }
      })
    }, key === 'health' || key === 'opencode' ? 8000 : 4000)
  }, [])

  const markPending = useCallback((key: SelfcheckKey, requestId: string) => {
    setSelfcheck((current) => ({
      ...current,
      [key]: { state: 'pending', detail: 'Request sent', lastRequestId: requestId }
    }))
    startTimer(key, requestId)
  }, [startTimer])

  const request = useCallback(() => {
    try {
      const vscode = getVsCodeApi()
      if (!vscode) {
        pushDebug({
          at: new Date().toISOString(),
          kind: 'tx',
          type: 'selfcheck.run',
          detail: 'Not running in VS Code'
        })
        const detail = 'Not running in VS Code'
        setSelfcheck(Object.fromEntries(SELF_CHECK_KEYS.map((key) => [key, { state: 'error', detail }])) as SelfcheckSnapshot)
        return
      }

      const requestId = createRequestId()
      latestRequestIdRef.current = requestId
      pushDebug({ at: new Date().toISOString(), kind: 'tx', type: 'selfcheck.run', requestId })
      setSelfcheck((current) => ({
        opencode: current.opencode.state === 'ok'
          ? { ...current.opencode, detail: 'Refreshing', lastRequestId: requestId }
          : { state: 'pending', detail: 'Request sent', lastRequestId: requestId },
        health: current.health.state === 'ok'
          ? { ...current.health, detail: 'Refreshing', lastRequestId: requestId }
          : { state: 'pending', detail: 'Request sent', lastRequestId: requestId },
        sessions: { state: 'pending', detail: 'Request sent', lastRequestId: requestId },
        models: { state: 'pending', detail: 'Request sent', lastRequestId: requestId },
        agents: { state: 'pending', detail: 'Request sent', lastRequestId: requestId }
      }))
      for (const key of SELF_CHECK_KEYS) startTimer(key, requestId)
      vscode.postMessage({ type: 'selfcheck.run', requestId })
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      pushDebug({ at: new Date().toISOString(), kind: 'rx', type: 'selfcheck.run', ok: false, detail })
      setSelfcheck(Object.fromEntries(SELF_CHECK_KEYS.map((key) => [key, { state: 'error', detail }])) as SelfcheckSnapshot)
    }
  }, [pushDebug, startTimer])

  const receiveResponse = useCallback((message: SelfcheckResponseMessage): boolean => {
    const requestId = message.requestId
    if (latestRequestIdRef.current !== requestId) return false
    pushDebug({
      at: new Date().toISOString(),
      kind: 'rx',
      type: 'selfcheck.response',
      requestId,
      ok: true,
      detail: `opencode=${message.payload.opencode?.version ?? message.payload.opencodeBinary}`
    })
    setSelfcheck((current) => {
      const currentRequestId = current.health.lastRequestId
      if (currentRequestId && currentRequestId !== requestId) return current

      const toState = (value: { ok: true; count: number } | { ok: false; error: string }): SelfcheckState =>
        value.ok
          ? { state: 'ok', detail: `count=${String(value.count)}`, lastRequestId: requestId }
          : { state: 'error', detail: value.error, lastRequestId: requestId }
      const opencode = message.payload.opencode
      const opencodeState: SelfcheckState = !opencode
        ? { state: 'error', detail: 'Version unavailable', lastRequestId: requestId }
        : opencode.warning
          ? { state: 'error', detail: opencode.warning, lastRequestId: requestId }
          : {
              state: 'ok',
              detail: opencode.version ? `version=${opencode.version}` : opencode.binary,
              lastRequestId: requestId
            }
      return {
        opencode: opencodeState,
        health: message.payload.health.ok
          ? {
              state: 'ok',
              detail: message.payload.health.version ? `version=${message.payload.health.version}` : 'healthy',
              lastRequestId: requestId
            }
          : { state: 'error', detail: message.payload.health.error, lastRequestId: requestId },
        sessions: toState(message.payload.sessions),
        models: toState(message.payload.models),
        agents: toState(message.payload.agents)
      }
    })
    return true
  }, [pushDebug])

  const scheduleRecovery = useCallback(() => {
    if (recoveryTimerRef.current !== undefined) return
    recoveryTimerRef.current = window.setTimeout(() => {
      recoveryTimerRef.current = undefined
      request()
    }, 250)
  }, [request])

  useEffect(() => () => {
    for (const timer of Object.values(timersRef.current)) {
      if (timer !== undefined) window.clearTimeout(timer)
    }
    if (recoveryTimerRef.current !== undefined) window.clearTimeout(recoveryTimerRef.current)
  }, [])

  return { selfcheck, markPending, request, receiveResponse, scheduleRecovery }
}
