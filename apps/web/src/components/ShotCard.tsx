import type { Shot } from '@dreamloom/script-core'
import { ImageOff } from 'lucide-react'

export type ShotCardProps = {
  shot: Shot
  /** Derived display number, e.g. "01-01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  /** Card click — opens the canvas focused on this shot. */
  onOpen?(): void
}

/**
 * A shot thumbnail on the storyboard board: the image with the number badge
 * overlaid, and nothing else. The board is the read-only overview — clicking
 * the card opens the canvas focused on this shot, where all editing happens.
 */
export function ShotCard({ shot, number, imageUrl, onOpen }: ShotCardProps) {
  const label = `SHOT ${number}`

  return (
    <div
      data-testid={`shot-card-${shot.id}`}
      className={`w-64 shrink-0 self-stretch overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 ${
        onOpen ? 'cursor-pointer transition-colors hover:bg-accent/40' : ''
      }`}
      onClick={() => onOpen?.()}
    >
      <div
        data-testid="shot-image"
        className="relative flex h-full min-h-36 items-center justify-center bg-muted"
      >
        <span className="absolute left-2 top-2 rounded-md bg-background/85 px-1.5 py-0.5 text-xs font-semibold tracking-wide">
          {label}
        </span>
        {imageUrl ? (
          <img src={imageUrl} alt={label} className="h-full w-full object-cover" />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
            <ImageOff className="size-5" />
            尚无分镜图
          </span>
        )}
      </div>
    </div>
  )
}
