import type { ReactNode } from 'react'
import { Check, type Icon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

type ReferenceSourceOption<Source> = { id: Source; label: string; icon: Icon }

export function ReferencePicker<Source extends string>({
  title, description, sourceLabel, sources, source, onSourceChange, browser, preview, footer,
}: {
  title: string
  description: string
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
      className="flex h-[min(88dvh,48rem)] w-[min(96vw,72rem)] max-w-none flex-col gap-0 overflow-hidden p-0"
    >
      <DialogHeader className="border-b px-4 py-3 sm:px-5">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="truncate">{description}</DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <nav aria-label={sourceLabel}
          className="flex shrink-0 gap-1 overflow-x-auto border-b bg-muted/25 p-2 sm:w-40 sm:flex-col sm:overflow-y-auto sm:border-e sm:border-b-0">
          {sources.map(({ id, label, icon: SourceIcon }) => (
            <Button key={id} variant="ghost" size="sm" aria-current={source === id ? 'page' : undefined}
              onClick={() => onSourceChange(id)}
              className={cn('justify-start', source === id && 'bg-muted font-semibold')}>
              <SourceIcon aria-hidden="true" />
              {label}
            </Button>
          ))}
        </nav>
        {browser}
        {preview}
      </div>
      <footer className="space-y-2 border-t bg-muted/25 px-3 py-2.5 sm:px-4">{footer}</footer>
    </DialogContent>
  )
}

export function ReferencePickerCard({
  title, description, selected, disabled, onSelect, thumbnail, thumbnailClassName, children,
}: {
  title: string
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
      disabled={disabled} onClick={onSelect} className={cn(
        'flex h-full w-full flex-col items-start justify-start gap-1 rounded-lg border border-border/70 bg-background p-1.5 text-start whitespace-normal',
        selected && 'border-primary ring-1 ring-primary',
      )}>
      <span className={cn('relative aspect-[4/3] w-full overflow-hidden rounded-md', thumbnailClassName)}>
        {thumbnail}
        {selected && (
          <span className="absolute start-1 top-1 rounded-full bg-primary p-1 text-primary-foreground">
            <Check className="size-3" aria-hidden="true" />
          </span>
        )}
      </span>
      <span className="line-clamp-2 w-full text-xs font-medium">{title}</span>
      {children}
    </Button>
  )
}
