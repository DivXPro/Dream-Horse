import { useRef, useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import { ImageOff, ImagePlus, Settings2, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ShotSettingsPopover } from './ShotSettingsPopover.js'

export type CanvasShotCardProps = {
  shot: Shot
  /** Derived in-scene number, e.g. "01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  /** Jump-target highlight (located from the shot table). */
  highlighted?: boolean
  /** Commit the full updated shot (description or camera settings). */
  onUpdate(next: Shot): void
  onDelete(): void
  onUpload(file: File): void
  /** Pointer down on the top drag strip. The parent owns the drag. */
  onDragHandleDown(event: React.PointerEvent): void
}

/**
 * A shot card on the storyboard canvas — richer than the board's ShotCard:
 * drag strip, image upload affordance, inline-editable description, and a
 * footer with the (disabled) AI 生成 button plus the camera-settings popover
 * (which also holds 删除). No edit dialog anywhere. Presentational: every
 * action is a callback, the card never touches the stores.
 */
export function CanvasShotCard({
  shot,
  number,
  imageUrl,
  highlighted = false,
  onUpdate,
  onDelete,
  onUpload,
  onDragHandleDown,
}: CanvasShotCardProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  const tags = [shot.framing, shot.angle, shot.movement, shot.lens].filter(
    (value): value is string => typeof value === 'string' && value !== '',
  )

  const startEdit = () => {
    setDraft(shot.description)
    setEditing(true)
  }
  const commitEdit = () => {
    setEditing(false)
    const text = draft.trim()
    if (text !== shot.description) onUpdate({ ...shot, description: text })
  }

  return (
    <div
      data-testid={`canvas-card-${shot.id}`}
      className={`flex w-80 flex-col overflow-hidden rounded-xl bg-card ring-1 ${
        highlighted ? 'ring-2 ring-primary' : 'ring-foreground/10'
      }`}
    >
      <input
        ref={fileInputRef}
        data-testid="shot-image-input"
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) onUpload(file)
          event.target.value = ''
        }}
      />

      {/* drag strip: 分镜 / 镜头 labels */}
      <div
        data-testid="canvas-card-handle"
        className="flex cursor-grab items-center justify-between px-3 pt-2 active:cursor-grabbing"
        onPointerDown={onDragHandleDown}
      >
        <span className="text-xs text-muted-foreground">分镜</span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="size-1.5 rounded-full bg-green-500" />
          镜头
        </span>
      </div>

      {/* image area */}
      <div className="relative m-3 mb-0 flex h-44 items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-muted">
        {imageUrl ? (
          <img src={imageUrl} alt={`SHOT ${number}`} className="h-full w-full object-cover" />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
            <ImageOff className="size-5" />
            尚无分镜图
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="上传图片"
          className="absolute bottom-1.5 left-1.5 bg-background/80"
          onClick={() => fileInputRef.current?.click()}
        >
          <ImagePlus />
        </Button>
      </div>

      {/* tags */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2">
        <Badge>SHOT {number}</Badge>
        {tags.map((tag, index) => (
          <Badge key={index} variant="secondary">
            {tag}
          </Badge>
        ))}
      </div>

      {/* description: click to edit inline */}
      <div className="px-3 pt-2">
        {editing ? (
          <Textarea
            autoFocus
            value={draft}
            rows={4}
            className="text-sm"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitEdit}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setEditing(false)
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) commitEdit()
            }}
          />
        ) : (
          <p
            data-testid="shot-description"
            className="min-h-6 cursor-text text-sm text-foreground"
            onClick={startEdit}
          >
            {shot.description || <span className="text-muted-foreground">点击填写镜头描述</span>}
          </p>
        )}
      </div>

      {/* footer: AI placeholder + camera settings popover */}
      <div className="mt-2 flex items-center gap-2 px-3 pb-3">
        <Button variant="outline" size="sm" className="flex-1" disabled title="AI 生成即将上线">
          <Sparkles data-icon="inline-start" />
          生成
        </Button>
        <ShotSettingsPopover shot={shot} onSave={onUpdate} onDelete={onDelete}>
          <Button variant="outline" size="icon-sm" aria-label="镜头设置">
            <Settings2 />
          </Button>
        </ShotSettingsPopover>
      </div>
    </div>
  )
}
