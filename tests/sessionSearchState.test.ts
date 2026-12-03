import { describe, expect, it, vi } from 'vitest'
import {
  initialSessionSearchState,
  SessionSearchController,
  type SessionSearchState
} from '../webview-ui/src/sessionSearchState'

const hit = {
  sessionId: 'session-1',
  title: 'Session',
  updated: '2026-12-03T00:00:00.000Z',
  messageIndex: 0,
  role: 'assistant' as const,
  occurrence: 0,
  snippet: 'needle'
}

describe('session search request state', () => {
  it('accepts the latest response and clears its loading state', () => {
    const states: SessionSearchState[] = []
    const controller = new SessionSearchController((state) => states.push(state))

    controller.start('request-1', 'needle')
    expect(states.at(-1)).toEqual({ hits: [], loading: true })
    expect(controller.receiveResponse({
      type: 'sessions.search.response',
      requestId: 'request-1',
      ok: true,
      payload: { query: 'needle', hits: [hit] }
    })).toBe(true)
    expect(states.at(-1)).toEqual({ hits: [hit], loading: false })
  })

  it('ignores an older response after a newer search starts', () => {
    const update = vi.fn()
    const controller = new SessionSearchController(update)
    controller.start('request-1', 'first')
    controller.start('request-2', 'second')
    update.mockClear()

    expect(controller.receiveResponse({
      type: 'sessions.search.response',
      requestId: 'request-1',
      ok: true,
      payload: { query: 'first', hits: [hit] }
    })).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })

  it('clears results on the latest request error and ignores duplicate errors', () => {
    const update = vi.fn()
    const controller = new SessionSearchController(update)
    controller.start('request-1', 'needle')

    const error = {
      type: 'webview.error' as const,
      requestId: 'request-1',
      ok: false as const,
      error: 'Search failed'
    }
    expect(controller.receiveError(error)).toBe(true)
    expect(update).toHaveBeenLastCalledWith({ hits: [], loading: false })
    expect(controller.receiveError(error)).toBe(false)
  })

  it('keeps a blank query idle while preserving the existing result until its response', () => {
    const update = vi.fn()
    const controller = new SessionSearchController(update)
    controller.start('request-1', 'needle')
    controller.receiveResponse({
      type: 'sessions.search.response',
      requestId: 'request-1',
      ok: true,
      payload: { query: 'needle', hits: [hit] }
    })

    controller.start('request-2', '   ')

    expect(update).toHaveBeenLastCalledWith({ hits: [hit], loading: false })
    expect(initialSessionSearchState).toEqual({ hits: [], loading: false })
  })
})
