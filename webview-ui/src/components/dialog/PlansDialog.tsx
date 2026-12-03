import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ClipboardList, FileDown, FilePenLine, LoaderCircle, Play, RefreshCw, X } from 'lucide-react'
import type { AgentSummary, ModelSummary } from '../../../../src/shared/protocol'
import { PLAN_TITLE_MAX_CHARS, type PlanSummary } from '../../../../src/shared/plans'
import { getAgentLabel, getSelectableAgents } from '../../agentOptions'
import { useI18n } from '../../i18n'
import { renderMarkdown } from '../../markdown/renderMarkdown'
import {
  getThinkingOptionsForModel,
  getThinkingSelectionValue,
  toThinkingSelection
} from '../../thinkingOptions'
import type { PlansControls } from '../../usePlans'
import './plansDialog.css'

type PlansDialogProps = {
  open: boolean
  controls: PlansControls
  models: ModelSummary[]
  agents: AgentSummary[]
  running: boolean
  onClose: () => void
  onViewRun: (sessionId: string) => void
  onOpenFileReference: (reference: { path: string; line?: number; column?: number }) => void
}

export function PlansDialog({ open, controls, models, agents, running, onClose, onViewRun, onOpenFileReference }: PlansDialogProps) {
  const { t, language } = useI18n()
  const dialogId = useId()
  const dialogRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [now, setNow] = useState(Date.now())
  const { state } = controls
  const modelOptions = useMemo(() => [...new Map(models.map((model) => [model.name, model])).values()], [models])
  const agentOptions = useMemo(() => getSelectableAgents(agents)
    .filter((agent) => agent.name.trim().toLowerCase() !== 'plan'), [agents])
  const model = modelOptions.find((entry) => entry.name === state.options.model)
  const thinkingOptions = getThinkingOptionsForModel(model)
  const thinkingValue = getThinkingSelectionValue(state.options.thinking === true, state.options.variant ?? '')
  const selectedPlan = state.snapshot?.plans.find((plan) => plan.id === state.selectedId) ?? null
  const busy = state.loading || state.action !== null
  const expired = Boolean(state.preparation && state.preparation.expiresAt <= now)
  const sourceExpired = Boolean(state.source && state.source.expiresAt <= now)
  const text = state.page === 'save' ? state.source?.text : state.preparation?.text
  const preview = useMemo(() => text ? renderMarkdown(text) : '', [text])

  useEffect(() => {
    if (!open || state.page !== 'review' || state.executionPending) return
    const nextModel = modelOptions.some((entry) => entry.name === state.options.model)
      ? state.options.model : modelOptions[0]?.name ?? ''
    const nextAgent = agentOptions.some((entry) => entry.name === state.options.agent)
      ? state.options.agent
      : agentOptions.find((entry) => entry.name.trim().toLowerCase() === 'build')?.name ?? agentOptions[0]?.name ?? ''
    const options = {
      ...state.options,
      model: nextModel,
      agent: nextAgent,
      ...(nextModel !== state.options.model ? { thinking: false, variant: undefined } : {})
    }
    const validThinking = getThinkingOptionsForModel(modelOptions.find((entry) => entry.name === nextModel))
      .includes(getThinkingSelectionValue(options.thinking === true, options.variant ?? ''))
    if (!validThinking) {
      options.thinking = false
      options.variant = undefined
    }
    controls.setOptions(options)
  }, [agentOptions, controls.setOptions, modelOptions, open, state.executionPending, state.options, state.page])

  useEffect(() => {
    if (!open) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [open])

  useEffect(() => {
    if (expired && state.approved) controls.approve(false)
  }, [controls.approve, expired, state.approved])

  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const frame = window.requestAnimationFrame(() => {
      const target = dialogRef.current?.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled])')
      target?.focus({ preventScroll: true })
    })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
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
      const active = document.activeElement
      if (!dialogRef.current?.contains(active) || (event.shiftKey ? active === first : active === last)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        const target = event.shiftKey ? last : first
        target.focus({ preventScroll: true })
      }
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('keydown', onKeyDown, { capture: true })
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [open])

  if (!open) return null
  const title = state.page === 'save' ? 'Save as plan' : state.page === 'review' ? 'Review plan' : 'Plans'
  const canCreate = Boolean(state.source && !sourceExpired && state.title.trim()
    && state.snapshot?.canCreate && !busy && !state.executionPending && !running)
  const canExecute = Boolean(state.preparation && !expired && state.approved
    && !busy && !state.executionPending && !running)
  const refresh = () => {
    controls.refresh()
    if (state.page === 'save') controls.refreshSource()
  }
  const openPreviewReference = (target: EventTarget | null) => {
    const element = target instanceof Element ? target.closest<HTMLElement>('[data-file-path]') : null
    const path = element?.dataset.filePath
    if (!path) return false
    onOpenFileReference({
      path,
      line: filePosition(element.dataset.fileLine),
      column: filePosition(element.dataset.fileColumn)
    })
    return true
  }

  return (
    <div className="overlay plans-dialog__overlay">
      <button type="button" className="overlay__backdrop" tabIndex={-1} onClick={onClose} aria-label={t('Close')} />
      <section
        id="plans-dialog"
        ref={dialogRef}
        className="dialog plans-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${dialogId}-title`}
        tabIndex={-1}
      >
        <header className="dialog__header plans-dialog__header">
          <div className="plans-dialog__heading">
            {state.page !== 'list' ? (
              <button type="button" className="icon-button" onClick={controls.back} aria-label={t('Back to plans')} title={t('Back')}>
                <ArrowLeft size={14} aria-hidden="true" />
              </button>
            ) : <ClipboardList size={15} aria-hidden="true" />}
            <h2 id={`${dialogId}-title`}>{t(title)}</h2>
          </div>
          <div className="plans-dialog__headerActions">
            <button
              type="button"
              className="icon-button"
              onClick={refresh}
              disabled={busy || (state.executionPending && !state.executionUnknown)}
              aria-label={t('Refresh plans')}
              title={t('Refresh plans')}
            >
              {state.loading ? <LoaderCircle className="plans-dialog__spinner" size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
            </button>
            <button type="button" className="icon-button" onClick={onClose} aria-label={t('Close plans')} title={t('Close')}>
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="plans-dialog__body">
          {state.error ? <p className="plans-dialog__error" role="alert">{t(state.error)}</p> : null}
          {[...new Set(state.snapshot?.errors ?? [])].map((error) => (
            <p className="plans-dialog__error" role="alert" key={error}>{t(error)}</p>
          ))}
          {state.executionPending ? (
            <output className="plans-dialog__notice" aria-live="polite">{t(state.executionUnknown ? 'Execution status unknown.' : 'Starting plan execution...')}</output>
          ) : null}
          {state.snapshot?.workspaceAvailable === false ? <p className="plans-dialog__notice">{t('Workspace unavailable')}</p> : null}

          {state.page === 'list' ? (
            <div className="plans-dialog__list">
              {(state.snapshot?.plans ?? []).map((plan) => (
                <button
                  type="button"
                  className="plans-dialog__plan"
                  key={plan.id}
                  disabled={state.executionPending}
                  onClick={() => controls.selectPlan(plan.id)}
                >
                  <span className="plans-dialog__planTitle">{plan.title}</span>
                  <span className="plans-dialog__path">{plan.path}</span>
                  <span className="plans-dialog__planMeta">
                    <span>{formatPlanTime(plan.updatedAt, language)}</span>
                    {plan.lastRun ? <span>{t(runLabel(plan))}</span> : null}
                  </span>
                </button>
              ))}
              {!state.snapshot?.plans.length ? (
                <p className="plans-dialog__empty">{t(state.loading ? 'Loading plans...' : 'No saved plans')}</p>
              ) : null}
            </div>
          ) : null}

          {state.page === 'save' ? (
            <div className="plans-dialog__save">
              <label className="plans-dialog__field" htmlFor={`${dialogId}-title-input`}>
                <span>{t('Plan title')}</span>
                <input
                  id={`${dialogId}-title-input`}
                  value={state.title}
                  maxLength={PLAN_TITLE_MAX_CHARS}
                  autoComplete="off"
                  disabled={state.action?.operation === 'plans.create' || state.executionPending}
                  onChange={(event) => controls.setTitle(event.target.value)}
                />
              </label>
              {sourceExpired ? <p className="plans-dialog__notice">{t('Plan source expired.')}</p> : null}
              {state.action?.operation === 'plans.source' ? <p className="plans-dialog__notice">{t('Loading plan source...')}</p> : null}
            </div>
          ) : null}

          {state.page === 'review' && selectedPlan ? (
            <div className="plans-dialog__review">
              <div className="plans-dialog__document">
                <div className="plans-dialog__documentHeading">
                  <h3>{selectedPlan.title}</h3>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={controls.openFile}
                    disabled={busy || state.executionPending}
                    aria-label={t('Edit plan')}
                    title={t('Edit plan')}
                  >
                    <FilePenLine size={14} aria-hidden="true" />
                  </button>
                </div>
                <p className="plans-dialog__path">{selectedPlan.path}</p>
                {state.preparation?.dirty ? <span className="plans-dialog__unsaved">{t('Not saved')}</span> : null}
                {expired ? <span className="plans-dialog__notice">{t('Plan review expired.')}</span> : null}
                {selectedPlan.lastRun ? (
                  <div className="plans-dialog__lastRun">
                    <span>{t(runLabel(selectedPlan))}</span>
                    {selectedPlan.lastRun.sessionId ? (
                      <button
                        type="button"
                        disabled={running || state.executionPending}
                        onClick={() => onViewRun(selectedPlan.lastRun?.sessionId ?? '')}
                      >{t('View execution')}</button>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="plans-dialog__options">
                <label className="plans-dialog__field" htmlFor={`${dialogId}-model`}>
                  <span>{t('Model')}</span>
                  <select
                    id={`${dialogId}-model`}
                    value={state.options.model}
                    title={state.options.model}
                    disabled={running || state.executionPending || modelOptions.length === 0}
                    onChange={(event) => controls.setOptions({ ...state.options, model: event.target.value, thinking: false, variant: undefined })}
                  >
                    {!modelOptions.length ? <option value="">{t('No models')}</option> : null}
                    {modelOptions.map((entry) => <option value={entry.name} key={entry.name}>{entry.name}</option>)}
                  </select>
                </label>
                <label className="plans-dialog__field" htmlFor={`${dialogId}-agent`}>
                  <span>{t('Agent')}</span>
                  <select
                    id={`${dialogId}-agent`}
                    value={state.options.agent}
                    disabled={running || state.executionPending || agentOptions.length === 0}
                    onChange={(event) => controls.setOptions({ ...state.options, agent: event.target.value })}
                  >
                    {!agentOptions.length ? <option value="">{t('No agents')}</option> : null}
                    {agentOptions.map((entry) => <option value={entry.name} key={entry.name}>{getAgentLabel(entry)}</option>)}
                  </select>
                </label>
                <label className="plans-dialog__field" htmlFor={`${dialogId}-thinking`}>
                  <span>{t('Thinking')}</span>
                  <select
                    id={`${dialogId}-thinking`}
                    value={thinkingValue}
                    disabled={running || state.executionPending || thinkingOptions.length <= 1}
                    onChange={(event) => {
                      const selected = toThinkingSelection(event.target.value)
                      controls.setOptions({ ...state.options, thinking: selected.enabled, variant: selected.variant || undefined })
                    }}
                  >
                    {thinkingOptions.map((option) => <option value={option} key={option}>{t(option)}</option>)}
                  </select>
                </label>
                <fieldset className="plans-dialog__sessionMode">
                  <legend>{t('Execution session')}</legend>
                  <div>
                    {(['new', 'source'] as const).map((mode) => (
                      <button
                        type="button"
                        key={mode}
                        aria-pressed={state.options.sessionMode === mode}
                        disabled={running || state.executionPending}
                        onClick={() => controls.setOptions({ ...state.options, sessionMode: mode })}
                      >{t(mode === 'new' ? 'New session' : 'Source session')}</button>
                    ))}
                  </div>
                </fieldset>
              </div>
              {state.action?.operation === 'plans.prepare' ? <p className="plans-dialog__notice">{t('Loading plan...')}</p> : null}
            </div>
          ) : null}

          {preview ? (
            <section
              className="md-body plans-dialog__preview"
              aria-label={t('Plan contents')}
              onClick={(event) => {
                if (openPreviewReference(event.target)) event.preventDefault()
              }}
              onKeyDown={(event) => {
                if ((event.key === 'Enter' || event.key === ' ') && openPreviewReference(event.target)) {
                  event.preventDefault()
                }
              }}
              // biome-ignore lint/security/noDangerouslySetInnerHtml: Existing Markdown renderer disables raw HTML and restricts links.
              dangerouslySetInnerHTML={{ __html: preview }}
            />
          ) : null}
          {state.snapshot?.truncated ? <output className="plans-dialog__notice">{t('Plan list truncated')}</output> : null}
        </div>

        <footer className="plans-dialog__footer">
          {state.page === 'save' ? (
            <div className="plans-dialog__actions">
              <button type="button" className="plans-dialog__command" disabled={!canCreate} onClick={controls.createPlan}>
                {state.action?.operation === 'plans.create'
                  ? <LoaderCircle className="plans-dialog__spinner" size={14} aria-hidden="true" />
                  : <FileDown size={14} aria-hidden="true" />}
                {t(state.action?.operation === 'plans.create' ? 'Saving...' : 'Save plan')}
              </button>
            </div>
          ) : null}
          {state.page === 'review' ? (
            <>
              <label className="plans-dialog__approval">
                <input
                  type="checkbox"
                  checked={state.approved}
                  disabled={!state.preparation || expired || busy || running || state.executionPending}
                  onChange={(event) => controls.approve(event.target.checked)}
                />
                <span>{t('Approved for execution')}</span>
              </label>
              <div className="plans-dialog__actions">
                {state.executionPending ? (
                  <button type="button" className="plans-dialog__command" disabled aria-busy="true">
                    <LoaderCircle className="plans-dialog__spinner" size={14} aria-hidden="true" />
                    {t('Run plan')}
                  </button>
                ) : !state.preparation || expired ? (
                  <button
                    type="button"
                    className="plans-dialog__command"
                    onClick={controls.reviewPlan}
                    disabled={busy || running || state.executionPending || !state.options.model || !state.options.agent}
                  >
                    {state.action?.operation === 'plans.prepare'
                      ? <LoaderCircle className="plans-dialog__spinner" size={14} aria-hidden="true" />
                      : <RefreshCw size={14} aria-hidden="true" />}
                    {t('Review plan')}
                  </button>
                ) : (
                  <button type="button" className="plans-dialog__command" disabled={!canExecute} onClick={controls.executePlan}>
                    <Play size={14} aria-hidden="true" />
                    {t('Run plan')}
                  </button>
                )}
              </div>
            </>
          ) : null}
        </footer>
      </section>
    </div>
  )
}

function formatPlanTime(value: number, language: string) {
  return new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short' }).format(value)
}

function runLabel(plan: PlanSummary) {
  const labels = {
    running: 'Execution running',
    done: 'Execution completed',
    failed: 'Execution failed',
    stopped: 'Execution stopped',
    unknown: 'Execution status unknown.'
  }
  return plan.lastRun ? labels[plan.lastRun.outcome] : ''
}

function filePosition(value: string | undefined): number | undefined {
  const parsed = value ? Number(value) : NaN
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}
