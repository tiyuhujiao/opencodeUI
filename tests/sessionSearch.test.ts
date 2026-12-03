import { describe, expect, it, vi } from 'vitest'
import { SessionSearch } from '../src/webview/sessionSearch'

const session = (id: string) => ({
  id,
  title: `Session ${id}`,
  updated: '2026-12-03T00:00:00.000Z',
  created: '2026-12-03T00:00:00.000Z',
  projectId: 'project',
  directory: '/workspace'
})

const message = (id: string, text: string, partId = `${id}-part`) => ({
  info: { id, role: 'assistant' },
  parts: [{ id: partId, type: 'text', text }]
})

describe('session search', () => {
  it('excludes matches after a session revert point', async () => {
    const loadMessages = vi.fn(async () => [
      message('message-1', 'visible text'),
      {
        info: { id: 'message-2', role: 'assistant' },
        parts: [
          { id: 'kept-part', type: 'text', text: 'kept text' },
          { id: 'reverted-part', type: 'text', text: 'needle is reverted' }
        ]
      }
    ])
    const loadRevert = vi.fn(async () => ({
      messageID: 'message-2',
      partID: 'reverted-part'
    }))
    const search = new SessionSearch({
      loadMessages,
      loadRevert,
      warn: vi.fn()
    })

    await expect(
      search.search([session('session-1')], 'needle', new AbortController().signal)
    ).resolves.toEqual([])
    expect(loadRevert).toHaveBeenCalledWith('session-1', expect.any(AbortSignal))
  })

  it('reuses message records until the session leaves the current listing', async () => {
    const loadMessages = vi.fn(async () => [message('message-1', 'needle')])
    const search = new SessionSearch({
      loadMessages,
      loadRevert: async () => undefined,
      warn: vi.fn()
    })
    const first = session('session-1')
    const second = session('session-2')

    await search.search([first], 'needle', new AbortController().signal)
    await search.search([first], 'needle', new AbortController().signal)
    search.retainSessions(new Set([second.id]))
    await search.search([first], 'needle', new AbortController().signal)

    expect(loadMessages).toHaveBeenCalledTimes(2)
  })
})
