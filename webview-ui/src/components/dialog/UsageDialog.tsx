import { useEffect, useId, useRef, useState } from 'react'
import { ChartNoAxesCombined, X } from 'lucide-react'
import type { UsageSummary } from '../../usageSummary'
import { formatUsageCost, formatUsageTokens } from '../../usageFormatting'
import { useI18n } from '../../i18n'
import './usageDialog.css'

type UsageDialogProps = {
  open: boolean
  onClose: () => void
  context: {
    usedTokens: number | null
    contextWindow: number | null
    model: string | null
  }
  turn: UsageSummary
  session: UsageSummary
}

type UsageScope = 'turn' | 'session'
type UsageTotal = UsageSummary['inputTokens']

const usageFields = [
  { key: 'inputTokens', label: 'Input tokens' },
  { key: 'outputTokens', label: 'Output tokens' },
  { key: 'reasoningTokens', label: 'Reasoning tokens' },
  { key: 'cacheReadTokens', label: 'Cache read tokens' },
  { key: 'cacheWriteTokens', label: 'Cache write tokens' },
  { key: 'cost', label: 'Service cost (USD)' }
] as const

export function UsageDialog({ open, onClose, context, turn, session }: UsageDialogProps) {
  const { t, language } = useI18n()
  const dialogId = useId()
  const dialogRef = useRef<HTMLElement | null>(null)
  const turnTabRef = useRef<HTMLButtonElement | null>(null)
  const sessionTabRef = useRef<HTMLButtonElement | null>(null)
  const onCloseRef = useRef(onClose)
  const [scope, setScope] = useState<UsageScope>('turn')
  const scopeRef = useRef(scope)
  onCloseRef.current = onClose
  scopeRef.current = scope

  useEffect(() => {
    if (!open) {
      return
    }

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusFrame = window.requestAnimationFrame(() => {
      const tab = scopeRef.current === 'turn' ? turnTabRef.current : sessionTabRef.current
      tab?.focus({ preventScroll: true })
    })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') {
        return
      }

      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ) ?? []).filter((element) => element.getClientRects().length > 0)
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!first || !last) {
        event.preventDefault()
        dialogRef.current?.focus()
        return
      }

      const activeElement = document.activeElement
      if (!dialogRef.current?.contains(activeElement) || (event.shiftKey ? activeElement === first : activeElement === last)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        const target = event.shiftKey ? last : first
        target.focus({ preventScroll: true })
      }
    }

    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.cancelAnimationFrame(focusFrame)
      window.removeEventListener('keydown', onKeyDown, { capture: true })
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true })
      }
    }
  }, [open])

  if (!open) {
    return null
  }

  const usedTokens = finiteNonNegative(context.usedTokens)
  const contextWindow = finiteNonNegative(context.contextWindow)
  const contextPercent = usedTokens !== null && contextWindow !== null && contextWindow > 0
    ? (usedTokens / contextWindow) * 100
    : null
  const percentLabel = contextPercent !== null && Number.isFinite(contextPercent)
    ? `${Math.round(contextPercent)}%`
    : null
  const selectScope = (next: UsageScope) => {
    setScope(next)
    const tab = next === 'turn' ? turnTabRef.current : sessionTabRef.current
    tab?.focus({ preventScroll: true })
  }

  return (
    <div className="overlay usage-dialog__overlay">
      <button
        type="button"
        className="overlay__backdrop"
        tabIndex={-1}
        onClick={onClose}
        aria-label={t('Close')}
      />
      <section
        id="context-usage-dialog"
        ref={dialogRef}
        className="dialog usage-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${dialogId}-title`}
        tabIndex={-1}
      >
        <header className="dialog__header">
          <div className="usage-dialog__heading">
            <ChartNoAxesCombined size={15} aria-hidden="true" />
            <h2 id={`${dialogId}-title`}>{t('Context and usage')}</h2>
          </div>
          <button
            type="button"
            className="usage-dialog__close"
            onClick={onClose}
            aria-label={t('Close usage dialog')}
            title={t('Close')}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <div className="usage-dialog__body">
          <section className="usage-dialog__context" aria-labelledby={`${dialogId}-context-title`}>
            <h3 id={`${dialogId}-context-title`}>{t('Current context')}</h3>
            <dl className="usage-dialog__contextMetrics">
              <div className="usage-dialog__metric usage-dialog__metric--model">
                <dt>{t('Model')}</dt>
                <dd>{context.model || t('Unknown')}</dd>
              </div>
              <div className="usage-dialog__metric">
                <dt>{t('Context window')}</dt>
                <dd className="usage-dialog__number">
                  {t('{used} / {total} tokens', {
                    used: usedTokens === null ? t('Unknown') : formatUsageTokens(usedTokens, language),
                    total: contextWindow === null ? t('Unknown') : formatUsageTokens(contextWindow, language)
                  })}
                </dd>
              </div>
            </dl>
            {contextPercent !== null && usedTokens !== null && contextWindow !== null && contextWindow > 0 ? (
              <div className={`usage-dialog__progress${contextPercent >= 90 ? ' is-high' : ''}`}>
                <progress
                  max={contextWindow}
                  value={Math.min(usedTokens, contextWindow)}
                  aria-label={t('Context usage')}
                />
                {percentLabel ? <span>{percentLabel}</span> : null}
              </div>
            ) : null}
          </section>

          <div className="usage-dialog__tabs" role="tablist" aria-label={t('Usage scope')}>
            {(['turn', 'session'] as const).map((tabScope) => (
              <button
                key={tabScope}
                ref={tabScope === 'turn' ? turnTabRef : sessionTabRef}
                type="button"
                role="tab"
                id={`${dialogId}-${tabScope}-tab`}
                aria-selected={scope === tabScope}
                aria-controls={`${dialogId}-${tabScope}-panel`}
                tabIndex={scope === tabScope ? 0 : -1}
                onClick={() => selectScope(tabScope)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault()
                    selectScope(tabScope === 'turn' ? 'session' : 'turn')
                  } else if (event.key === 'Home' || event.key === 'End') {
                    event.preventDefault()
                    selectScope(event.key === 'Home' ? 'turn' : 'session')
                  }
                }}
              >
                {t(tabScope === 'turn' ? 'This turn' : 'Session')}
              </button>
            ))}
          </div>

          {(['turn', 'session'] as const).map((panelScope) => {
            const panelSummary = panelScope === 'turn' ? turn : session
            return (
              <div
                key={panelScope}
                className="usage-dialog__panel"
                role="tabpanel"
                id={`${dialogId}-${panelScope}-panel`}
                aria-labelledby={`${dialogId}-${panelScope}-tab`}
                hidden={scope !== panelScope}
              >
                <p className="usage-dialog__entries" aria-live="polite">
                  {panelSummary.samples > 0
                    ? t('Usage entries: {count}', { count: panelSummary.samples })
                    : t('No usage reported')}
                </p>
                <dl className="usage-dialog__metrics">
                  {usageFields.map((field) => (
                    <div className="usage-dialog__metric" key={field.key}>
                      <dt>{t(field.label)}</dt>
                      <dd>
                        <UsageAmount total={panelSummary[field.key]} currency={field.key === 'cost'} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}

function UsageAmount({ total, currency }: { total: UsageTotal; currency: boolean }) {
  const { t, language } = useI18n()
  const value = finiteNonNegative(total.value)
  const partial = value !== null && total.known < total.total
  const formatted = value === null
    ? t('Unknown')
    : currency
      ? formatUsageCost(value, partial)
      : formatUsageTokens(value, language, partial)

  return (
    <>
      <span
        className={`usage-dialog__number${partial ? ' is-partial' : ''}${value === null ? ' is-unknown' : ''}`}
        aria-hidden={partial ? true : undefined}
      >
        {partial ? '\u2265 ' : ''}{formatted}
      </span>
      {partial ? <span className="usage-dialog__srOnly">{t('At least {value}', { value: formatted })}</span> : null}
      {total.total > 0 && total.known < total.total ? (
        <span className="usage-dialog__coverage">
          {t('{known}/{total} entries reported', { known: total.known, total: total.total })}
        </span>
      ) : null}
    </>
  )
}

function finiteNonNegative(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value >= 0 ? value : null
}
