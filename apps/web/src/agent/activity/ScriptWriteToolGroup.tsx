import { useState } from 'react'
import { CaretDown as ChevronDown, CircleNotch as Loader2 } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { toolHasFailed, toolNameOf, type ToolPart } from '../tool-presentation.js'
import { ResourceChangeCard } from './ResourceChangeCard.js'

function successfulBlockCount(part: ToolPart): number {
  if (toolHasFailed(part) || part.state !== 'output-available') return 0
  if (part.output === null || typeof part.output !== 'object' || Array.isArray(part.output)) return 0
  const blockIds = (part.output as Record<string, unknown>)['blockIds']
  return Array.isArray(blockIds) ? blockIds.length : 0
}

export function ScriptWriteToolGroup({ parts }: { parts: ToolPart[] }) {
  const { t } = useTranslation()
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null)
  const running = parts.some((part) => part.state === 'input-streaming' || part.state === 'input-available')
  const completed = parts.filter((part) => part.state === 'output-available' || part.state === 'output-error').length
  const failures = parts.filter(toolHasFailed).length
  const scenes = parts.filter((part) => toolNameOf(part) === 'create_scene' && part.state === 'output-available' && !toolHasFailed(part)).length
  const blocks = parts.filter((part) => toolNameOf(part) === 'append_blocks').reduce((sum, part) => sum + successfulBlockCount(part), 0)
  const editing = parts.some((part) => ['move_block', 'update_block', 'update_block_range'].includes(toolNameOf(part)))
  const savedEdits = parts.filter((part) => part.state === 'output-available' && !toolHasFailed(part))
  const moves = savedEdits.filter((part) => toolNameOf(part) === 'move_block').length
  const rewrites = savedEdits.filter((part) => ['update_block', 'update_block_range'].includes(toolNameOf(part))).length
  const editSummary = [
    t('agent.scriptTask.reorganize'),
    ...(moves > 0 ? [t('agent.scriptTask.moveOperations', { count: moves })] : []),
    ...(rewrites > 0 ? [t('agent.scriptTask.rewriteOperations', { count: rewrites })] : []),
  ].join(' · ')
  const expanded = userExpanded ?? false

  return (
    <div className="my-1 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setUserExpanded(!expanded)}
        className="-mx-1.5 flex w-fit items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12.5px] transition-colors duration-100 hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <ChevronDown className={cn('size-3 shrink-0 transition-transform duration-200', !expanded && '-rotate-90')} />
        {running && <Loader2 className="size-3.5 shrink-0 animate-spin" />}
        <span>
          {running
            ? t('agent.scriptWriteGroup.running', { completed, total: parts.length })
            : editing ? editSummary : t('agent.scriptWriteGroup.summary', { scenes, blocks })}
        </span>
        {failures > 0 && (
          <span className="shrink-0 text-destructive">· {t('agent.scriptWriteGroup.failed', { count: failures })}</span>
        )}
      </button>
      {expanded && (
        <div className="mt-1 flex flex-col gap-0.5">
          {parts.map((part) => <ResourceChangeCard key={part.toolCallId} part={part} />)}
        </div>
      )}
    </div>
  )
}
