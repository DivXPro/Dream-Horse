import { useState } from 'react'
import { ChevronDown, ChevronRight, Loader2, TriangleAlert, Check } from 'lucide-react'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { describeToolChange, toolNameOf, type ToolPart } from '../tool-presentation.js'

/**
 * One business change per write tool. Expanded by default so the change stays
 * visible after completion; the user can fold it to a single line. There is
 * deliberately no approval UI in this phase.
 */
export function ResourceChangeCard({ part }: { part: ToolPart }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(true)
  const change = describeToolChange(part)
  const resource = change.resourceKey ? t(change.resourceKey) : ''
  const action = t(change.actionKey, { resource, ...change.actionParams })
  const running = part.state === 'input-streaming' || part.state === 'input-available'
  const failed = change.failed

  return (
    <div
      className={cn(
        'my-1 rounded-lg border px-3 py-2 text-xs',
        failed
          ? 'border-destructive/50 bg-destructive/10 text-destructive'
          : 'border-border bg-muted/30 text-muted-foreground',
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className={cn(
          'flex w-full items-center gap-1.5 rounded text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
          failed ? 'text-destructive' : 'hover:text-foreground',
        )}
      >
        {expanded ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
        {running ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin" />
        ) : failed ? (
          <TriangleAlert className="size-3.5 shrink-0" />
        ) : (
          <Check className="size-3.5 shrink-0" />
        )}
        <span className="font-medium text-foreground/90">{action}</span>
        <span className="sr-only">{toolNameOf(part)}</span>
      </button>

      {expanded && (
        <div className="mt-1 space-y-0.5 pl-[1.125rem]">
          {change.target && (
            <p className="break-words text-foreground/90">
              {t(change.target.key, change.target.params ?? {})}
            </p>
          )}
          {change.details.map((detail) => (
            <p key={detail.key} className="break-words">
              {t(detail.key, detail.params ?? {})}
            </p>
          ))}
          {failed && part.errorText && <p className="break-words">{part.errorText}</p>}
        </div>
      )}
    </div>
  )
}
