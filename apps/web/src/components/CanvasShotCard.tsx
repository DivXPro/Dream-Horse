import { useCallback, useRef, useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import { CircleNotch, FilmSlate as Clapperboard, ImageBroken as ImageOff, ImageSquare as ImagePlus, UploadSimple as ImageUp, DotsThree as MoreHorizontal, PaintBrush, SlidersHorizontal as Settings2, Sparkle as Sparkles, Trash as Trash2 } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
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
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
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
  inpaint?(): void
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
  /** The canvas manages dragging from the card surface. */
  onDragStart(event: React.PointerEvent): void
  /** Image-generation wiring; omit to keep the 生成 button disabled. */
  imageGen?: ShotImageGen
  /** Video-generation wiring; omit to hide the 生成视频 entry entirely. */
  videoGen?: ShotVideoGen
}

const toolbarButtonClass = 'size-7 rounded-full [&_svg]:size-[18px]'

/** A storyboard shot card with an editable description and image actions. */
export function CanvasShotCard({
  shot,
  number,
  imageUrl,
  highlighted = false,
  onUpdate,
  onDelete,
  onUpload,
  onDragStart,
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
  const retryImage = imageState?.failedJob?.request?.mode === 'edit'
    ? imageGen?.inpaint
    : () => void imageGen?.generate().catch(() => {})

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
      data-highlighted={highlighted}
      className="group/shot relative w-80 cursor-grab select-none hover:z-10 focus-within:z-10 active:cursor-grabbing has-[[aria-expanded=true]]:z-10 [&_button:not(:disabled)]:cursor-pointer"
      onPointerDown={(event) => {
        const target = event.target
        if (event.defaultPrevented || event.button !== 0 || !(target instanceof Element) ||
          !event.currentTarget.contains(target) || target.closest('.nodrag, button, a, [contenteditable]')) return
        onDragStart(event)
      }}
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

      <div
        role="toolbar"
        aria-label={t('production.nodes.nodeToolbar')}
        data-testid="shot-actions"
        className="nodrag pointer-events-none absolute bottom-full left-1/2 z-10 -translate-x-1/2 cursor-default pb-1 opacity-0 transition-opacity duration-150 ease-out group-hover/shot:pointer-events-auto group-hover/shot:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100"
      >
        <div className="flex h-9 w-max items-center gap-0.5 rounded-full border border-border/60 bg-background/70 p-1 text-popover-foreground shadow-[0_8px_24px_-12px_rgba(0,0,0,0.75)] backdrop-blur-2xl">
          {imageUrl && (
            <IconTooltipButton
              label={t('storyboard.card.uploadImage')}
              className={toolbarButtonClass}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImageUp />
            </IconTooltipButton>
          )}
          <IconTooltipButton
            label={t(imageState?.activeJob ? 'storyboard.card.generating' : 'storyboard.card.generate')}
            tooltip={t(imageGen ? 'storyboard.card.genWithRefs' : 'storyboard.card.genComing')}
            className={toolbarButtonClass}
            disabled={!imageGen || imageState?.activeJob != null}
            data-testid="shot-image-gen"
            onClick={() => void imageGen?.generate().catch(() => {})}
          >
            {imageState?.activeJob ? <CircleNotch className="animate-spin" /> : <Sparkles />}
          </IconTooltipButton>
          <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border/80" />
          <ShotSettingsPopover shot={shot} onSave={onUpdate}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className={toolbarButtonClass}
              aria-label={t('storyboard.card.settings')}
              title={t('storyboard.card.settings')}
            >
              <Settings2 />
            </Button>
          </ShotSettingsPopover>
          {(shot.assetId || videoGen) && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" className={toolbarButtonClass} aria-label={t('storyboard.card.more')} title={t('storyboard.card.more')} />}>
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
          <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border/80" />
          <IconTooltipButton
            label={t('storyboard.card.deleteCard')}
            className={cn(toolbarButtonClass, 'hover:text-destructive')}
            onClick={() => setConfirmOpen(true)}
          >
            <Trash2 />
          </IconTooltipButton>
        </div>
      </div>

      <div
        data-testid="canvas-card-handle"
        className="mb-2 flex h-7 items-center gap-2 px-2 text-xs text-foreground"
      >
        <Clapperboard aria-hidden="true" className="size-3.5 text-muted-foreground" />
        <span className="tabular-nums">SHOT {number}</span>
      </div>

      <div
        data-shot-surface={shot.id}
        className={cn('dl-flow-card flex flex-col gap-2 overflow-hidden p-2', highlighted && 'outline-2 outline-outline-active')}
      >
        {/* Image actions appear on hover. Empty cards offer upload. */}
        <ImageArea
          imageUrl={imageUrl}
          alt={`SHOT ${number}`}
          className={cn('h-44 overflow-hidden rounded-2xl', !imageUrl && 'border border-dashed border-border')}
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
            ) : imageUrl ? (
              imageGen?.inpaint && (
                <IconTooltipButton
                  label={t('production.nodes.inpaint')}
                  className="absolute top-2 right-9 bg-black/50! text-white pointer-events-none opacity-0 transition-opacity hover:bg-black/50! hover:text-white/60! group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100"
                  onClick={imageGen.inpaint}
                >
                  <PaintBrush />
                </IconTooltipButton>
              )
            ) : (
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

        {/* Failed image jobs retry through the same image action. */}
        {imageState?.failedJob && !imageState.activeJob && (
          <GenErrorAlert
            testId="shot-image-error"
            title={t('storyboard.card.imageFailed')}
            message={imageState.failedJob.error?.message ?? t('storyboard.card.imageFailed')}
            {...(retryImage ? { onRetry: retryImage } : {})}
          />
        )}

        {/* failed video job: message + retry (reopens the dialog) */}
        {videoState?.failedJob && !videoState.activeJob && (
          <GenErrorAlert
            testId="shot-video-error"
            title={t('storyboard.card.videoFailed')}
            message={videoState.failedJob.error?.message ?? t('storyboard.card.videoFailed')}
            onRetry={() => setVideoOpen(true)}
          />
        )}

        <div
          data-testid="shot-body-container"
          className="min-w-0 rounded-xl border border-input bg-background/40 px-2.5 py-2 focus-within:border-ring"
        >
          {tags.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {tags.map((tag) => (
                <Badge key={tag.key} variant="secondary">
                  {shotSettingLabel(tag.key, tag.value, t)}
                </Badge>
              ))}
            </div>
          )}
          <div
            data-shot-description-scroll=""
            className="nodrag h-24 cursor-text touch-pan-y overflow-y-auto overscroll-contain select-text [scrollbar-width:thin] [&>div]:h-full [&_.shot-description-editor]:min-h-full [&_.shot-description-editor]:[overflow-wrap:anywhere]"
          >
            <ShotDescriptionEditor
              description={shot.description}
              mentions={shot.mentions ?? []}
              dictionary={entityStore}
              onCommit={commitDescription}
            />
          </div>
        </div>

        {videoState?.videoAssetId && (
          <div className="nodrag min-w-0 cursor-auto select-text">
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
      </div>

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
