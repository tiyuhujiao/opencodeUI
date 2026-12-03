import { CheckCircle2, ChevronRight, CircleHelp, Clock3, LoaderCircle, Terminal, XCircle } from 'lucide-react'
import { collectCommandResults, type CommandResult } from '../../../src/shared/commandResults'
import type { TranscriptMessage } from '../../../src/shared/protocol'
import { useI18n } from '../i18n'
import './commandResults.css'

export function CommandResults({ messages, active, onToggle }: {
  messages: TranscriptMessage[]
  active: boolean
  onToggle: () => void
}) {
  const { t } = useI18n()
  const results = collectCommandResults(messages, active)
  if (results.length === 0) return null
  const failed = results.filter((result) => result.status === 'failed').length
  const unknown = results.filter((result) => result.status === 'unknown').length
  return (
    <details className="command-results" onToggle={onToggle}>
      <summary className="command-results__summary">
        <Terminal size={14} aria-hidden="true" />
        <span>{t('Command results')}</span>
        <span className="command-results__count">{results.length}</span>
        {failed > 0 ? <span className="command-results__failure">{t('{count} failed', { count: failed })}</span> : null}
        {unknown > 0 ? <span className="command-results__unknown">{t('{count} unverified', { count: unknown })}</span> : null}
        <ChevronRight className="command-results__chevron" size={13} aria-hidden="true" />
      </summary>
      <div className="command-results__list">
        {results.map((result) => <CommandResultRow key={result.id} result={result} />)}
      </div>
    </details>
  )
}

function CommandResultRow({ result }: { result: CommandResult }) {
  const { t } = useI18n()
  const labels = {
    pending: 'Pending',
    running: 'Running',
    passed: 'Exit 0',
    failed: 'Command failed',
    unknown: 'Exit code unavailable'
  }
  const icons = { pending: Clock3, running: LoaderCircle, passed: CheckCircle2, failed: XCircle, unknown: CircleHelp }
  const Icon = icons[result.status]
  const label = result.exitCode !== undefined && result.exitCode !== 0 && result.status === 'failed'
    ? t('Exit {code}', { code: result.exitCode })
    : t(labels[result.status])
  return (
    <details className={`command-result is-${result.status}`}>
      <summary className="command-result__summary">
        <Icon className="command-result__icon" size={14} aria-hidden="true" />
        <code className="command-result__command">{result.command}</code>
        <span className="command-result__status">{label}</span>
      </summary>
      <div className="command-result__detail">
        {result.cwd ? <div className="command-result__cwd">{result.cwd}</div> : null}
        <pre>{result.output || t('No captured output')}</pre>
        {result.outputTruncated ? <div className="command-result__truncated">{t('Output truncated')}</div> : null}
      </div>
    </details>
  )
}
