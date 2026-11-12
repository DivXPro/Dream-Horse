import { useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import type { SelectionSnapshot } from '@dreamloom/script-react'
import { useTranslation } from '../i18n/index.js'

/** Anchoring constants, shared with the selection bar the composer replaces. */
const BAR_OFFSET_PX = 44
const VIEWPORT_MARGIN_PX = 8
/** Matches `w-72` below; the box is centred on the selection, so half of it
 *  must stay on screen. */
const COMPOSER_WIDTH_PX = 288

/**
 * The instruction box behind「用 AI 编辑…」. The selection bar closes before it
 * opens (so no toolbar hangs over the text), and it lands in the bar's slot,
 * centred over the selection.
 *
 * Sending hands the instruction to `onSubmit`, which forwards a prompt to the
 * PI panel — the conversation continues there, not here. `Escape` closes it
 * without sending, as does clicking or tabbing away from it.
 */
export function SelectionPromptComposer({
  snapshot,
  onSubmit,
  onClose,
}: {
  snapshot: SelectionSnapshot
  onSubmit: (instruction: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [instruction, setInstruction] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)

  // The bar left focus where it was (the editor); the composer is where the
  // user types next, so it takes focus once — afterwards nothing steals it back.
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // A click anywhere else ends the instruction: the box belongs to the one
  // selection it was opened for. (A mousedown inside — the input, the submit
  // button — keeps it open.)
  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (!formRef.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [onClose])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit(instruction)
  }

  const top = Math.max(VIEWPORT_MARGIN_PX, snapshot.rect.top - BAR_OFFSET_PX)
  const half = COMPOSER_WIDTH_PX / 2
  const left = Math.min(
    Math.max(snapshot.rect.left + snapshot.rect.width / 2, half + VIEWPORT_MARGIN_PX),
    window.innerWidth - half - VIEWPORT_MARGIN_PX,
  )

  return (
    <form
      ref={formRef}
      data-testid="dl-selection-composer"
      aria-label={t('script.ai.customTitle')}
      className="fixed z-50 flex w-72 flex-col gap-1.5 rounded-xl border border-border bg-popover p-2.5 text-popover-foreground shadow-xl"
      style={{ top, left, transform: 'translateX(-50%)' }}
      onSubmit={submit}
      /* Escape lives here, not on `document`: one Escape closes only this box,
         never the PI panel behind it. Keyboard focus is always inside (the
         input autofocuses, the button is its sibling). */
      onKeyDown={(event: KeyboardEvent<HTMLFormElement>) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onClose()
      }}
      /* Tab out to another element ends the instruction too. A null
         `relatedTarget` (a click on inert chrome) is left to the mousedown
         listener above, so clicking the hint text does not close the box. */
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null
        if (next && !event.currentTarget.contains(next)) onClose()
      }}
    >
      <div className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          data-testid="dl-selection-composer-input"
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          /* IME composition owns Enter: committing a Chinese/Japanese
             candidate must not send a half-typed instruction (same guard as
             the chat composer). */
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              onSubmit(instruction)
            }
          }}
          placeholder={t('script.ai.customPlaceholder')}
          aria-label={t('script.ai.customTitle')}
          className="min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-1 text-sm outline-none placeholder:text-muted-foreground/70"
        />
        <button
          type="submit"
          data-testid="dl-selection-composer-submit"
          className="shrink-0 rounded-md bg-primary px-2 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90"
        >
          {t('script.ai.customSubmit')}
        </button>
      </div>
      <p className="px-1.5 text-xs text-muted-foreground">{t('script.ai.customHint')}</p>
    </form>
  )
}
