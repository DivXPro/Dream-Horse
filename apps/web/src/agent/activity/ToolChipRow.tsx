import { useState } from 'react'
import type { ReactNode } from 'react'
import { CaretDown as ChevronDown } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'

type ToolChipLineProps = {
  icon: ReactNode
  label: string
  chip?: ReactNode
  failed?: boolean
  mono?: boolean
}

function chipClass(failed: boolean, mono: boolean): string {
  return cn(
    'inline-flex h-[22px] min-w-0 flex-1 items-center truncate rounded-md px-1.5 text-[11.5px] ring-1 ring-inset',
    failed
      ? 'bg-destructive/10 text-destructive ring-destructive/25'
      : 'bg-muted/60 text-muted-foreground ring-border/40',
    mono && 'font-mono',
  )
}

function rowClass(failed: boolean): string {
  return cn(
    'group/row -mx-1 flex h-7 w-[calc(100%+8px)] min-w-0 items-center gap-2 rounded-md px-1 text-left transition-colors duration-100 hover:bg-muted/40',
    failed && 'text-destructive',
  )
}

function lineClass(failed: boolean): string {
  return cn(
    '-mx-1 flex h-7 w-[calc(100%+8px)] min-w-0 items-center gap-2 rounded-md px-1 text-left',
    failed && 'text-destructive',
  )
}

export function ToolChipLine({ icon, label, chip, failed = false, mono = false }: ToolChipLineProps) {
  return (
    <div data-tool-chip className={lineClass(failed)}>
      <span className={cn('flex size-4 shrink-0 items-center justify-center', failed ? 'text-destructive' : 'text-muted-foreground')}>
        {icon}
      </span>
      <span className="shrink-0 text-[12.5px] font-medium text-foreground">{label}</span>
      {chip !== undefined && chip !== null && chip !== '' && (
        <span className={chipClass(failed, mono)} title={typeof chip === 'string' ? chip : undefined}>
          {chip}
        </span>
      )}
    </div>
  )
}

export function ToolChipRow({
  icon,
  label,
  chip,
  details,
  failed = false,
  initiallyExpanded = false,
  mono = false,
}: ToolChipLineProps & {
  details: ReactNode
  initiallyExpanded?: boolean
}) {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null)
  const expanded = userExpanded ?? initiallyExpanded

  return (
    <div data-tool-chip className="py-0.5">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setUserExpanded(!expanded)}
        className={rowClass(failed)}
      >
        <span className={cn('relative flex size-4 shrink-0 items-center justify-center', failed ? 'text-destructive' : 'text-muted-foreground')}>
          <span
            className={cn(
              'flex items-center justify-center transition-opacity duration-100 group-hover/row:opacity-0',
              expanded && 'opacity-0',
            )}
          >
            {icon}
          </span>
          <ChevronDown
            className={cn(
              'absolute size-3 transition-[opacity,transform] duration-150 group-hover/row:opacity-100',
              expanded ? 'rotate-0 opacity-100' : '-rotate-90 opacity-0',
            )}
          />
        </span>
        <span className="shrink-0 text-[12.5px] font-medium text-foreground">{label}</span>
        {chip !== undefined && chip !== null && chip !== '' && (
          <span className={chipClass(failed, mono)} title={typeof chip === 'string' ? chip : undefined}>
            {chip}
          </span>
        )}
      </button>
      <div
        aria-hidden={!expanded}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-300 motion-reduce:transition-none',
          expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div
            className={cn(
              'mt-0.5 mb-1 ml-2 flex flex-col gap-0.5 border-l py-0.5 pl-3.5 text-[11.5px] leading-5',
              failed ? 'border-destructive/30 text-destructive' : 'border-border text-muted-foreground',
            )}
          >
            {details}
          </div>
        </div>
      </div>
    </div>
  )
}
