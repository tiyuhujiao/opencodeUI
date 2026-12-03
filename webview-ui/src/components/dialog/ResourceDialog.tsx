import { useEffect, useId, useRef, useState } from 'react'
import { Bot, BrainCircuit, Check, LoaderCircle, RefreshCw, Server, Sparkles, X } from 'lucide-react'
import type {
  AgentSummary,
  ComposerMcpServerSummary,
  ComposerSkillSummary
} from '../../../../src/shared/protocol'
import { useI18n } from '../../i18n'
import { getAgentLabel, getSelectableAgents } from '../../agentOptions'
import { useResourceConfiguration } from '../../useResourceConfiguration'
import { ResourceConfigurationPanel } from './ResourceConfigurationPanel'
import './resourceConfiguration.css'

export type ResourceDialogKind = 'mcp' | 'skills' | 'agents' | 'thinking'

type ResourceDialogProps = {
  kind: ResourceDialogKind | null
  mcpServers: ComposerMcpServerSummary[]
  skills: ComposerSkillSummary[]
  agents: AgentSummary[]
  agentsLoading?: boolean
  agentsError?: string | null
  thinkingOptions: string[]
  selectedAgent: string
  selectedThinking: string
  pendingMcpTargets: Map<string, boolean>
  refreshing: boolean
  mcpError: string | null
  onToggleMcp: (server: ComposerMcpServerSummary) => void
  onSelectSkill: (skill: ComposerSkillSummary) => void
  onSelectAgent: (agent: string) => void
  onSelectThinking: (value: string) => void
  onRefresh: () => void
  onClose: () => void
}

const titles: Record<ResourceDialogKind, string> = {
  mcp: 'MCP Servers',
  skills: 'Skills',
  agents: 'Agents',
  thinking: 'Thinking'
}

function ResourceKindIcon({ kind }: { kind: ResourceDialogKind }) {
  if (kind === 'mcp') {
    return <Server size={14} strokeWidth={1.8} />
  }
  if (kind === 'skills') {
    return <Sparkles size={14} strokeWidth={1.8} />
  }
  if (kind === 'agents') {
    return <Bot size={14} strokeWidth={1.8} />
  }
  return <BrainCircuit size={14} strokeWidth={1.8} />
}

export function ResourceDialog(props: ResourceDialogProps) {
  const { t } = useI18n()
  const { kind, onClose } = props
  const dialogId = useId()
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const resourcesTabRef = useRef<HTMLButtonElement | null>(null)
  const configurationTabRef = useRef<HTMLButtonElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [view, setView] = useState<{ kind: ResourceDialogKind | null; page: 'resources' | 'configuration' }>({
    kind: null,
    page: 'resources'
  })
  const page = view.kind === kind ? view.page : 'resources'
  const configuration = useResourceConfiguration(kind && kind !== 'thinking' && page === 'configuration' ? kind : null)
  const refreshing = page === 'configuration'
    ? configuration.state.loading
    : kind === 'agents' ? props.agentsLoading === true : props.refreshing
  const refreshDisabled = refreshing || (page === 'configuration' && (configuration.state.action !== null || configuration.state.creating))

  useEffect(() => setView({ kind, page: 'resources' }), [kind])

  useEffect(() => {
    if (!kind) {
      return
    }
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const frame = window.requestAnimationFrame(() => {
      const target = resourcesTabRef.current ?? dialogRef.current?.querySelector<HTMLElement>('button:not([disabled])')
      target?.focus({ preventScroll: true })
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
      window.cancelAnimationFrame(frame)
      window.removeEventListener('keydown', onKeyDown, { capture: true })
      if (previousFocus?.isConnected) {
        previousFocus.focus({ preventScroll: true })
      }
    }
  }, [kind])

  if (!kind) {
    return null
  }

  const selectPage = (next: 'resources' | 'configuration') => {
    setView({ kind, page: next })
    const target = next === 'resources' ? resourcesTabRef.current : configurationTabRef.current
    target?.focus({ preventScroll: true })
  }

  return (
    <div className="overlay">
      <button type="button" className="overlay__backdrop" tabIndex={-1} onClick={onClose} aria-label={t('Close')} />
      <div
        ref={dialogRef}
        className={`dialog resource-dialog${kind === 'thinking' ? '' : ' resource-dialog--configured'}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${dialogId}-title`}
        tabIndex={-1}
      >
        <header className="dialog__header">
          <div className="resource-dialog__heading">
            <span className={`resource-dialog__kindIcon resource-dialog__kindIcon--${kind}`} aria-hidden="true">
              <ResourceKindIcon kind={kind} />
            </span>
            <h2 className="dialog__title" id={`${dialogId}-title`}>{t(titles[kind])}</h2>
          </div>
          <div className="resource-dialog__headerActions">
            {(kind === 'mcp' || kind === 'skills' || kind === 'agents') ? (
              <button
                type="button"
                className={`icon-button resource-dialog__refresh${refreshing ? ' is-loading' : ''}`}
                onClick={page === 'configuration' ? configuration.refresh : props.onRefresh}
                aria-label={refreshing ? t('Refreshing') : t('Refresh')}
                aria-busy={refreshing}
                title={refreshing ? t('Refreshing') : t('Refresh')}
                disabled={refreshDisabled}
              >
                <RefreshCw size={14} strokeWidth={1.8} />
              </button>
            ) : null}
            <button type="button" className="icon-button" onClick={onClose} aria-label={t('Close')} title={t('Close')}>
              <X size={15} strokeWidth={1.8} />
            </button>
          </div>
        </header>

        {kind !== 'thinking' ? (
          <div className="resource-dialog__tabs" role="tablist" aria-label={t('Resource view')}>
            {(['resources', 'configuration'] as const).map((tab) => (
              <button
                key={tab}
                ref={tab === 'resources' ? resourcesTabRef : configurationTabRef}
                type="button"
                role="tab"
                id={`${dialogId}-${tab}-tab`}
                aria-controls={`${dialogId}-${tab}-panel`}
                aria-selected={page === tab}
                tabIndex={page === tab ? 0 : -1}
                onClick={() => selectPage(tab)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault()
                    selectPage(tab === 'resources' ? 'configuration' : 'resources')
                  } else if (event.key === 'Home' || event.key === 'End') {
                    event.preventDefault()
                    selectPage(event.key === 'Home' ? 'resources' : 'configuration')
                  }
                }}
              >
                {t(tab === 'resources' ? 'Resources' : 'Configuration')}
              </button>
            ))}
          </div>
        ) : null}
        {kind === 'thinking' ? <ThinkingList {...props} /> : (
          <div
            className="resource-dialog__content"
            role="tabpanel"
            id={`${dialogId}-${page}-panel`}
            aria-labelledby={`${dialogId}-${page}-tab`}
          >
            {page === 'configuration' ? <ResourceConfigurationPanel kind={kind} controls={configuration} /> : (
              <>
                {kind === 'mcp' ? <McpList {...props} /> : null}
                {kind === 'skills' ? <SkillList {...props} /> : null}
                {kind === 'agents' ? <AgentList {...props} /> : null}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function McpList(props: ResourceDialogProps) {
  const { t } = useI18n()
  return (
    <div className="resource-dialog__list" aria-live="polite">
      {props.mcpError ? <div className="dialog__error resource-dialog__error" role="alert">{t(props.mcpError)}</div> : null}
      {props.mcpServers.length === 0 ? (
        <div className="dialog__empty">{props.refreshing ? t('Loading MCP servers...') : t('No MCP servers')}</div>
      ) : null}
      {props.mcpServers.map((server) => {
        const pending = props.pendingMcpTargets.has(server.name)
        const targetEnabled = props.pendingMcpTargets.get(server.name)
        const visualEnabled = pending ? targetEnabled === true : server.enabled
        const normalizedStatus = server.status.trim().toLowerCase()
        const failed = Boolean(server.error) || normalizedStatus === 'failed' || normalizedStatus === 'error'
        const visualState = pending
          ? targetEnabled
            ? 'connecting'
            : 'disconnecting'
          : failed
            ? 'error'
            : server.enabled
              ? 'connected'
              : 'disabled'
        const statusLabel = pending
          ? targetEnabled
            ? 'Connecting...'
            : 'Disconnecting...'
          : server.error || (server.enabled ? 'Connected' : normalizedStatus === 'disabled' ? 'Disabled' : server.status)
        return (
          <div className={`resource-dialog__item resource-dialog__item--mcp is-${visualState}`} key={server.name} aria-busy={pending}>
            <div className="resource-dialog__main">
              <div className="resource-dialog__name">{server.name}</div>
              <div className={`resource-dialog__status is-${visualState}`}>
                {pending ? (
                  <LoaderCircle className="resource-dialog__statusSpinner" size={11} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <span className="resource-dialog__statusDot" aria-hidden="true" />
                )}
                <span>{t(statusLabel)}</span>
              </div>
            </div>
            <button
              type="button"
              className={`resource-switch${visualEnabled ? ' is-on' : ''}${pending ? ' is-pending' : ''}`}
              role="switch"
              aria-checked={visualEnabled}
              aria-busy={pending}
              aria-label={pending ? `${statusLabel} ${server.name}` : `${server.enabled ? 'Disable' : 'Enable'} ${server.name}`}
              disabled={pending}
              onClick={() => props.onToggleMcp(server)}
            >
              <span className="resource-switch__thumb" />
            </button>
          </div>
        )
      })}
    </div>
  )
}

function SkillList(props: ResourceDialogProps) {
  const { t } = useI18n()
  return (
    <div className="resource-dialog__list">
      {props.skills.length === 0 ? <div className="dialog__empty">{props.refreshing ? t('Loading skills...') : t('No skills')}</div> : null}
      {props.skills.map((skill) => (
        <button type="button" className="resource-dialog__item" key={skill.name} onClick={() => props.onSelectSkill(skill)}>
          <span className="resource-dialog__main">
            <span className="resource-dialog__name">{skill.name}</span>
            {skill.description ? <span className="resource-dialog__status">{skill.description}</span> : null}
          </span>
        </button>
      ))}
    </div>
  )
}

function AgentList(props: ResourceDialogProps) {
  const { t } = useI18n()
  const agents = getSelectableAgents(props.agents)
  return (
    <div className="resource-dialog__list" aria-live="polite">
      {props.agentsError ? <div className="dialog__error resource-dialog__error" role="alert">{t(props.agentsError)}</div> : null}
      {agents.length === 0 ? (
        <div className="dialog__empty">{props.agentsLoading ? t('Loading agents...') : t('No agents')}</div>
      ) : null}
      {agents.map((agent) => {
        const selected = agent.name === props.selectedAgent
        return (
          <button type="button" className={`resource-dialog__item${selected ? ' is-selected' : ''}`} key={agent.name} onClick={() => props.onSelectAgent(agent.name)}>
            <span className="resource-dialog__main">
              <span className="resource-dialog__name">{getAgentLabel(agent)}</span>
              {agent.description ? <span className="resource-dialog__status">{agent.description}</span> : null}
            </span>
            {selected ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : null}
          </button>
        )
      })}
    </div>
  )
}

function ThinkingList(props: ResourceDialogProps) {
  return (
    <div className="resource-dialog__list">
      {props.thinkingOptions.map((option) => {
        const selected = option === props.selectedThinking
        return (
          <button type="button" className={`resource-dialog__item${selected ? ' is-selected' : ''}`} key={option} onClick={() => props.onSelectThinking(option)}>
            <span className="resource-dialog__name">{option}</span>
            {selected ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : null}
          </button>
        )
      })}
    </div>
  )
}
