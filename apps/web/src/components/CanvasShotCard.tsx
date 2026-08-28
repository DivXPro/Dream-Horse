import { useEffect, useRef, useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import { ImageOff, ImagePlus, MoreHorizontal, Settings2, Sparkles } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/textarea'
import { ShotSettingsPopover } from './ShotSettingsPopover.js'

export type CanvasShotCardProps = {
  shot: Shot
  /** Derived in-scene number, e.g. "01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  /** Jump-target highlight (located from the board or the shot table). */
  highlighted?: boolean
  /** Commit the full updated shot (description, camera settings, 移除图片). */
  onUpdate(next: Shot): void
  onDelete(): void
  onUpload(file: File): void
  /** Pointer down on the top drag strip. The parent owns the drag. */
  onDragHandleDown(event: React.PointerEvent): void
}

/**
 * A shot card on the storyboard canvas — the editing counterpart of the
 * board's read-only ShotCard. The description is an always-visible textarea
 * (five-row minimum, blur/⌘Enter commits, Escape reverts); camera settings
 * live in a popover anchored to the strip's top-right icon; the footer's 更多
 * menu holds 上传图片 / 移除图片 / 删除卡片 next to the (disabled) AI 生成
 * button. Presentational: every action is a callback.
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
  const [draft, setDraft] = useState(shot.description)
  const [confirmOpen, setConfirmOpen] = useState(false)

  // Follow external description changes (e.g. a CRDT sync) when they happen;
  // local typing never changes shot.description until the blur commit.
  useEffect(() => {
    setDraft(shot.description)
  }, [shot.description])

  const tags = [shot.framing, shot.angle, shot.movement, shot.lens].filter(
    (value): value is string => typeof value === 'string' && value !== '',
  )

  const commitEdit = () => {
    const text = draft.trim()
    if (text !== shot.description) onUpdate({ ...shot, description: text })
  }

  const removeImage = () => {
    const next = { ...shot }
    delete next.assetId
    onUpdate(next)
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

      {/* drag strip: 分镜 label + settings icon */}
      <div
        data-testid="canvas-card-handle"
        className="flex cursor-grab items-center justify-between px-3 pt-1.5 active:cursor-grabbing"
        onPointerDown={onDragHandleDown}
      >
        <span className="text-xs text-muted-foreground">分镜</span>
        <ShotSettingsPopover shot={shot} onSave={onUpdate}>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="镜头设置"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <Settings2 />
          </Button>
        </ShotSettingsPopover>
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

      {/* description: always a textarea, no edit mode */}
      <div className="px-3 pt-2">
        <Textarea
          data-testid="shot-description"
          value={draft}
          rows={5}
          placeholder="填写镜头描述…"
          className="text-sm"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitEdit}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setDraft(shot.description)
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) commitEdit()
          }}
        />
      </div>

      {/* footer: AI placeholder + 更多 menu */}
      <div className="mt-2 flex items-center gap-2 px-3 pb-3">
        <Button variant="outline" size="sm" className="flex-1" disabled title="AI 生成即将上线">
          <Sparkles data-icon="inline-start" />
          生成
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="icon-sm" aria-label="更多" />}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
              上传图片
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!shot.assetId} onClick={removeImage}>
              移除图片
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => setConfirmOpen(true)}>
              删除卡片
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除镜头</AlertDialogTitle>
            <AlertDialogDescription>确定删除该镜头吗？此操作不可撤销。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onDelete}>
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
