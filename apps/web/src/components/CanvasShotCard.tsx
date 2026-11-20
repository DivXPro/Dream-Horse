import { useCallback, useRef, useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import { FilmSlate as Clapperboard, ImageBroken as ImageOff, ImageSquare as ImagePlus, UploadSimple as ImageUp, DotsThree as MoreHorizontal, SlidersHorizontal as Settings2, Sparkle as Sparkles, Trash as Trash2 } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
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
import { shotSettingLabel } from './shot-settings-labels.js'
import { GenErrorAlert } from './GenErrorAlert.js'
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
  /** Structured materials (characters/set/camera) shown in the dialog. */
  brief: VideoBrief
  generate(input: VideoGenDialogInput): Promise<void>
}

/** Everything the card needs to offer AI 生成镜头图 (provided by the canvas view). */
export type ShotImageGen = {
  state: RefImageState
  /** Direct generation with the assembled prompt (no dialog), like entity cards. */
  generate(): Promise<void>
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
 * Camera settings and the delete action live as icons on the drag strip.
 * The footer pairs 上传图片 with AI 生成; 更多 keeps 移除图片 / 生成视频
 * when those actions apply. With the videoGen prop, a running video job
 * veils the image area, a failure shows a retry strip, and the latest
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
  const { t } = useTranslation()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [videoOpen, setVideoOpen] = useState(false)

  const videoState = videoGen?.state
  const imageState = imageGen?.state

  const tags = (
    [
      { key: 'framing', value: shot.framing },
      { key: 'angle', value: shot.angle },
      { key: 'movement', value: shot.movement },
      { key: 'lens', value: shot.lens },
    ] as const
  ).filter(
    (tag): tag is { key: (typeof tag)['key']; value: string } =>
      typeof tag.value === 'string' && tag.value !== '',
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

      {/* drag strip: SHOT number + settings/delete icons */}
      <div
        data-testid="canvas-card-handle"
        className="flex cursor-grab items-center justify-between px-3 pt-1.5 active:cursor-grabbing"
        onPointerDown={onDragHandleDown}
      >
        <Badge>SHOT {number}</Badge>
        <div className="flex items-center gap-0.5">
          <ShotSettingsPopover shot={shot} onSave={onUpdate}>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('storyboard.card.settings')}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <Settings2 />
            </Button>
          </ShotSettingsPopover>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('storyboard.card.deleteCard')}
            className="hover:text-destructive"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => setConfirmOpen(true)}
          >
            <Trash2 />
          </Button>
        </div>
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
              {t('storyboard.card.videoProgress')}
            </div>
          ) : imageState?.activeJob ? (
            <div
              data-testid="shot-image-progress"
              className="absolute inset-0 grid place-items-center bg-background/70 text-xs text-muted-foreground"
            >
              {t('storyboard.card.imageProgress')}
            </div>
          ) : imageUrl ? undefined : (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('storyboard.card.uploadImage')}
              className="absolute bottom-1.5 left-1.5 bg-black/50! text-white hover:bg-black/50! hover:text-white/60!"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus />
            </Button>
          )
        }
      />

      {/* failed image job: message + retry (regenerates with the assembled prompt) */}
      {imageState?.failedJob && !imageState.activeJob && (
        <GenErrorAlert
          testId="shot-image-error"
          className="mx-3 mt-2"
          title={t('storyboard.card.imageFailed')}
          message={imageState.failedJob.error?.message ?? t('storyboard.card.imageFailed')}
          onRetry={() => void imageGen?.generate().catch(() => {})}
        />
      )}

      {/* failed video job: message + retry (reopens the dialog) */}
      {videoState?.failedJob && !videoState.activeJob && (
        <GenErrorAlert
          testId="shot-video-error"
          className="mx-3 mt-2"
          title={t('storyboard.card.videoFailed')}
          message={videoState.failedJob.error?.message ?? t('storyboard.card.videoFailed')}
          onRetry={() => setVideoOpen(true)}
        />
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
                  {shotSettingLabel(tag.key, tag.value, t)}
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

      {/* footer: upload + AI generate, with 更多 only for extra actions */}
      <div data-testid="shot-actions" className="mt-2 flex items-center gap-2 px-3 pb-3">
        <Button
          variant="outline"
          size="sm"
          className="flex-1"
          onClick={() => fileInputRef.current?.click()}
        >
          <ImageUp data-icon="inline-start" />
          {t('storyboard.card.uploadImage')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="flex-1"
          disabled={!imageGen || imageState?.activeJob != null}
          title={imageGen ? t('storyboard.card.genWithRefs') : t('storyboard.card.genComing')}
          data-testid="shot-image-gen"
          onClick={() => void imageGen?.generate().catch(() => {})}
        >
          <Sparkles data-icon="inline-start" />
          {imageState?.activeJob != null ? t('storyboard.card.generating') : t('storyboard.card.generate')}
        </Button>
        {(shot.assetId || videoGen) && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="icon-sm" aria-label={t('storyboard.card.more')} />}>
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {shot.assetId && (
                <DropdownMenuItem onClick={removeImage}>
                  <ImageOff />
                  {t('storyboard.card.removeImage')}
                </DropdownMenuItem>
              )}
              {videoGen && (
                // Never gated: missing image degrades to text-to-video, missing
                // providers surface as the server's error inside the dialog.
                <DropdownMenuItem onClick={() => setVideoOpen(true)}>
                  <Clapperboard />
                  {t('media.videoGen.title')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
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
              <summary className="cursor-pointer select-none">{t('storyboard.card.finalPrompt')}</summary>
              <p className="mt-1.5 whitespace-pre-wrap break-words leading-relaxed">
                {videoState.latestComposedPrompt}
              </p>
            </details>
          )}
        </div>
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
            <AlertDialogTitle>{t('storyboard.card.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('storyboard.card.deleteDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onDelete}>
              {t('storyboard.card.confirmDelete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
