import { CircleNotch } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'
import { DitherField } from './DitherField.js'

/** Keep the backdrop mounted so it can fade off the image when the job ends. */
export function ImageGenerationOverlay({ busy, status, statusTestId, className }: {
  busy: boolean
  status?: string | undefined
  statusTestId?: string | undefined
  className?: string
}) {
  return (
    <>
      <div
        data-testid="media-busy"
        data-busy={busy}
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] transition-opacity duration-500 ease-out motion-reduce:transition-none',
          busy ? 'opacity-100' : 'opacity-0',
          className,
        )}
      >
        <div className="dl-media-busy-surface absolute inset-0 bg-muted/85" />
        {busy && <DitherField className="absolute inset-0 h-full w-full text-foreground/70" />}
      </div>
      {status && (
        <div
          role="status"
          data-testid={statusTestId}
          className="pointer-events-none absolute inset-x-2 top-2 z-10 mx-auto flex w-fit max-w-full items-center gap-1.5 rounded-full bg-background/90 px-2.5 py-1 text-xs text-foreground shadow-sm"
        >
          {busy && <CircleNotch aria-hidden="true" className="size-3.5 shrink-0 motion-safe:animate-spin" />}
          <span className="truncate">{status}</span>
        </div>
      )}
    </>
  )
}
