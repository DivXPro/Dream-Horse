import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { ArrowUp, Plus, X } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'

export function PromptBar({
  value,
  onValueChange,
  onSubmit,
  placeholder,
  inputLabel,
  submitAriaLabel,
  clearAriaLabel,
  attachmentLabel,
  attachmentPickerLabel,
  canSubmit = value.trim().length > 0,
  attachments,
  onFilesSelected,
  autoFocus = false,
  testId,
  inputTestId,
}: {
  value: string
  onValueChange: (value: string) => void
  onSubmit: () => void
  placeholder: string
  inputLabel: string
  submitAriaLabel: string
  clearAriaLabel: string
  attachmentLabel?: string
  attachmentPickerLabel?: string
  canSubmit?: boolean
  attachments?: ReactNode
  onFilesSelected?: (files: File[]) => void
  autoFocus?: boolean
  testId?: string
  inputTestId?: string
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    const textarea = inputRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 288)}px`
  }, [value])

  return (
    <form
      data-testid={testId}
      onSubmit={(event) => {
        event.preventDefault()
        if (canSubmit) onSubmit()
      }}
      className="flex w-full flex-col gap-2 rounded-xl border border-border bg-card/60 p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_8px_28px_-20px_rgba(0,0,0,0.18)] transition-colors focus-within:border-ring/60"
    >
      {attachments}
      <div className="flex items-start gap-2">
        <svg
          viewBox="0 0 20 20"
          className="mt-1.5 size-4 shrink-0 text-muted-foreground/60"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M10 3.2 11.4 7l3.8 1.4-3.8 1.4L10 13.6 8.6 9.8 4.8 8.4 8.6 7z" />
          <path d="M15.6 13.4l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" />
        </svg>
        <textarea
          ref={inputRef}
          data-testid={inputTestId}
          value={value}
          autoFocus={autoFocus}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={placeholder}
          aria-label={inputLabel}
          rows={3}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            if (canSubmit) onSubmit()
          }}
          className="max-h-72 min-h-[4.5rem] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-0.5 text-[15px] leading-6 text-foreground [overflow-wrap:anywhere] placeholder:text-muted-foreground/60 focus:outline-none"
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          {onFilesSelected && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                aria-label={attachmentPickerLabel}
                className="hidden"
                onChange={(event) => {
                  const files = event.target.files ? Array.from(event.target.files) : []
                  event.target.value = ''
                  onFilesSelected(files)
                }}
              />
              <button
                type="button"
                aria-label={attachmentLabel}
                onClick={() => fileInputRef.current?.click()}
                className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-muted hover:text-foreground active:scale-95"
              >
                <Plus className="size-4" />
              </button>
            </>
          )}
          {value !== '' && (
            <button
              type="button"
              onClick={() => {
                onValueChange('')
                inputRef.current?.focus()
              }}
              aria-label={clearAriaLabel}
              className="flex size-8 items-center justify-center rounded-lg text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={!canSubmit}
          aria-label={submitAriaLabel}
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-xl transition-[background-color,color,transform] duration-150 enabled:active:scale-95',
            canSubmit
              ? 'bg-foreground text-background hover:bg-foreground/90'
              : 'cursor-not-allowed bg-muted text-muted-foreground',
          )}
        >
          <ArrowUp className="size-4" weight="bold" />
        </button>
      </div>
    </form>
  )
}
