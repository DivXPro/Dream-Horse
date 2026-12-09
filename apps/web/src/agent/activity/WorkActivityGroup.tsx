import { useState } from 'react'
import { CaretDown, CircleNotch } from '@phosphor-icons/react'
import type { DramaResourceTarget } from '@dreamloom/script-core'
import { useTranslation } from '@/i18n'
import { cn } from '@/lib/utils'
import { DramaResourceTagGroup } from '../DramaResourceTag.js'
import { ToolCard } from '../ToolCard.js'
import type { WorkActivity } from '../message-activity.js'
import { workResults } from './work-results.js'
import { ReadToolRow } from './ReadToolGroup.js'
import { ResourceChangeCard } from './ResourceChangeCard.js'
import { ThinkingActivity } from './ThinkingActivity.js'

export function WorkActivityGroup({ group, streaming, messageId, onResourceNavigate }: {
  group: WorkActivity
  streaming: boolean
  messageId: string
  onResourceNavigate: (target: DramaResourceTarget) => void
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const { pending, results, errors } = workResults(group, streaming)
  const running = streaming && (group.current || pending)
  if (!group.details.length) return running ? <p role="status" className="py-1 text-xs text-muted-foreground">{group.title}</p> : null
  return (
    <div className="my-1 min-w-0 text-xs text-muted-foreground">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="flex max-w-full items-center gap-1.5 rounded-md py-1 text-left text-[12.5px] hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
        <CaretDown aria-hidden className={cn('size-3 shrink-0 transition-transform motion-reduce:transition-none', !expanded && '-rotate-90')} />
        <span className="min-w-0 break-words">
          <span className="font-medium">{group.title}</span>
          {!running && results.map(({ key, params }) => <span key={key}> · {t(key, params ?? {})}</span>)}
          {!streaming && pending && <span> · {t('agent.scriptTask.incomplete')}</span>}
          {errors.map(({ key, params }) => <span key={key} className="text-destructive"> · {t(key, params ?? {})}</span>)}
        </span>
        {running && <CircleNotch aria-label={t('agent.todoList.in_progress')} className="size-3.5 shrink-0 motion-safe:animate-spin" />}
      </button>
      {expanded && <div className="ml-1.5 border-l pl-3">
        {group.details.map((detail, index) => {
          switch (detail.kind) {
            case 'reasoning':
              return <ThinkingActivity key={detail.key} parts={detail.parts} streaming={running && index === group.details.length - 1} />
            case 'resource-refs':
              return <DramaResourceTagGroup key={detail.key} messageId={messageId} parts={detail.parts} onNavigate={onResourceNavigate} />
            case 'read-tools':
              return detail.parts.map((part) => <ReadToolRow key={part.toolCallId} part={part} />)
            case 'write-tool':
              return <ResourceChangeCard key={detail.key} part={detail.part} />
            case 'unknown-tool':
              return <ToolCard key={detail.key} part={detail.part} />
            default:
              return detail.parts.map((part) => <ResourceChangeCard key={part.toolCallId} part={part} />)
          }
        })}
      </div>}
    </div>
  )
}
