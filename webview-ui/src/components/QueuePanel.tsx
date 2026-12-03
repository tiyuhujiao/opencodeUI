import { useEffect, useRef, useState } from 'react'
import { Check, ListOrdered, Paperclip, Pencil, Trash2, X } from 'lucide-react'
import type { QueuedPromptSummary } from '../../../src/shared/protocol'
import { useI18n } from '../i18n'

export function QueuePanel({
  items,
  onUpdate,
  onRemove
}: {
  items: QueuedPromptSummary[]
  onUpdate: (id: string, message: string) => void
  onRemove: (id: string) => void
}) {
  const { t } = useI18n()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const editInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (editingId && !items.some((item) => item.id === editingId)) {
      setEditingId(null)
      setDraft('')
    }
  }, [editingId, items])

  useEffect(() => {
    if (!editingId) {
      return
    }
    const frame = window.requestAnimationFrame(() => {
      editInputRef.current?.focus()
      editInputRef.current?.select()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [editingId])

  if (items.length === 0) {
    return null
  }

  const finishEdit = () => {
    if (!editingId || !draft.trim()) {
      return
    }
    onUpdate(editingId, draft)
    setEditingId(null)
    setDraft('')
  }

  return (
    <section className="composer-queue" aria-label={t('Queue')}>
      <div className="composer-queue__header">
        <ListOrdered size={14} aria-hidden="true" />
        <span className="composer-queue__title">{t('Queue')}</span>
        <span className="composer-queue__count">{items.length}</span>
      </div>
      <div className="composer-queue__list">
        {items.map((item, index) => {
          const editing = editingId === item.id
          return (
            <div key={item.id} className="composer-queue__item">
              <span className="composer-queue__index">{index + 1}</span>
              {editing ? (
                <input
                  ref={editInputRef}
                  className="composer-queue__input"
                  value={draft}
                  onChange={(event) => setDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      finishEdit()
                    } else if (event.key === 'Escape') {
                      setEditingId(null)
                      setDraft('')
                    }
                  }}
                />
              ) : (
                <span className="composer-queue__message" title={item.message}>{item.message}</span>
              )}
              {item.attachmentCount > 0 ? (
                <span className="composer-queue__attachments" title={t('{count} attachments', { count: item.attachmentCount })}>
                  <Paperclip size={12} aria-hidden="true" />
                  {item.attachmentCount}
                </span>
              ) : null}
              <div className="composer-queue__actions">
                {editing ? (
                  <>
                    <button type="button" onClick={finishEdit} disabled={!draft.trim()} aria-label={t('Save')} title={t('Save')}>
                      <Check size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(null)
                        setDraft('')
                      }}
                      aria-label={t('Cancel')}
                      title={t('Cancel')}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(item.id)
                      setDraft(item.message)
                    }}
                    disabled={item.locked || Boolean(item.commandName)}
                    aria-label={t('Edit queued message')}
                    title={item.locked
                      ? t('Queued message is already being delivered')
                      : item.commandName
                        ? t('Queued commands cannot be edited')
                        : t('Edit queued message')}
                  >
                    <Pencil size={13} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onRemove(item.id)}
                  disabled={item.locked}
                  aria-label={t('Remove queued message')}
                  title={item.locked ? t('Queued message is already being delivered') : t('Remove queued message')}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
