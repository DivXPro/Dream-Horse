import type { Shot } from '@dreamloom/script-core'
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

export type ShotCardProps = {
  shot: Shot
  /** Derived display number, e.g. "01-01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  /** Card click — opens the canvas focused on this shot. */
  onOpen?(): void
  onMoveLeft(): void
  onMoveRight(): void
  disableMoveLeft?: boolean
  disableMoveRight?: boolean
}

/**
 * A single storyboard shot on the board, Laper-style: the number badge
 * overlays the image area, camera params render as pills, and the description
 * is display-only. The board is the read-only overview — there is no editing
 * here; clicking the card opens the canvas focused on this shot, which is
 * where all editing happens. Ordering (‹ ›) stays on the board and does not
 * trigger the open.
 */
export function ShotCard({
  shot,
  number,
  imageUrl,
  onOpen,
  onMoveLeft,
  onMoveRight,
  disableMoveLeft = false,
  disableMoveRight = false,
}: ShotCardProps) {
  const label = `SHOT ${number}`

  const tags = [shot.framing, shot.angle, shot.movement, shot.lens].filter(
    (value): value is string => typeof value === 'string' && value !== '',
  )

  return (
    <div
      data-testid={`shot-card-${shot.id}`}
      className={`flex w-64 shrink-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 ${
        onOpen ? 'cursor-pointer transition-colors hover:bg-accent/40' : ''
      }`}
      onClick={() => onOpen?.()}
    >
      {/* image area: badge overlay */}
      <div
        data-testid="shot-image"
        className="relative flex h-36 items-center justify-center bg-muted"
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

      <div className="flex flex-col gap-2 p-3">
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {tags.map((tag, index) => (
              <Badge key={index} variant="secondary">
                {tag}
              </Badge>
            ))}
          </div>
        )}

        <p
          data-testid="shot-description"
          className="line-clamp-3 min-h-6 text-sm text-foreground"
        >
          {shot.description || <span className="text-muted-foreground">添加镜头描述…</span>}
        </p>

        <div className="mt-1 flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="左移镜头"
            disabled={disableMoveLeft}
            onClick={(event) => {
              event.stopPropagation()
              onMoveLeft()
            }}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="右移镜头"
            disabled={disableMoveRight}
            onClick={(event) => {
              event.stopPropagation()
              onMoveRight()
            }}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
    </div>
  )
}
