import { useCallback, useRef, useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import { ImagePlus, MoreHorizontal, Settings2, Sparkles } from 'lucide-react'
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
import { ImageArea } from './ImageArea.js'
import { ImageGenDialog } from './ImageGenDialog.js'
import { ShotDescriptionEditor } from './ShotDescriptionEditor.js'
import { ShotSettingsPopover } from './ShotSettingsPopover.js'
import { VideoGenDialog, type VideoGenDialogInput } from './VideoGenDialog.js'
import { useAppRuntime } from '../runtime.js'
import type { RefImageState } from '../imagegen/useImageGenJobs.js'
import type { VideoGenProviderDto } from '../videogen/api.js'
import type { VideoBrief } from '../videogen/brief.js'
import type { ShotVideoState } from '../videogen/useVideoGenJobs.js'

/** Everything the card needs to offer 生成视频 (provided by the canvas view). */
export type ShotVideoGen = {
  providers: VideoGenProviderDto[]
  defaultProvider: string | null
  state: ShotVideoState
  /** Structured materials (characters/location/camera) shown in the dialog. */
  brief: VideoBrief
  generate(input: VideoGenDialogInput): Promise<void>
}

/** Everything the card needs to offer AI 生成镜头图 (provided by the canvas view). */
export type ShotImageGen = {
  state: RefImageState
  /** Prompt prefill (description with mention names re-inserted); editable in the dialog. */
  defaultPrompt: string
  generate(prompt: string): Promise<void>
}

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
  /** Image-generation wiring; omit to keep the 生成 button disabled. */
  imageGen?: ShotImageGen
  /** Video-generation wiring; omit to hide the 生成视频 entry entirely. */
  videoGen?: ShotVideoGen
}

/**
 * A shot card on the storyboard canvas — the editing counterpart of the
 * board's read-only ShotCard. The drag strip carries the SHOT number; the
 * body is one bordered container holding the camera tags above a
 * ShotDescriptionEditor (Tiptap, blur commits text + character mentions).
 * Camera settings live in a popover anchored to the strip's top-right icon;
 * the footer's 更多 menu holds 上传图片 / 移除图片 / 生成视频 / 删除卡片 next
 * to the (disabled) AI 生成 button. With the videoGen prop, a running video
 * job veils the image area, a failure shows a retry strip, and the latest
 * succeeded video plays inline under the footer. The entityStore and
 * assetStore come from AppRuntimeContext; every other action is a callback.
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
  imageGen,
  videoGen,
}: CanvasShotCardProps) {
  const { entityStore, assetStore } = useAppRuntime()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [videoOpen, setVideoOpen] = useState(false)
  const [imageOpen, setImageOpen] = useState(false)

  const videoState = videoGen?.state
  const imageState = imageGen?.state

  const tags = [shot.framing, shot.angle, shot.movement, shot.lens].filter(
    (value): value is string => typeof value === 'string' && value !== '',
  )

  // Stable identity: the editor's blur handler must not capture a stale
  // closure over shot/onUpdate.
  const commitDescription = useCallback(
    (text: string, mentions: NonNullable<Shot['mentions']>) => {
      onUpdate({ ...shot, description: text, mentions })
    },
    [onUpdate, shot],
  )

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

      {/* drag strip: SHOT number + settings icon */}
      <div
        data-testid="canvas-card-handle"
        className="flex cursor-grab items-center justify-between px-3 pt-1.5 active:cursor-grabbing"
        onPointerDown={onDragHandleDown}
      >
        <Badge>SHOT {number}</Badge>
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

      {/* image area: upload icon only while empty — with an image, replace
          via the ⋯ menu and preview via the hover-only button; a running
          video job covers the area with a progress veil */}
      <ImageArea
        imageUrl={imageUrl}
        alt={`SHOT ${number}`}
        className="m-3 mb-0 h-44 overflow-hidden rounded-lg border border-dashed border-border"
        actions={
          videoState?.activeJob ? (
            <div
              data-testid="shot-video-progress"
              className="absolute inset-0 grid place-items-center bg-background/70 text-xs text-muted-foreground"
            >
              视频生成中…
            </div>
          ) : imageState?.activeJob ? (
            <div
              data-testid="shot-image-progress"
              className="absolute inset-0 grid place-items-center bg-background/70 text-xs text-muted-foreground"
            >
              画面生成中…
            </div>
          ) : imageUrl ? undefined : (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="上传图片"
              className="absolute bottom-1.5 left-1.5 bg-background/80"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus />
            </Button>
          )
        }
      />

      {/* failed image job: message + retry (reopens the dialog) */}
      {imageState?.failedJob && !imageState.activeJob && (
        <div
          data-testid="shot-image-error"
          className="mx-3 mt-2 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
        >
          <span className="line-clamp-2 flex-1">
            {imageState.failedJob.error?.message ?? '画面生成失败'}
          </span>
          <Button variant="ghost" size="xs" onClick={() => setImageOpen(true)}>
            重试
          </Button>
        </div>
      )}

      {/* failed video job: message + retry (reopens the dialog) */}
      {videoState?.failedJob && !videoState.activeJob && (
        <div
          data-testid="shot-video-error"
          className="mx-3 mt-2 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
        >
          <span className="line-clamp-2 flex-1">
            {videoState.failedJob.error?.message ?? '视频生成失败'}
          </span>
          <Button variant="ghost" size="xs" onClick={() => setVideoOpen(true)}>
            重试
          </Button>
        </div>
      )}

      {/* body: tags + description editor in one bordered container */}
      <div className="px-3 pt-2">
        <div
          data-testid="shot-body-container"
          className="rounded-lg border border-input bg-transparent px-2.5 py-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50"
        >
          {tags.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {tags.map((tag, index) => (
                <Badge key={index} variant="secondary">
                  {tag}
                </Badge>
              ))}
            </div>
          )}
          <ShotDescriptionEditor
            description={shot.description}
            mentions={shot.mentions ?? []}
            dictionary={entityStore}
            onCommit={commitDescription}
          />
        </div>
      </div>

      {/* footer: AI 生成 + 更多 menu */}
      <div className="mt-2 flex items-center gap-2 px-3 pb-3">
        <Button
          variant="outline"
          size="sm"
          className="flex-1"
          disabled={!imageGen || imageState?.activeJob != null}
          title={imageGen ? '以场地与出场人物图片为参考生成镜头画面' : 'AI 生成即将上线'}
          data-testid="shot-image-gen"
          onClick={() => setImageOpen(true)}
        >
          <Sparkles data-icon="inline-start" />
          {imageState?.activeJob != null ? '生成中…' : '生成'}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="icon-sm" aria-label="更多" />}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
              上传图片
            </DropdownMenuItem>
            {shot.assetId && (
              <DropdownMenuItem onClick={removeImage}>移除图片</DropdownMenuItem>
            )}
            {videoGen && (
              // Never gated: missing image degrades to text-to-video, missing
              // providers surface as the server's error inside the dialog.
              <DropdownMenuItem onClick={() => setVideoOpen(true)}>
                生成视频
              </DropdownMenuItem>
            )}
            <DropdownMenuItem variant="destructive" onClick={() => setConfirmOpen(true)}>
              删除卡片
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* latest succeeded video: inline playback strip under the footer,
          plus the composed final prompt (auditable, copyable) */}
      {videoState?.videoAssetId && (
        <div className="-mt-1 px-3 pb-3">
          <video
            data-testid="shot-video"
            controls
            preload="metadata"
            src={assetStore.url(videoState.videoAssetId)}
            className="w-full rounded-lg ring-1 ring-foreground/10"
          />
          {videoState.latestComposedPrompt && (
            <details
              data-testid="shot-composed-prompt"
              className="mt-1.5 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground"
            >
              <summary className="cursor-pointer select-none">最终提示词</summary>
              <p className="mt-1.5 whitespace-pre-wrap break-words leading-relaxed">
                {videoState.latestComposedPrompt}
              </p>
            </details>
          )}
        </div>
      )}

      {imageGen && (
        <ImageGenDialog
          open={imageOpen}
          onOpenChange={setImageOpen}
          title={`生成 SHOT ${number} 画面`}
          description="以堪景图与出场人物形象/定妆照为参考;完成后自动填到本镜头。"
          defaultPrompt={imageGen.defaultPrompt}
          submitLabel="生成画面"
          onSubmit={imageGen.generate}
        />
      )}

      {videoGen && (
        <VideoGenDialog
          open={videoOpen}
          onOpenChange={setVideoOpen}
          shot={shot}
          brief={videoGen.brief}
          providers={videoGen.providers}
          defaultProvider={videoGen.defaultProvider}
          onGenerate={videoGen.generate}
        />
      )}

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
