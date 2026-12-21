import { Fragment, useState } from 'react'
import { CaretDown, CircleNotch } from '@phosphor-icons/react'
import { isScriptTaskActivity, isScriptTaskRead } from '@dreamloom/script-core'
import type { DramaResourceRefPart, DramaResourceTarget, ScriptTaskCounts, ScriptTaskPart } from '@dreamloom/script-core'
import type { TFunction } from 'i18next'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { DramaResourceTagGroup } from '../DramaResourceTag.js'
import { toolLabelKey, toolNameOf, type ToolPart } from '../tool-presentation.js'
import { ReadToolRow } from './ReadToolGroup.js'
import { ResourceChangeCard } from './ResourceChangeCard.js'
import { ToolChipLine } from './ToolChipRow.js'

export type ScriptTaskInterruption = 'stopped' | 'disconnected'

const countKeys = ['scenes', 'appendedBlocks', 'moveOperations', 'rewriteOperations', 'deleteOperations'] as const

function scriptTaskCountLabels(t: TFunction, counts: ScriptTaskCounts): string[] {
  return countKeys.flatMap((key) => counts[key] > 0 ? [t(`agent.scriptTask.${key}`, { count: counts[key] })] : [])
}

export function ScriptTaskCard({ task, parts, refsByCall, messageId, onResourceNavigate, streaming, interruption }: {
  task: ScriptTaskPart
  parts: ToolPart[]
  refsByCall: ReadonlyMap<string, DramaResourceRefPart[]>
  messageId: string
  onResourceNavigate: (target: DramaResourceTarget) => void
  streaming: boolean
  interruption: ScriptTaskInterruption | undefined
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const { kind, episodeLabel, status, counts, currentTool, activeCount } = task.data
  const running = status === 'running' && streaming && !interruption
  const title = task.data.title ?? t(`agent.scriptTask.${kind}`)
  const target = episodeLabel ? [title, episodeLabel] : [title]
  const failureLabels = [
    ...(counts.failedWriteCalls > 0 ? [t('agent.scriptTask.failedWrites', { count: counts.failedWriteCalls })] : []),
    ...(counts.failedCalls > counts.failedWriteCalls
      ? [t('agent.scriptTask.failedReads', { count: counts.failedCalls - counts.failedWriteCalls })]
      : []),
  ]
  const totals = scriptTaskCountLabels(t, counts)
  const failures = counts.failedCalls > 0 ? t('agent.scriptWriteGroup.failed', { count: counts.failedCalls }) : undefined
  const finalStatus = status === 'running' || status === 'incomplete'
    ? interruption ?? 'incomplete'
    : status
  const titleText = running ? target.join(' · ') : [...target, t(`agent.scriptTask.${finalStatus}`), ...totals].join(' · ')
  const activity = currentTool === 'read_attachment' ? t('agent.scriptTask.readSource')
    : currentTool === 'append_blocks' && kind === 'continue_translation' ? t('agent.scriptTask.writeTranslation')
    : currentTool ? t('agent.scriptTask.activeTool', { tool: t(toolLabelKey(currentTool) ?? currentTool) })
    : t('agent.scriptTask.waiting')
  const additional = activeCount > 1 ? [t('agent.scriptTask.parallel', { count: activeCount - 1 })] : []
  const activityText = [activity, ...additional, ...totals].join(' · ')
  const failureText = failures && <span className="shrink-0 text-destructive" title={failureLabels.join(' · ')}>· {failures}</span>

  return (
    <div className="my-1 min-w-0 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((previous) => !previous)}
        className="-mx-1.5 flex max-w-[calc(100%+0.75rem)] items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12.5px] transition-colors duration-100 hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <CaretDown aria-hidden className={cn('size-3 shrink-0 transition-transform duration-200', !expanded && '-rotate-90')} />
        {running && task.data.title && <CircleNotch aria-label={t('agent.todoList.in_progress')} className="size-3.5 shrink-0 motion-safe:animate-spin" />}
        <span className={running ? 'truncate' : 'min-w-0 break-words'} title={titleText}>{titleText}</span>
        {(!running || (task.data.title && !expanded)) && failureText}
      </button>
      {running && (!task.data.title || expanded) && (
        <div className="flex min-w-0 items-center gap-1.5 pl-3.5 text-xs">
          <CircleNotch aria-hidden className="size-3.5 shrink-0 motion-safe:animate-spin" />
          <span className="truncate" title={activityText}>{activityText}</span>
          {failureText}
        </div>
      )}
      {expanded && (
        <div className="mt-1 flex flex-col gap-0.5 pl-3.5">
          {parts.map((part) => {
            const name = toolNameOf(part)
            if (!running && (part.state === 'input-streaming' || part.state === 'input-available')) {
              return <ToolChipLine key={part.toolCallId} icon={<CircleNotch className="size-3.5" />} label={t(toolLabelKey(name, part.input) ?? name)} chip={t('agent.scriptTask.incomplete')} />
            }
            const refs = refsByCall.get(part.toolCallId)
            return (
              <Fragment key={part.toolCallId}>
                {isScriptTaskActivity(name) && isScriptTaskRead(name)
                  ? <ReadToolRow part={part} />
                  : <ResourceChangeCard part={part} />}
                {refs && <DramaResourceTagGroup messageId={messageId} parts={refs} onNavigate={onResourceNavigate} />}
              </Fragment>
            )
          })}
        </div>
      )}
    </div>
  )
}
