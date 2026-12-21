import { useState } from 'react'
import { CaretDown as ChevronDown, CircleNotch as Loader2 } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { toolHasFailed, type ToolPart } from '../tool-presentation.js'
import { ResourceChangeCard } from './ResourceChangeCard.js'

export function OperationWriteToolGroup({ parts, translationKey }: {
  parts: ToolPart[]
  translationKey: 'agent.cameraStudioWriteGroup' | 'agent.interactiveWriteGroup'
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const running = parts.some((part) => part.state === 'input-streaming' || part.state === 'input-available')
  const completed = parts.filter((part) => part.state === 'output-available' || part.state === 'output-error').length
  const failures = parts.filter(toolHasFailed).length

  return (
    <div className="my-1 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="-mx-1.5 flex w-fit items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[12.5px] transition-colors duration-100 hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <ChevronDown className={cn('size-3 shrink-0 transition-transform duration-200', !expanded && '-rotate-90')} />
        {running && <Loader2 className="size-3.5 shrink-0 animate-spin" />}
        <span>
          {running
            ? t(`${translationKey}.running`, { completed, total: parts.length })
            : t(`${translationKey}.summary`, { count: completed - failures })}
        </span>
        {failures > 0 && (
          <span className="shrink-0 text-destructive">· {t(`${translationKey}.failed`, { count: failures })}</span>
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
