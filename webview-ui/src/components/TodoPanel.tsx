import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { countCompletedTodos, normalizeTodoStatus, todoStatusLabel, type TodoItem } from '../todos'

export function TodoPanel({ todos }: { todos: TodoItem[] }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(true)
  const todoIdentity = todos.map((todo) => todo.content).join('\u001f')
  const previousTodoIdentityRef = useRef('')

  useEffect(() => {
    if (todos.length === 0) {
      previousTodoIdentityRef.current = ''
      return
    }

    if (previousTodoIdentityRef.current !== todoIdentity) {
      previousTodoIdentityRef.current = todoIdentity
      setOpen(true)
    }
  }, [todoIdentity, todos.length])

  if (todos.length === 0) {
    return null
  }

  const completed = countCompletedTodos(todos)
  const activeTodo = todos.find((todo) => normalizeTodoStatus(todo.status) === 'in_progress')
  const summaryText = activeTodo?.content ?? todos.find((todo) => normalizeTodoStatus(todo.status) !== 'completed')?.content ?? t('All done')

  return (
    <details
      className="composer-todo"
      open={open}
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="composer-todo__summary">
        <span className="composer-todo__chevron" aria-hidden="true" />
        <span className="composer-todo__title">{t('Todos')}</span>
        <span className="composer-todo__progress">
          {completed}/{todos.length}
        </span>
        <span className="composer-todo__current">{summaryText}</span>
      </summary>
      <div className="composer-todo__list">
        {todos.map((todo, index) => {
          const status = normalizeTodoStatus(todo.status)
          const statusKind = status === 'completed' ? 'completed' : status === 'in_progress' ? 'active' : 'pending'
          return (
            <div key={`${todo.content}-${String(index)}`} className={`composer-todo__item composer-todo__item--${statusKind}`}>
              <span className={`composer-todo__mark composer-todo__mark--${statusKind}`} aria-hidden="true" />
              <span className="composer-todo__content">{todo.content}</span>
              <span className="composer-todo__state">{t(todoStatusLabel(todo.status))}</span>
            </div>
          )
        })}
      </div>
    </details>
  )
}
