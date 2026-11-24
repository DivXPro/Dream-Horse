import type { Shot } from '@dreamloom/script-core'
import { ImageArea } from './ImageArea.js'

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
      className={`relative min-h-36 w-64 shrink-0 self-stretch overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 ${
        onOpen ? 'cursor-pointer transition-colors hover:bg-accent/40' : ''
      }`}
      onClick={() => onOpen?.()}
    >
      {/* The thumbnail fills the card without sizing the horizontal row. */}
      <ImageArea
        imageUrl={imageUrl}
        alt={label}
        className="absolute inset-0"
        badge={
          <span className="absolute left-2 top-2 rounded-md bg-background/85 px-1.5 py-0.5 text-xs font-semibold tracking-wide">
            {label}
          </span>
        }
      />
    </div>
  )
}
