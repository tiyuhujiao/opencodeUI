import { describe, expect, it, vi } from 'vitest'
import { SessionHistory } from '../src/webview/sessionHistory'

function exportText(messages: unknown[]) {
  return JSON.stringify({ info: {}, messages })
}

function message(id: string, role: string, text: string, finish?: string) {
  return {
    info: { id, role, ...(finish ? { finish } : {}) },
    parts: [{ type: 'text', text }]
  }
}

describe('session history reader', () => {
  it('shares concurrent exports and caches empty sessions for 750ms', async () => {
    let resolveExport!: (value: string) => void
    const firstExport = new Promise<string>((resolve) => { resolveExport = resolve })
    const loadExport = vi.fn()
      .mockReturnValueOnce(firstExport)
      .mockResolvedValue(exportText([]))
    const history = new SessionHistory({ loadExport })
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)

    try {
      const first = history.getExportData('session-1')
      const concurrent = history.getExportData('session-1')
      expect(loadExport).toHaveBeenCalledTimes(1)
      resolveExport(exportText([]))
      const [firstEntry, concurrentEntry] = await Promise.all([first, concurrent])
      expect(concurrentEntry).toBe(firstEntry)
      await history.getExportData('session-1')
      expect(loadExport).toHaveBeenCalledTimes(1)

      now.mockReturnValue(1_751)
      await history.getExportData('session-1')
      expect(loadExport).toHaveBeenCalledTimes(2)
    } finally {
      now.mockRestore()
    }
  })

  it('keeps assistant exports for eight seconds and invalidates the selected session', async () => {
    const loadExport = vi.fn().mockResolvedValue(exportText([
      message('message-1', 'assistant', 'A complete answer', 'stop')
    ]))
    const history = new SessionHistory({ loadExport })
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000)

    try {
      await history.getExportData('session-1')
      now.mockReturnValue(17_999)
      await history.getExportData('session-1')
      expect(loadExport).toHaveBeenCalledTimes(1)

      history.invalidate('session-1')
      await history.getExportData('session-1')
      expect(loadExport).toHaveBeenCalledTimes(2)
    } finally {
      now.mockRestore()
    }
  })

  it('caches visible transcripts by revert point and derives history actions from one timeline', async () => {
    const history = new SessionHistory({
      loadExport: async () => exportText([
        message('message-1', 'user', 'first prompt'),
        message('message-2', 'assistant', 'first answer', 'stop'),
        message('message-3', 'user', 'second prompt'),
        message('message-4', 'assistant', 'second answer', 'stop')
      ])
    })
    const cached = await history.getExportData('session-1')

    const visibleTranscript = history.getTranscript(cached, {})
    expect(history.getTranscript(cached, {})).toBe(visibleTranscript)
    expect(history.getTranscript(cached, { revert: { messageID: 'message-3' } })).not.toBe(visibleTranscript)
    expect(history.getTimelineItems(cached)).toHaveLength(2)
    expect(history.computeUndoPayload(cached)).toEqual({
      messageId: 'message-3',
      composerText: 'second prompt'
    })
    expect(history.computeUndoPayload(cached, 'message-3')).toEqual({
      messageId: 'message-1',
      composerText: 'first prompt'
    })
    expect(history.computeRevertPayload(cached, 'message-1')).toEqual({
      messageId: 'message-1',
      composerText: 'first prompt'
    })
    expect(history.computeRedoComposerText(cached)).toBe('second prompt')
    expect(history.computeForkBoundaryMessageId(cached, 'message-2')).toBe('message-3')
    expect(history.computeForkBoundaryMessageId(cached, 'message-4')).toBeUndefined()
  })

  it('rejects fork targets without a completed assistant response', async () => {
    const history = new SessionHistory({
      loadExport: async () => exportText([
        message('tool-step', 'assistant', 'working', 'tool-calls'),
        { info: { id: 'unclassified', role: 'assistant' }, parts: [{ type: 'text', text: 'unfinished' }] }
      ])
    })
    const cached = await history.getExportData('session-1')

    expect(() => history.computeForkBoundaryMessageId(cached, 'tool-step')).toThrow(
      'Only a completed assistant response can be forked.'
    )
    expect(() => history.computeForkBoundaryMessageId(cached, 'unclassified')).toThrow(
      'Only a completed assistant response can be forked.'
    )
  })
})
