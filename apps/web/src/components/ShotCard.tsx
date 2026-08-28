import { useEffect, useRef, useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import { ChevronLeft, ChevronRight, ImageOff, ImagePlus, Settings2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ShotSettingsPopover } from './ShotSettingsPopover.js'

export type ShotCardProps = {
  shot: Shot
  /** Derived display number, e.g. "01-01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  /** Controlled inline description editing (the parent auto-enters it after
   * creating a shot). */
  editing: boolean
  onEditingChange(editing: boolean): void
  /** Commit the full updated shot (description or camera settings). */
  onUpdate(next: Shot): void
  onUploadImage(file: File): void
  onDelete(): void
  onOpen?(): void
  onMoveLeft(): void
  onMoveRight(): void
  disableMoveLeft?: boolean
  disableMoveRight?: boolean
}

/**
 * A single storyboard shot on the board, Laper-style: the number badge
 * overlays the image area, camera params render as pills, and the description
 * edits inline — there is no edit dialog. The image area itself is the
 * upload/open surface: the placeholder picks a file, a present image clicks
 * through to the canvas. Camera settings live in a popover (see
 * ShotSettingsPopover). Presentational: every action is a callback.
 */
export function ShotCard({
  shot,
  number,
  imageUrl,
  editing,
  onEditingChange,
  onUpdate,
  onUploadImage,
  onDelete,
  onOpen,
  onMoveLeft,
  onMoveRight,
  disableMoveLeft = false,
  disableMoveRight = false,
}: ShotCardProps) {
  const label = `SHOT ${number}`
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')

  // Seed the draft whenever editing (re)opens.
  useEffect(() => {
    if (editing) setDraft(shot.description)
    // Only on the editing transition, not on every description change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  const commitEdit = () => {
    onEditingChange(false)
    const text = draft.trim()
    if (text !== shot.description) onUpdate({ ...shot, description: text })
  }

  const tags = [shot.framing, shot.angle, shot.movement, shot.lens].filter(
    (value): value is string => typeof value === 'string' && value !== '',
  )

  return (
    <div
      data-testid={`shot-card-${shot.id}`}
      className="flex w-64 shrink-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
    >
      <input
        ref={fileInputRef}
        data-testid="shot-image-input"
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) onUploadImage(file)
          event.target.value = ''
        }}
      />

      {/* image area: badge overlay; placeholder uploads, image opens */}
      <div
        data-testid="shot-image"
        className={`relative flex h-36 items-center justify-center bg-muted ${
          imageUrl && onOpen ? 'cursor-pointer' : ''
        }`}
        onClick={() => {
          if (imageUrl) onOpen?.()
          else fileInputRef.current?.click()
        }}
      >
        <span className="absolute left-2 top-2 rounded-md bg-background/85 px-1.5 py-0.5 text-xs font-semibold tracking-wide">
          {label}
        </span>
        {imageUrl ? (
          <>
            <img src={imageUrl} alt={label} className="h-full w-full object-cover" />
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="更换图片"
              className="absolute bottom-1.5 left-1.5 bg-background/80"
              onClick={(event) => {
                event.stopPropagation()
                fileInputRef.current?.click()
              }}
            >
              <ImagePlus />
            </Button>
          </>
        ) : (
          <span
            data-testid="shot-image-upload"
            className="flex cursor-pointer flex-col items-center gap-1 text-xs text-muted-foreground"
          >
            <ImageOff className="size-5" />
            尚无分镜图，点击上传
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

        {/* description: click to edit inline */}
        {editing ? (
          <Textarea
            autoFocus
            value={draft}
            rows={3}
            className="text-sm"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitEdit}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onEditingChange(false)
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) commitEdit()
            }}
          />
        ) : (
          <p
            data-testid="shot-description"
            className="line-clamp-3 min-h-6 cursor-text text-sm text-foreground"
            onClick={() => onEditingChange(true)}
          >
            {shot.description || <span className="text-muted-foreground">添加镜头描述…</span>}
          </p>
        )}

        <div className="mt-1 flex items-center gap-1">
          <Button variant="ghost" size="icon-xs" aria-label="左移镜头" disabled={disableMoveLeft} onClick={onMoveLeft}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="右移镜头" disabled={disableMoveRight} onClick={onMoveRight}>
            <ChevronRight />
          </Button>
          <div className="ml-auto">
            <ShotSettingsPopover shot={shot} onSave={onUpdate} onDelete={onDelete}>
              <Button variant="ghost" size="icon-xs" aria-label="镜头设置">
                <Settings2 />
              </Button>
            </ShotSettingsPopover>
          </div>
        </div>
      </div>
    </div>
  )
}
