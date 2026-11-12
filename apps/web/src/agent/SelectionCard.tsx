import { useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { blockTypeLabel, useScriptLanguage } from '@dreamloom/script-react'
import type { ConvertibleBlockType } from '@dreamloom/script-react'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import { IconSwap } from '@/components/ui/icon-swap'
import type { SelectionContext } from './selection-context.js'
import type { SelectionRef } from './selection-prompt.js'

/**
 * Roughly four lines of the card's text width. CSS line-clamp does the
 * visual clipping; the budget only decides whether a toggle is worth showing
 * (the same character-based approach as the user message fold — jsdom has no
 * layout, so a measured overflow could not be asserted in tests).
 */
const FOLD_CHARS = 120

/** Folded preview joins hard line breaks: an empty line would eat a whole
    clamped row, leaving a row with nothing but the ellipsis. */
function foldedText(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ')
}

/** What the card body's click asks for: reveal these anchors in the script. */
export type SelectionCardTarget = {
  episodeId: string
  anchors: SelectionRef[]
}

export type SelectionCardProps = {
  selection: SelectionContext
  /** `pending` sits above the chat composer; `sent` is part of a user message. */
  variant: 'pending' | 'sent'
  /** Body action (select in script). The body is only button-like when given. */
  onSelect?: (target: SelectionCardTarget) => void
  /** `pending` only: drop the selection before it is sent. */
  onRemove?: () => void
}

/**
 * One script selection, quoted as a card instead of a text snippet: what kind
 * of block it came from, how much text, and the quote itself (clamped, with an
 * expand toggle). The transcript renders the same card for a sent
 * `data-selection` part, so the pending context and the message that carries
 * it look alike.
 */
export function SelectionCard({ selection, variant, onSelect, onRemove }: SelectionCardProps) {
  const { t } = useTranslation()
  // Block-type labels live in the editor's dictionary; re-render on a language
  // switch the same way the format panel does.
  useScriptLanguage()
  const [expanded, setExpanded] = useState(false)
  const foldable = selection.preview.length > FOLD_CHARS
  const target: SelectionCardTarget = { episodeId: selection.episodeId, anchors: selection.anchors }
  const quote = (
    <p
      className={cn(
        'whitespace-pre-wrap break-words text-sm leading-5',
        foldable && !expanded && 'line-clamp-4',
      )}
    >
      {expanded ? selection.preview : foldedText(selection.preview)}
    </p>
  )

  return (
    <div
      data-testid="dl-selection-card"
      data-variant={variant}
      className={cn(
        'rounded-lg border px-2.5 py-1.5',
        variant === 'pending'
          ? 'border-border bg-card text-card-foreground shadow-sm'
          : 'border-primary-foreground/20 bg-primary-foreground/10',
      )}
    >
      <div className="flex items-center gap-1.5 text-xs">
        <span className={cn('font-medium', variant === 'pending' ? 'text-muted-foreground' : 'opacity-80')}>
          {t('agent.selection.title')}
        </span>
        {selection.blockType !== undefined && (
          <span
            className={cn(
              'rounded px-1 py-0.5',
              variant === 'pending' ? 'bg-muted text-muted-foreground' : 'bg-primary-foreground/15',
            )}
          >
            {blockTypeLabel(selection.blockType as ConvertibleBlockType)}
          </span>
        )}
        <span className="ml-auto tabular-nums opacity-70">
          {t('agent.selection.charCount', { count: selection.preview.length })}
        </span>
      </div>
      {onSelect === undefined ? (
        <div className="mt-1">{quote}</div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          aria-label={t('agent.selection.selectInScript')}
          onClick={() => onSelect(target)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            onSelect(target)
          }}
          className="mt-1 cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-current/40"
        >
          {quote}
        </div>
      )}
      {(foldable || (variant === 'pending' && onRemove !== undefined)) && (
        <div className="mt-1 flex items-center gap-1">
          {foldable && (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
              className="flex items-center gap-0.5 rounded px-1 py-0.5 text-xs opacity-70 transition-opacity hover:opacity-100"
            >
              <IconSwap
                state={expanded ? 'a' : 'b'}
                iconA={<ChevronUp className="size-3" />}
                iconB={<ChevronDown className="size-3" />}
              />
              {expanded ? t('agent.selection.collapse') : t('agent.selection.expand')}
            </button>
          )}
          <span className="flex-1" />
          {variant === 'pending' && onRemove !== undefined && (
            <button
              type="button"
              aria-label={t('agent.selection.remove')}
              onClick={onRemove}
              className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
