import { useState } from 'react'
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { summarizeTool, toolHasFailed, toolLabelKey, toolNameOf, type ToolPart } from '../tool-presentation.js'

/**
 * Adjacent read-only tool calls collapsed into one row. Collapsed by default,
 * including while running. A group containing failures starts expanded once;
 * after the user toggles it, streaming updates never override that choice.
 */
export function ReadToolGroup({ parts }: { parts: ToolPart[] }) {
  const { t } = useTranslation()
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null)

  const running = parts.some((part) => part.state === 'input-streaming' || part.state === 'input-available')
  const failures = parts.filter(toolHasFailed).length
  const expanded = userExpanded ?? failures > 0

  return (
    <div className="my-1 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setUserExpanded(!expanded)}
        className="flex w-full items-center gap-1.5 rounded text-left transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {expanded ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
        {running && <Loader2 className="size-3.5 shrink-0 animate-spin" />}
        <span>{running ? t('agent.readGroup.running') : t('agent.readGroup.summary', { count: parts.length })}</span>
        {failures > 0 && (
          <span className="shrink-0 text-destructive">· {t('agent.readGroup.failed', { count: failures })}</span>
        )}
      </button>

      {expanded && failures > 0 && (
        <p className="mt-1 pl-[1.125rem] text-[11px] text-destructive">
          {t('agent.readGroup.calls', { count: parts.length })} · {t('agent.readGroup.failed', { count: failures })}
        </p>
      )}

      {expanded && (
        <ul className="mt-1.5 space-y-1 border-t border-border/60 pt-1.5">
          {parts.map((part) => {
            const name = toolNameOf(part)
            const labelKey = toolLabelKey(name)
            const summary = part.state === 'output-available' ? summarizeTool(part) : null
            const failed = toolHasFailed(part)
            const stillRunning = part.state === 'input-streaming' || part.state === 'input-available'
            return (
              <li key={part.toolCallId} className={cn('flex items-start gap-2', failed && 'text-destructive')}>
                <span className="shrink-0 font-medium text-foreground/90">{labelKey ? t(labelKey) : name}</span>
                {stillRunning && <span className="shrink-0">{t('agent.toolRunning')}</span>}
                {summary && (
                  <span className="min-w-0 break-words">
                    {summary.params ? t(summary.key, summary.params) : t(summary.key)}
                  </span>
                )}
                {failed && <span className="min-w-0 break-words">{part.errorText}</span>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
