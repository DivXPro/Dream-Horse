import { Image as ImageIcon, X } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export function ImageReferenceChip({
  imageUrl,
  name,
  typeLabel,
  removeLabel,
  glass,
  invalid = false,
  reason,
  onRemove,
}: {
  imageUrl: string
  name: string
  typeLabel: string
  removeLabel: string
  glass: boolean
  invalid?: boolean
  reason?: string | undefined
  onRemove(): void
}) {
  return (
    <div
      className={cn(
        'group/ref nodrag relative flex h-8 shrink-0 items-center rounded-lg border p-0.5 transition-colors duration-[250ms]',
        glass
          ? 'border-white/15 bg-white/8 text-white group-hover/ref:bg-white/14'
          : 'border-border/70 bg-background/75 text-foreground group-hover/ref:bg-muted',
        invalid && (glass
          ? 'border-red-300/60 bg-red-950/35 text-red-50 group-hover/ref:bg-red-950/45'
          : 'border-destructive/45 bg-destructive/10 text-destructive group-hover/ref:bg-destructive/15'),
      )}
      title={invalid && reason ? reason : name}
    >
      <span className="flex size-7 shrink-0 items-center justify-center">
        <img
          src={imageUrl}
          alt=""
          className="size-7 rounded-md object-cover transition-[width,height] duration-[250ms] ease-out group-hover/ref:size-6"
        />
      </span>
      <span className="flex max-w-0 flex-col justify-center overflow-hidden whitespace-nowrap opacity-0 transition-[max-width,opacity] duration-[250ms] ease-out group-hover/ref:max-w-36 group-hover/ref:opacity-100 group-focus-within/ref:max-w-36 group-focus-within/ref:opacity-100">
        <span className="truncate px-2 text-[11px] leading-[14px] font-medium">{name}</span>
        <span className={cn('truncate px-2 text-[9px] leading-3', glass ? 'text-white/55' : 'text-muted-foreground')}>
          {typeLabel}
        </span>
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={removeLabel}
        title={removeLabel}
        className={cn(
          'pointer-events-none absolute -top-1.5 -left-1.5 size-4 rounded-full border p-0 opacity-0 shadow-sm transition-[opacity,background-color,color] duration-150 group-hover/ref:pointer-events-auto group-hover/ref:opacity-100 group-focus-within/ref:pointer-events-auto group-focus-within/ref:opacity-100',
          glass
            ? 'border-white/25! bg-neutral-950/80! text-white hover:bg-neutral-900! hover:text-white'
            : 'border-border! bg-background! text-foreground hover:bg-muted! hover:text-foreground',
        )}
        onClick={(event) => {
          event.stopPropagation()
          onRemove()
        }}
      >
        <X className="size-2.5" />
      </Button>
      {invalid && (
        <span
          aria-hidden="true"
          title={reason}
          className="absolute -top-1.5 -right-1.5 z-[4] grid size-[15px] place-items-center rounded-full border border-white/90 bg-[#b42318] text-[9px] leading-none font-bold text-white shadow-sm"
        >
          !
        </span>
      )}
    </div>
  )
}

export function SimpleReferenceChip({
  name,
  typeLabel,
  Icon,
  removeLabel,
  glass = false,
  invalid = false,
  reason,
  onRemove,
}: {
  name: string
  typeLabel: string
  Icon: typeof ImageIcon
  removeLabel: string
  glass?: boolean
  invalid?: boolean
  reason?: string | undefined
  onRemove(): void
}) {
  return (
    <div
      className={cn(
        'group/ref nodrag relative flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2 transition-colors duration-[250ms]',
        glass
          ? 'border-white/15 bg-white/8 text-white group-hover/ref:bg-white/14'
          : 'border-border/70 bg-background/75 text-foreground group-hover/ref:bg-muted',
        invalid && (glass
          ? 'border-red-300/60 bg-red-950/35 text-red-50 group-hover/ref:bg-red-950/45'
          : 'border-destructive/45 bg-destructive/10 text-destructive group-hover/ref:bg-destructive/15'),
      )}
      title={invalid && reason ? reason : name}
    >
      <Icon className={cn('size-3.5 shrink-0', glass ? 'text-white/75' : 'text-muted-foreground')} />
      <span className="max-w-28 truncate text-[11px] font-medium">{name}</span>
      <span className={cn('text-[9px]', glass ? 'text-white/55' : 'text-muted-foreground')}>{typeLabel}</span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={removeLabel}
        title={removeLabel}
        className={cn(
          'pointer-events-none absolute -top-1.5 -left-1.5 size-4 rounded-full border p-0 opacity-0 shadow-sm transition-[opacity,background-color,color] duration-150 group-hover/ref:pointer-events-auto group-hover/ref:opacity-100 group-focus-within/ref:pointer-events-auto group-focus-within/ref:opacity-100',
          glass
            ? 'border-white/25! bg-neutral-950/80! text-white hover:bg-neutral-900! hover:text-white'
            : 'border-border! bg-background! text-foreground hover:bg-muted! hover:text-foreground',
        )}
        onClick={(event) => {
          event.stopPropagation()
          onRemove()
        }}
      >
        <X className="size-2.5" />
      </Button>
      {invalid && (
        <span
          aria-hidden="true"
          title={reason}
          className="absolute -top-1.5 -right-1.5 z-[4] grid size-[15px] place-items-center rounded-full border border-white/90 bg-[#b42318] text-[9px] leading-none font-bold text-white shadow-sm"
        >
          !
        </span>
      )}
    </div>
  )
}
