import { useCallback, useRef, useState } from 'react'
import type { InteractiveAspectRatio, Shot } from '@dreamloom/script-core'
import { ArrowDown, ArrowUp, CircleNotch, Cube, DotsThree as MoreHorizontal, FilmSlate as Clapperboard, ImageBroken as ImageOff, PaintBrush, PencilSimple, SlidersHorizontal as Settings2, Sparkle as Sparkles, Trash as Trash2, UploadSimple, VideoCamera } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { openAgentPanel } from '../agent/prompt-request.js'
import { ImageArea } from './ImageArea.js'
import { ImageViewTabs } from './ImageViewTabs.js'
import { ImageGenerationOverlay } from './ImageGenerationOverlay.js'
import { ImageGenFailure } from './ImageGenFailure.js'
import { shotSettingLabel } from './shot-settings-labels.js'
import { GenErrorAlert } from './GenErrorAlert.js'
import { ShotDescriptionEditor } from './ShotDescriptionEditor.js'
import { ShotStageReference } from './ShotStageReference.js'
import { ShotSettingsPopover } from './ShotSettingsPopover.js'
import { VideoGenDialog, type VideoGenDialogInput } from './VideoGenDialog.js'
import { useAppRuntime } from '../runtime.js'
import { CanvasContextMenu, type CanvasMenuEntry } from '../production/CanvasContextMenu.js'
import type { ImageGenJobDto } from '../imagegen/api.js'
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
  generate(): Promise<ImageGenJobDto | void>
  openAdvanced?(): void
  inpaint?(): void
  modelPicker?: React.ReactNode
  canGenerate?: boolean
}

export type CanvasShotCardProps = {
  shot: Shot
  /** Derived in-scene number, e.g. "01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  aspectRatio?: InteractiveAspectRatio | undefined
  /** Jump-target highlight (located from the board or the shot table). */
  highlighted?: boolean
  /** Show the shot description, camera tags, and more menu. */
  showText?: boolean
  /** Commit the full updated shot (description, camera settings, 移除图片). */
  onUpdate(next: Shot): void
  onDelete(): void
  onUpload(file: File): void
  onStageReferenceChange?(assetId: string | undefined): void
  /** The canvas manages dragging from the card surface. */
  onDragStart(event: React.PointerEvent): void
  /** Image-generation wiring; omit to keep the 生成 button disabled. */
  imageGen?: ShotImageGen
  /** Video-generation wiring; omit to hide the 生成视频 entry entirely. */
  videoGen?: ShotVideoGen
  /** Adjacent reordering; omitted outside the canvas. */
  orderActions?: {
    canMoveEarlier: boolean
    canMoveLater: boolean
    onMoveEarlier(): void
    onMoveLater(): void
  }
}

type ShotImageView = 'rendered' | 'stage'

/** A storyboard shot card with an editable description and image actions. */
export function CanvasShotCard({
  shot,
  number,
  imageUrl,
  aspectRatio,
  highlighted = false,
  showText = true,
  onUpdate,
  onDelete,
  onUpload,
  onStageReferenceChange,
  onDragStart,
  imageGen,
  videoGen,
  orderActions,
}: CanvasShotCardProps) {
  const { dramaId, entityStore, assetStore } = useAppRuntime()
  const { t } = useTranslation()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const settingsButtonRef = useRef<HTMLButtonElement>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const [videoOpen, setVideoOpen] = useState(false)
  const [stageReferenceOpen, setStageReferenceOpen] = useState(false)
  const [imageView, setImageView] = useState<ShotImageView>()
  const [imageSubmissionError, setImageSubmissionError] = useState<string | null>(null)

  const stageImageUrl = shot.stageReferenceAssetId ? assetStore.url(shot.stageReferenceAssetId) : null
  const showStageImage = !!stageImageUrl && (imageView ?? (imageUrl ? 'rendered' : 'stage')) === 'stage'
  const displayedImageUrl = showStageImage ? stageImageUrl : imageUrl
  const videoState = videoGen?.state
  const videoJob = videoState?.activeJob
  const imageState = imageGen?.state
  const imageJob = imageState?.activeJob
  const imageFailedTitle = t('storyboard.card.imageFailed')
  const generateImage = () => {
    void imageGen?.generate().then((job) => {
      if (job?.status === 'failed') setImageSubmissionError(job.error?.message ?? imageFailedTitle)
    }).catch((error: unknown) => setImageSubmissionError(errorText(error, t)))
  }
  const generateDisabled = !imageGen || imageGen.canGenerate === false || imageJob != null
  const inpaint = !videoState?.activeJob && !imageJob && imageUrl ? imageGen?.inpaint : undefined
  const retryImage = imageSubmissionError === null && imageState?.failedJob?.request?.mode === 'edit'
    ? inpaint
    : generateDisabled ? undefined : generateImage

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
    setImageView(undefined)
    onUpdate(next)
  }

  const requestRewrite = () => {
    openAgentPanel({
      type: 'data-resource-ref',
      data: {
        role: 'context',
        groupId: shot.id,
        ref: {
          v: 1,
          kind: 'shot',
          id: shot.id,
          dramaId,
          episodeId: shot.episodeId,
          sceneId: shot.sceneId,
          snapshot: { label: t('agent.resources.shotLabel', { order: shot.order + 1 }) },
        },
      },
    })
  }

  const moreEntries: Extract<CanvasMenuEntry, { type: 'item' }>[] = [
    {
      type: 'item',
      key: 'rewrite',
      label: t('storyboard.card.rewriteWithAi'),
      icon: <PencilSimple />,
      onSelect: requestRewrite,
    },
    ...(imageGen?.openAdvanced ? [{
      type: 'item' as const,
      key: 'advanced-image',
      label: t('entity.cardGrid.advancedImage'),
      icon: <Settings2 />,
      disabled: imageJob != null,
      onSelect: imageGen.openAdvanced,
    }] : []),
    {
      type: 'item',
      key: 'upload',
      label: t('storyboard.card.uploadImage'),
      icon: <UploadSimple />,
      onSelect: () => fileInputRef.current?.click(),
    },
    ...(onStageReferenceChange ? [{
      type: 'item' as const,
      key: 'stage-reference',
      label: t('storyboard.card.stageReference'),
      icon: <Cube />,
      onSelect: () => setStageReferenceOpen(true),
    }] : []),
    ...(videoGen ? [{
      type: 'item' as const,
      key: 'video',
      label: t('media.videoGen.title'),
      icon: <VideoCamera />,
      onSelect: () => setVideoOpen(true),
    }] : []),
    ...(shot.assetId ? [{
      type: 'item' as const,
      key: 'remove-image',
      label: t('storyboard.card.removeImage'),
      icon: <ImageOff />,
      destructive: true,
      onSelect: removeImage,
    }] : []),
    {
      type: 'item',
      key: 'delete',
      label: t('storyboard.card.deleteCard'),
      icon: <Trash2 />,
      destructive: true,
      onSelect: () => setConfirmOpen(true),
    },
  ]

  return (
    <div
      data-testid={`canvas-card-${shot.id}`}
      data-highlighted={highlighted}
      className="group/shot relative w-80 cursor-grab select-none hover:z-10 focus-within:z-10 active:cursor-grabbing has-[[aria-expanded=true]]:z-10 [&_button:not(:disabled)]:cursor-pointer"
      onContextMenu={(event) => {
        const target = event.target
        if (!(target instanceof Element) || !event.currentTarget.contains(target)) return
        event.stopPropagation()
        if (event.defaultPrevented || target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) return
        event.preventDefault()
        setContextMenu({ x: event.clientX, y: event.clientY })
      }}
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
          if (file) {
            setImageView('rendered')
            onUpload(file)
          }
          event.target.value = ''
        }}
      />

      <div
        data-testid="canvas-card-handle"
        className="mb-2 flex h-7 items-center gap-2 px-2 text-xs text-foreground"
      >
        <Clapperboard aria-hidden="true" className="size-3.5 text-muted-foreground" />
        <span className="font-semibold tabular-nums">SHOT {number}</span>
        <ShotSettingsPopover shot={shot} onSave={onUpdate}>
          <Button
            ref={settingsButtonRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            className="pointer-events-none ml-auto opacity-0 transition-opacity duration-150 ease-out group-hover/shot:pointer-events-auto group-hover/shot:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 aria-expanded:pointer-events-auto aria-expanded:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"
            aria-label={t('storyboard.card.settings')}
            title={t('storyboard.card.settings')}
          >
            <Settings2 />
          </Button>
        </ShotSettingsPopover>
        {imageGen && (
          <ImageGenFailure
            state={imageState}
            title={imageFailedTitle}
            submissionError={imageSubmissionError}
            onDismissSubmissionError={() => setImageSubmissionError(null)}
            onRetry={retryImage}
          />
        )}
      </div>

      <div
        data-shot-surface={shot.id}
        className={cn('dl-flow-card flex flex-col gap-2 overflow-hidden p-2', highlighted && 'outline-2 outline-outline-active')}
      >
        {/* Image actions appear on hover. Empty cards offer upload. */}
        <ImageArea
          imageUrl={displayedImageUrl}
          alt={showStageImage ? t('storyboard.card.stageReference') : `SHOT ${number}`}
          className={cn('h-44 rounded-2xl', aspectRatio && '[&>img]:object-contain',
            !displayedImageUrl && 'border border-dashed border-border')}
          badge={stageImageUrl && (
            <ImageViewTabs<ShotImageView>
              value={showStageImage ? 'stage' : 'rendered'}
              label={t('storyboard.table.headers.image')}
              options={[
                { value: 'rendered', label: t('storyboard.card.renderedImage') },
                { value: 'stage', label: t('storyboard.card.stageReference') },
              ]}
              onChange={setImageView}
            />
          )}
          actions={
            <>
              <ImageGenerationOverlay
                busy={videoJob != null || imageJob != null}
                status={videoJob
                  ? t('storyboard.card.videoProgress')
                  : imageJob ? t(`generationQueue.status.${imageJob.status}`) : undefined}
                statusTestId={videoJob ? 'shot-video-progress' : 'shot-image-progress'}
              />
              {!showStageImage && !videoJob && !imageJob && (imageUrl ? (
                inpaint && (
                  <IconTooltipButton
                    label={t('production.nodes.inpaint')}
                    className="absolute top-2 right-9 bg-black/50! text-white pointer-events-none opacity-0 transition-opacity hover:bg-black/50! hover:text-white/60! group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100"
                    onClick={inpaint}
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
                  <UploadSimple />
                </Button>
              ))}
            </>
          }
        />

        {/* failed video job: message + retry (reopens the dialog) */}
        {videoState?.failedJob && !videoState.activeJob && (
          <GenErrorAlert
            testId="shot-video-error"
            title={t('storyboard.card.videoFailed')}
            message={videoState.failedJob.error?.message ?? t('storyboard.card.videoFailed')}
            onRetry={() => setVideoOpen(true)}
          />
        )}

        {showText && (
          <div
            data-testid="shot-body-container"
            className="min-w-0 overflow-hidden rounded-xl border border-input bg-background/40"
          >
            {tags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 px-2.5 pt-2">
                {tags.map((tag) => (
                  <Badge key={tag.key} variant="secondary">
                    {shotSettingLabel(tag.key, tag.value, t)}
                  </Badge>
                ))}
              </div>
            )}
            <div
              data-shot-description-scroll=""
              className="nodrag h-28 cursor-text touch-pan-y overflow-y-auto overscroll-contain select-text [&>div]:h-full"
            >
              <ShotDescriptionEditor
                description={shot.description}
                mentions={shot.mentions ?? []}
                dictionary={entityStore}
                onCommit={commitDescription}
              />
            </div>
          </div>
        )}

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

        <div
          role="group"
          aria-label={t('production.nodes.nodeToolbar')}
          data-testid="shot-actions"
          className="nodrag flex cursor-default items-center gap-2"
        >
          {imageGen?.modelPicker}
          <Tooltip delay={150}>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="accent"
                  size="sm"
                  className="flex-1"
                  data-testid="shot-image-gen"
                  disabled={generateDisabled}
                  onClick={generateImage}
                >
                  {imageState?.activeJob ? (
                    <CircleNotch data-icon="inline-start" className="animate-spin" />
                  ) : (
                    <Sparkles data-icon="inline-start" />
                  )}
                  {t(imageState?.activeJob ? 'storyboard.card.generating' : 'storyboard.card.generate')}
                </Button>
              }
            />
            <TooltipContent>{t(imageGen ? 'production.nodes.generateImage' : 'storyboard.card.genComing')}</TooltipContent>
          </Tooltip>
          {(showText || onStageReferenceChange) && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="outline" size="sm" className="w-7 px-0" aria-label={t('storyboard.card.more')} />}
              >
                <MoreHorizontal weight="bold" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-max">
                {moreEntries.map((entry) => (
                  <DropdownMenuItem
                    key={entry.key}
                    disabled={entry.disabled}
                    variant={entry.destructive ? 'destructive' : 'default'}
                    onClick={entry.onSelect}
                  >
                    {entry.icon}
                    {entry.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {onStageReferenceChange && (
        <ShotStageReference
          assetId={shot.stageReferenceAssetId}
          open={stageReferenceOpen}
          onOpenChange={setStageReferenceOpen}
          onChange={(assetId) => {
            if (!assetId) setImageView(undefined)
            onStageReferenceChange(assetId)
          }}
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

      {contextMenu && (
        <CanvasContextMenu
          open
          anchor={contextMenu}
          label={t('agent.resources.shotLabel', { order: Number(number) })}
          entries={[
            {
              type: 'item',
              key: 'settings',
              label: t('storyboard.card.settings'),
              icon: <Settings2 />,
              onSelect: () => settingsButtonRef.current?.click(),
            },
            ...(imageGen ? [{
              type: 'item' as const,
              key: 'generate',
              label: t('production.nodes.generateImage'),
              icon: <Sparkles />,
              disabled: generateDisabled,
              onSelect: generateImage,
            }] : []),
            ...(inpaint ? [{
              type: 'item' as const,
              key: 'inpaint',
              label: t('production.nodes.inpaint'),
              icon: <PaintBrush />,
              onSelect: inpaint,
            }] : []),
            ...(orderActions ? [
              {
                type: 'item' as const,
                key: 'move-earlier',
                label: t('storyboard.card.moveEarlier'),
                icon: <ArrowUp />,
                disabled: !orderActions.canMoveEarlier,
                onSelect: orderActions.onMoveEarlier,
              },
              {
                type: 'item' as const,
                key: 'move-later',
                label: t('storyboard.card.moveLater'),
                icon: <ArrowDown />,
                disabled: !orderActions.canMoveLater,
                onSelect: orderActions.onMoveLater,
              },
            ] : []),
            ...moreEntries,
          ]}
          testIdPrefix={`shot-${shot.id}`}
          onOpenChange={(open) => {
            if (!open) setContextMenu(null)
          }}
        />
      )}
    </div>
  )
}
