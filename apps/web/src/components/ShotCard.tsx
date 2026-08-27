import type { Shot } from '@dreamloom/script-core'
import { ChevronLeft, ChevronRight, ImageOff, Pencil, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

export type ShotCardProps = {
  shot: Shot
  /** Derived display number, e.g. "01-01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  onOpen?(): void
  onEdit(): void
  onDelete(): void
  onMoveLeft(): void
  onMoveRight(): void
  disableMoveLeft?: boolean
  disableMoveRight?: boolean
}

/**
 * A single storyboard shot. Presentational: the parent resolves the image url
 * and wires the callbacks; the card never touches the stores. Camera tags are
 * only rendered when present, so a bare shot shows just number + description.
 */
export function ShotCard({
  shot,
  number,
  imageUrl,
  onOpen,
  onEdit,
  onDelete,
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
      className="flex w-64 shrink-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
    >
      {/* image area */}
      <div
        onClick={onOpen}
        data-testid={onOpen ? 'shot-card-open' : undefined}
        className={`flex h-36 items-center justify-center bg-muted ${onOpen ? 'cursor-pointer' : ''}`}
      >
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
        <span className="text-xs font-semibold tracking-wide text-muted-foreground">{label}</span>
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {tags.map((tag, index) => (
              <Badge key={index} variant="secondary">
                {tag}
              </Badge>
            ))}
          </div>
        )}
        {shot.description !== '' && (
          <p className="line-clamp-3 text-sm text-foreground">{shot.description}</p>
        )}
        <div className="mt-1 flex items-center gap-1">
          <Button variant="ghost" size="icon-xs" aria-label="左移镜头" disabled={disableMoveLeft} onClick={onMoveLeft}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="右移镜头" disabled={disableMoveRight} onClick={onMoveRight}>
            <ChevronRight />
          </Button>
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="icon-xs" aria-label="编辑镜头" onClick={onEdit}>
              <Pencil />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="删除镜头" onClick={onDelete}>
              <Trash2 />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
