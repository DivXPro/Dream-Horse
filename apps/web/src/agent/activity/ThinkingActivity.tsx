import { useEffect, useRef, useState } from 'react'
import { CaretDown as ChevronDown, CaretRight as ChevronRight } from '@phosphor-icons/react'
import type { ReasoningUIPart } from 'ai'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'

/**
 * One-line reasoning status. While the group is still producing text it shows
 * a running line and never auto-expands; once complete, the duration measured
 * during this page session is shown (history has no reliable timing and must
 * not fabricate one). The user's expand choice survives streaming updates.
 */
export function ThinkingActivity({
  parts,
  streaming,
}: {
  parts: ReasoningUIPart[]
  /** This message is the current streaming tail. */
  streaming: boolean
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [seconds, setSeconds] = useState<number | null>(null)
  const startedAt = useRef<number | null>(null)
  const wasRunning = useRef(false)

  const text = parts
    .map((part) => part.text)
    .join('\n\n')
    .trim()
  const running = streaming && parts.some((part) => part.state !== 'done')

  useEffect(() => {
    if (running) {
      if (startedAt.current === null) startedAt.current = Date.now()
      wasRunning.current = true
      return
    }
    if (wasRunning.current && startedAt.current !== null) {
      setSeconds(Math.max(1, Math.round((Date.now() - startedAt.current) / 1000)))
    }
    wasRunning.current = false
  }, [running])

  const duration = seconds === null ? null : Math.max(1, seconds)
  const label = running
    ? t('agent.thinking.running')
    : duration !== null
      ? t('agent.thinking.doneWithDuration', { seconds: duration })
      : t('agent.thinking.done')

  if (text === '') {
    return (
      <p role="status" className={cn('py-1 text-xs text-muted-foreground', running && 'pi-thinking-shimmer')}>
        {label}
      </p>
    )
  }

  return (
    <div className="py-1 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={expanded ? t('agent.thinking.collapse') : t('agent.thinking.expand')}
        onClick={() => setExpanded((value) => !value)}
        className={cn(
          'flex items-center gap-1 rounded text-left transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
          running && 'pi-thinking-shimmer',
        )}
      >
        {expanded ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
        <span>{label}</span>
      </button>
      {expanded && (
        <div className="mt-1 whitespace-pre-wrap pl-[1.125rem] text-xs leading-5 text-muted-foreground/80">{text}</div>
      )}
    </div>
  )
}
