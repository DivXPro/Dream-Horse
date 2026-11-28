import { useState } from 'react'
import { CaretDown, Check, Circle, CircleNotch } from '@phosphor-icons/react'
import type { TodoList } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'

const statusView = {
  completed: { icon: Check, color: 'text-emerald-700 dark:text-emerald-400' },
  in_progress: { icon: CircleNotch, color: 'text-primary motion-safe:animate-spin' },
  incomplete: { icon: Circle, color: 'text-muted-foreground' },
  pending: { icon: Circle, color: 'text-muted-foreground' },
}

export function TodoListCard({
  todos,
  streaming,
  className,
}: {
  todos: TodoList
  streaming: boolean
  className?: string
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(true)
  const completed = todos.filter(({ status }) => status === 'completed').length

  return (
    <section className={cn('min-w-0 rounded-lg border border-border text-xs text-muted-foreground', className)}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((previous) => !previous)}
        className="flex w-full items-center gap-2 rounded-[inherit] px-3 py-2 text-left transition-colors duration-100 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <CaretDown
          aria-hidden
          className={cn('size-3 shrink-0 transition-transform duration-200', !expanded && '-rotate-90')}
        />
        <span className="text-[12.5px] font-semibold text-foreground">{t('agent.todoList.title')}</span>
        <span className="ml-auto text-[11.5px] tabular-nums">
          {t('agent.todoList.progress', { completed, total: todos.length })}
        </span>
      </button>
      {expanded && (
        <ol className="flex flex-col gap-0.5 px-1.5 pb-1.5">
          {todos.map((todo) => {
            const status = todo.status === 'in_progress' && !streaming ? 'incomplete' : todo.status
            const active = status === 'in_progress'
            const finished = status === 'completed'
            const { icon: Icon, color } = statusView[status]
            return (
              <li
                key={todo.id}
                aria-current={active ? 'step' : undefined}
                className={cn(
                  'flex min-h-7 items-center gap-2 rounded-md px-1.5 py-1 text-[12px] leading-5',
                  !finished && 'text-foreground',
                  active && 'bg-primary/10 font-medium',
                )}
              >
                <Icon aria-hidden className={cn('size-3.5 shrink-0', color)} />
                <span className={cn('min-w-0 wrap-anywhere', finished && 'line-through')}>{todo.content}</span>
                <span className={cn(
                  'ml-auto shrink-0 text-[11px] font-normal',
                  active ? 'text-primary' : 'text-muted-foreground',
                  (finished || status === 'incomplete' || status === 'pending') && 'sr-only',
                )}>
                  {t(`agent.todoList.${status}`)}
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
