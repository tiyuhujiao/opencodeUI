import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { QuestionInfo } from '../../../src/shared/protocol'
import type { V2FormInfo } from '../../../src/shared/opencodeV2Form'
import { useI18n } from '../i18n'
import { getQuestionIndexAfterOption, getQuestionPage } from '../questionPaging'

export type PendingQuestionState = {
  questionId: string
  questions: QuestionInfo[]
  form?: V2FormInfo
}

export function QuestionBanner({
  pending,
  onReply,
  onReject
}: {
  pending: PendingQuestionState
  onReply: (questionId: string, answers: string[][]) => void
  onReject: (questionId: string) => void
}) {
  const { t } = useI18n()
  const [selected, setSelected] = useState<string[][]>(() => pending.questions.map(() => []))
  const [customAnswers, setCustomAnswers] = useState<string[]>(() => pending.questions.map(() => ''))
  const [questionIndex, setQuestionIndex] = useState(0)

  useEffect(() => {
    setSelected(pending.questions.map(() => []))
    setCustomAnswers(pending.questions.map(() => ''))
    setQuestionIndex(0)
  }, [pending])

  const answers = useMemo(
    () =>
      pending.questions.map((question, index) => {
        const chosen = selected[index] ?? []
        const custom = question.custom === false ? '' : (customAnswers[index] ?? '').trim()
        if (!custom) {
          return chosen
        }
        if (question.multiple) {
          return Array.from(new Set([...chosen, custom]))
        }
        return [custom]
      }),
    [customAnswers, pending.questions, selected]
  )

  const canReply = answers.length === pending.questions.length && answers.every((answer) => answer.length > 0)
  const page = getQuestionPage(questionIndex, pending.questions.length)
  const question = pending.questions[page.index]
  const inputType = question?.multiple ? 'checkbox' : 'radio'
  const groupName = `${pending.questionId}-${String(page.index)}`

  const toggleOption = (questionIndex: number, label: string, multiple: boolean | undefined) => {
    setSelected((current) => {
      const next = current.map((answer) => [...answer])
      const answer = next[questionIndex] ?? []
      if (!multiple) {
        next[questionIndex] = [label]
        return next
      }
      next[questionIndex] = answer.includes(label) ? answer.filter((item) => item !== label) : [...answer, label]
      return next
    })
    setQuestionIndex(getQuestionIndexAfterOption(questionIndex, pending.questions.length, multiple))
  }

  return (
    <div className="question-banner" role="alert">
      <div className="question-banner__header">
        <span>{t('Question needs input')}</span>
        <div className="question-banner__pager">
          <button
            type="button"
            onClick={() => setQuestionIndex(Math.max(0, page.index - 1))}
            disabled={!page.hasPrevious}
            aria-label={t('Previous question')}
            title={t('Previous question')}
          >
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          <span aria-live="polite" title={t('Question {current} of {total}', { current: page.current, total: page.total })}>
            {page.label}
          </span>
          <button
            type="button"
            onClick={() => setQuestionIndex(Math.min(page.total - 1, page.index + 1))}
            disabled={!page.hasNext}
            aria-label={t('Next question')}
            title={t('Next question')}
          >
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="question-banner__body">
        {question ? (
          <fieldset key={`${pending.questionId}-${String(page.index)}`} className="question-banner__question">
              <legend>
                <span className="question-banner__label">{question.header}</span>
                <span className="question-banner__text">{question.question}</span>
              </legend>
              <div className="question-banner__options">
                {question.options.map((option) => (
                  <label key={option.label} className="question-banner__option">
                    <input
                      type={inputType}
                      name={groupName}
                      checked={(selected[page.index] ?? []).includes(option.label)}
                      onChange={() => toggleOption(page.index, option.label, question.multiple)}
                    />
                    <span>
                      <span className="question-banner__optionLabel">{option.label}</span>
                      <span className="question-banner__optionDescription">{option.description}</span>
                    </span>
                  </label>
                ))}
              </div>
              {question.custom !== false ? (
                <input
                  className="question-banner__custom"
                  value={customAnswers[page.index] ?? ''}
                  placeholder={t('Custom answer')}
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    setCustomAnswers((current) => {
                      const next = [...current]
                      next[page.index] = value
                      return next
                    })
                  }}
                />
              ) : null}
          </fieldset>
        ) : null}
      </div>
      <div className="question-banner__actions">
        <button type="button" onClick={() => onReply(pending.questionId, answers)} disabled={!canReply}>
          {t('Reply')}
        </button>
        <button type="button" onClick={() => onReject(pending.questionId)}>
          {t('Dismiss')}
        </button>
      </div>
    </div>
  )
}
