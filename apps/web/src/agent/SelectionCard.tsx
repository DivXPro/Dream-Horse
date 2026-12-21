import { CursorText as TextCursorInput, X } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import type { SelectionContext } from './selection-context.js'
import type { SelectionRef } from './selection-prompt.js'

/** The chip is an identifier, not a preview: keep it to one short line. */
const SUMMARY_CHARS = 10

/** Join hard line breaks, then cap the summary at ten characters. */
function summaryOf(text: string): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim())
  return chars.length > SUMMARY_CHARS ? `${chars.slice(0, SUMMARY_CHARS).join('')}…` : chars.join('')
}

/** What the card body's click asks for: reveal these anchors in the script. */
export type SelectionCardTarget = {
  episodeId: string
  anchors: SelectionRef[]
}

export type SelectionCardProps = {
  selection: SelectionContext
  /** `pending` sits inside the chat composer; `sent` is part of a user message. */
  variant: 'pending' | 'sent'
  /** Body action (select in script). The body is only button-like when given. */
  onSelect?: (target: SelectionCardTarget) => void
  /** `pending` only: drop the selection before it is sent. */
  onRemove?: () => void
}

/**
 * One script selection, shaped like an attachment chip: a text-selection icon
 * and a ten-character summary, with remove on the trailing edge. The transcript
 * renders the same chip for a sent `data-selection` part, so the pending
 * context and the message that carries it look alike.
 */
export function SelectionCard({ selection, variant, onSelect, onRemove }: SelectionCardProps) {
  const { t } = useTranslation()
  const target: SelectionCardTarget = { episodeId: selection.episodeId, anchors: selection.anchors }
  const summary = summaryOf(selection.preview)
  const body = (
    <>
      <TextCursorInput className="size-3.5 shrink-0 opacity-70" />
      <span className="min-w-0 truncate" title={selection.preview}>
        {summary}
      </span>
    </>
  )

  return (
    <div
      data-testid="dl-selection-card"
      data-variant={variant}
      className={cn(
        'flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md py-1 pr-1 pl-1.5 text-[11.5px] transition-colors',
        variant === 'pending' ? 'bg-muted/70 text-muted-foreground' : 'bg-muted/55 text-muted-foreground',
      )}
    >
      {onSelect === undefined ? (
        <div className="flex min-w-0 items-center gap-1.5">{body}</div>
      ) : (
        <button
          type="button"
          aria-label={t('agent.selection.selectInScript')}
          onClick={() => onSelect(target)}
          className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-current/40"
        >
          {body}
        </button>
      )}
      {variant === 'pending' && onRemove !== undefined && (
        <button
          type="button"
          aria-label={t('agent.selection.remove')}
          onClick={onRemove}
          className="-my-1 flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}
