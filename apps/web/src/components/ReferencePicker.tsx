import type { ReactNode, Ref } from 'react'
import { Check, type Icon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InputClear } from '@/components/ui/input-clear'
import { cn } from '@/lib/utils'

type ReferenceSourceOption<Source> = { id: Source; label: string; icon: Icon }

export function ReferencePicker<Source extends string>({
  title, description, search, sourceLabel, sources, source, onSourceChange, browser, preview, footer,
}: {
  title: string
  description: string
  search: ReactNode
  sourceLabel: string
  sources: readonly ReferenceSourceOption<Source>[]
  source: Source
  onSourceChange: (source: Source) => void
  browser: ReactNode
  preview?: ReactNode
  footer: ReactNode
}) {
  return (
    <DialogContent
      data-dl-reference-picker=""
      forceOverlay
      overlayClassName="bg-black/25 supports-backdrop-filter:backdrop-blur-sm"
      className="flex h-[min(90dvh,46rem)] w-[min(96vw,68rem)] max-w-none flex-col gap-0 overflow-hidden rounded-3xl bg-card p-0 text-card-foreground shadow-xl"
    >
      <DialogHeader className="shrink-0 gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-6 sm:py-4">
        <div className="min-w-0 space-y-0.5">
          <DialogTitle className="truncate">{title}</DialogTitle>
          <DialogDescription className="truncate text-xs" title={description}>{description}</DialogDescription>
        </div>
        {search}
      </DialogHeader>
      <div className="flex min-h-0 flex-1 flex-col border-y border-border/50 sm:flex-row">
        <nav aria-label={sourceLabel}
          className="flex shrink-0 gap-1 overflow-x-auto overscroll-contain bg-fill-subtle p-2 sm:w-44 sm:flex-col sm:overflow-y-auto sm:px-3 sm:py-4">
          {sources.map(({ id, label, icon: SourceIcon }) => (
            <Button key={id} variant="ghost" size="sm" aria-current={source === id ? 'page' : undefined}
              onClick={() => onSourceChange(id)}
              className={cn(
                'h-9 justify-start gap-2.5 px-3 font-normal text-muted-foreground hover:bg-fill-hover sm:h-auto sm:min-h-10 sm:py-1.5 sm:whitespace-normal sm:text-start',
                source === id && 'bg-card font-medium text-foreground shadow-xs ring-1 ring-foreground/5 hover:bg-card dark:hover:bg-card',
              )}>
              <SourceIcon className="size-4.5" weight={source === id ? 'regular' : 'light'} aria-hidden />
              {label}
            </Button>
          ))}
        </nav>
        {browser}
        {preview}
      </div>
      <footer className="shrink-0 px-4 py-3 sm:px-6">{footer}</footer>
    </DialogContent>
  )
}

export function ReferenceSearch({ label, value, onChange, inputRef, children, className }: {
  label: string
  value: string
  onChange: (value: string) => void
  inputRef?: Ref<HTMLInputElement>
  children?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex h-9 shrink-0 items-center rounded-full bg-fill-hover pe-1 focus-within:ring-1 focus-within:ring-outline-active/60 sm:w-1/2 sm:max-w-sm', className)}>
      <InputClear ref={inputRef} type="search" aria-label={label} placeholder={label} value={value} onChange={onChange}
        className="flex-1 border-0 bg-transparent! text-sm [&_input::-webkit-search-cancel-button]:hidden" />
      {children}
    </div>
  )
}

export function ReferencePickerCard({
  title, titleIcon, description, selected, disabled, onSelect, thumbnail, thumbnailClassName, children,
}: {
  title: string
  titleIcon?: ReactNode
  description?: string | undefined
  selected?: boolean
  disabled?: boolean
  onSelect: () => void
  thumbnail: ReactNode
  thumbnailClassName?: string
  children?: ReactNode
}) {
  return (
    <Button variant="ghost" aria-label={title} aria-description={description} aria-pressed={selected}
      disabled={disabled} onClick={onSelect}
      className="group/card flex h-full w-full flex-col items-start justify-start gap-0 rounded-xl border-0 p-0 text-start whitespace-normal hover:bg-transparent disabled:opacity-70 dark:hover:bg-transparent">
      <span className={cn(
        'relative aspect-[4/3] w-full shrink-0 overflow-hidden rounded-xl bg-muted after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-foreground/10 after:ring-inset group-hover/card:after:ring-foreground/35',
        selected && 'ring-2 ring-foreground ring-offset-2 ring-offset-card',
        thumbnailClassName,
      )}>
        {thumbnail}
        {selected && (
          <span className="absolute start-2 top-2 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm ring-1 ring-primary-foreground/40">
            <Check className="size-3" weight="bold" aria-hidden />
          </span>
        )}
      </span>
      <span className="mt-2 flex w-full items-center gap-1.5 px-0.5 text-[13px] leading-5 font-normal">
        {titleIcon}
        <span className="truncate" title={title}>{title}</span>
      </span>
      {children}
    </Button>
  )
}
