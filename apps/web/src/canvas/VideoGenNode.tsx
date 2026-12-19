import { useContext, useEffect, useRef, useState } from 'react'
import type { CanvasCard } from '@dreamloom/script-core'
import {
  ArrowsLeftRight,
  ArrowsOut,
  CaretDown,
  DownloadSimple,
  FilmStrip,
  Play as PlayIcon,
  WarningCircle,
  X,
} from '@phosphor-icons/react'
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
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { GenerateNodeButton } from '@/components/GenerateNodeButton'
import { ImageGenerationOverlay } from '@/components/ImageGenerationOverlay'
import { IconTooltipButton, IconTooltipLink } from '@/components/ui/icon-tooltip'
import { Input } from '@/components/ui/input'
import { PreviewIconButton, usePreviewTooltipSide } from '@/components/PreviewControls'
import { Textarea } from '@/components/ui/textarea'
import { defaultVideoDialogModel, videoDialogModelOptions } from '@/components/VideoGenDialog'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import { cn } from '@/lib/utils'
import { syncCanvasWheelScroll } from '@/lib/wheel-scroll'
import { AspectRatioGlyph } from '../production/AspectRatioGlyph'
import { FlowNodeFrame, titleTextUnits } from '../production/FlowNodeFrame'
import {
  FlowSourceHandle,
  ReferenceInputPorts,
  referenceInputTypes,
  type ReferenceInputKind,
} from '../production/NodePorts'
import { ImageReferenceChip, SimpleReferenceChip } from '../production/NodeReferenceChip'
import { VideoModelControl } from '../production/VideoModelControl'
import { useAppRuntime } from '../runtime'
import { createVideoJob } from '../videogen/api'
import { cardAsset, outputKind, patchCard, removeCards, type Cards } from './cards'
import {
  availableVideoModes,
  generationInputs,
  videoRequest,
  type VideoIssue,
  type VideoMode,
} from './generation'
import { useCanvasJob, type CanvasModels } from './useCanvasGeneration'
import { CanvasWrites } from './writes'

function referenceKindOf(card: CanvasCard): ReferenceInputKind | null {
  const kind = outputKind(card.kind)
  return kind === 'text' || kind === 'image' || kind === 'video' || kind === 'audio' ? kind : null
}

function videoModeLabelKey(mode: VideoMode) {
  if (mode === 'reference') return 'canvas.videoMode.reference'
  if (mode === 'frames') return 'canvas.videoMode.frames'
  return 'canvas.videoMode.extend'
}

const VIDEO_NODE_SHORT_EDGE = 320

function ratioParts(ratio: string | undefined): [number, number] {
  if (!ratio || ratio === 'adaptive') return [16, 9]
  const [width = Number.NaN, height = Number.NaN] = ratio.split(':').map(Number)
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return [16, 9]
  return [width, height]
}

function aspectRatioCss(ratio: string | undefined): string {
  const [width, height] = ratioParts(ratio)
  return `${width} / ${height}`
}

function nodeWidthForAspectRatio(ratio: string): string {
  const [width = Number.NaN, height = Number.NaN] = ratio.split('/').map((part) => Number(part.trim()))
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return `${VIDEO_NODE_SHORT_EDGE}px`
  }
  const scaled = VIDEO_NODE_SHORT_EDGE * Math.max(1, width / height)
  return `${Math.round(scaled * 100) / 100}px`
}

function VideoPreviewDialog({
  url,
  open,
  onOpenChange,
}: {
  url: string
  open: boolean
  onOpenChange(open: boolean): void
}) {
  const { t } = useTranslation()
  const tooltipSide = usePreviewTooltipSide()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="video-preview-overlay"
        overlayClassName="bg-black/85 supports-backdrop-filter:backdrop-blur-none"
        className="block w-fit max-w-[calc(100dvw-2rem)] bg-transparent p-0 ring-0 motion-reduce:animate-none"
        onClick={(event) => event.stopPropagation()}
      >
        <DialogTitle className="sr-only">{t('production.nodes.videoPreviewDialog')}</DialogTitle>
        <video
          data-testid="video-preview-player"
          src={url}
          controls
          autoPlay
          playsInline
          className="block h-auto max-h-[calc(100dvh-9rem)] w-auto max-w-[calc(100dvw-2rem)] rounded-lg bg-black object-contain shadow-2xl sm:max-h-[calc(100dvh-4rem)] sm:max-w-[calc(100dvw-14rem)]"
        />
        <div className="absolute right-0 bottom-full mb-2 flex gap-2 sm:top-0 sm:right-auto sm:bottom-auto sm:left-full sm:mb-0 sm:ml-2 sm:flex-col">
          <DialogClose render={
            <PreviewIconButton label={t('media.imageArea.close')} side={tooltipSide}>
              <X />
            </PreviewIconButton>
          } />
        </div>
      </DialogContent>
    </Dialog>
  )
}

function VideoFailureIndicator({
  title,
  message,
  onDismiss,
  onRetry,
  testId,
}: {
  title: string
  message: string
  onDismiss(): void
  onRetry?: (() => void) | undefined
  testId: string
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <IconTooltipButton
        label={title}
        aria-haspopup="dialog"
        data-testid={testId}
        className="size-5 rounded-full text-destructive"
        onClick={(event) => {
          event.stopPropagation()
          setOpen(true)
        }}
      >
        <WarningCircle />
      </IconTooltipButton>
      <AlertDialog
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen)
          if (!nextOpen) onDismiss()
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription className="max-h-60 overflow-y-auto [overflow-wrap:anywhere]">
              {message}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.close')}</AlertDialogCancel>
            {onRetry && (
              <AlertDialogAction
                onClick={() => {
                  setOpen(false)
                  onDismiss()
                  onRetry()
                }}
              >
                {t('common.retry')}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function SettingPicker({
  label,
  value,
  options,
  onChange,
  disabled,
  collisionBoundary,
  testId,
  className,
  formatValue,
  valueTitle,
  invalid,
  title,
  commitSame,
}: {
  label: string
  value: string
  options: readonly { value: string; label: React.ReactNode }[]
  onChange(value: string): void
  disabled: boolean
  collisionBoundary: HTMLElement | null
  testId: string
  className?: string
  formatValue?: (value: string) => React.ReactNode
  valueTitle?: string
  invalid?: boolean
  title?: string
  commitSame?: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          aria-label={label}
          aria-invalid={invalid || undefined}
          title={title ?? `${label}: ${valueTitle ?? value}`}
          data-testid={testId}
          className={cn(
            'h-7 min-w-0 gap-1.5 rounded-full px-2.5 text-[13px] font-medium tabular-nums',
            invalid
              ? 'text-destructive hover:bg-destructive/10! hover:text-destructive!'
              : 'text-muted-foreground hover:bg-muted! hover:text-foreground!',
            className,
          )}
        />
      }>
        <span>{formatValue ? formatValue(value) : value}</span>
        <CaretDown className="size-3.5 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={8}
        collisionBoundary={collisionBoundary ?? undefined}
        collisionPadding={8}
        className="min-w-28"
      >
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            if (next && (commitSame || next !== value)) onChange(next)
          }}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              closeOnClick
              className="gap-2 text-xs"
            >
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function CanvasVideoGen({
  card,
  cards,
  models,
  canvasElement,
  selected,
}: {
  card: CanvasCard
  cards: Cards
  models: CanvasModels
  canvasElement: HTMLElement | null
  selected?: boolean
}) {
  const { t } = useTranslation()
  const defaultName = t('canvas.videoGen')
  const { session, assetStore, videoGen } = useAppRuntime()
  const track = useContext(CanvasWrites)
  const { error: pollError, clearError: clearPollError } = useCanvasJob(card)
  const [submitting, setSubmitting] = useState(false)
  const [submissionError, setSubmissionError] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [videoRatio, setVideoRatio] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [nameDraft, setNameDraft] = useState(card.name || defaultName)
  const [editingName, setEditingName] = useState(false)
  const nameDirty = useRef(false)
  const cancelNameRef = useRef(false)
  const { id } = card

  useEffect(() => {
    setPlaying(false)
    setPreviewOpen(false)
    setVideoRatio(null)
  }, [card.assetId])

  useEffect(() => {
    if (!nameDirty.current) setNameDraft(card.name || defaultName)
  }, [card.name, defaultName])

  const busy = submitting || !!card.jobId
  const options = videoDialogModelOptions(models.videos.providers)
  const selectedModel = card.videoModel
    ? options.find((option) => option.value === card.videoModel)
    : defaultVideoDialogModel(models.videos.providers, models.videos.defaultProvider, options)
  const caps = selectedModel?.capabilities
  const modelName = selectedModel?.provider.label ?? selectedModel?.provider.id ?? selectedModel?.label ?? ''
  const inputs = generationInputs(card, cards)
  const request = caps && videoRequest(card, inputs, caps)
  const mode: VideoMode = request?.mode ?? card.videoMode ?? 'reference'
  const modeOptions = caps ? availableVideoModes(caps) : []
  const modeLabel = t(videoModeLabelKey(mode))
  const durations = caps && (caps.durationOptions?.length ? caps.durationOptions
    : Array.from(
      { length: caps.durationRange[1] - caps.durationRange[0] + 1 },
      (_, index) => index + caps.durationRange[0],
    ))
  const kindLabel = (kind: 'image' | 'video' | 'audio') =>
    t(kind === 'image' ? 'production.nodes.imageInput' : kind === 'video' ? 'production.nodes.videoInput' : 'production.nodes.audioInput')
  const formatIssue = (item: VideoIssue) => {
    const issueMode = 'mode' in item ? t(videoModeLabelKey(item.mode)) : ''
    switch (item.code) {
      case 'modeUnavailable':
        return t('canvas.videoMode.issue.modeUnavailable', { model: modelName, mode: issueMode })
      case 'textUnsupported':
        return t('canvas.videoMode.issue.textUnsupported', { model: modelName })
      case 'mediaUnsupported':
        return t('canvas.videoMode.issue.mediaUnsupported', { model: modelName })
      case 'firstFrameRequired':
        return t('canvas.videoMode.issue.firstFrameRequired')
      case 'sourceVideoRequired':
        return t('canvas.videoMode.issue.sourceVideoRequired')
      case 'lastFrameUnsupported':
        return t('canvas.videoMode.issue.lastFrameUnsupported', { model: modelName })
      case 'inputNotAccepted':
        return t('canvas.videoMode.issue.inputNotAccepted', {
          model: modelName, mode: issueMode, kind: kindLabel(item.kind),
        })
      case 'limit':
        if (item.mode === 'extend' && item.kind === 'video') {
          return t('canvas.videoMode.issue.extendVideoLimit', {
            model: modelName, max: item.max, count: item.count,
          })
        }
        return t('canvas.videoMode.issue.limit', {
          model: modelName, mode: issueMode, kind: kindLabel(item.kind), max: item.max, count: item.count,
        })
      case 'minimum':
        return t('canvas.videoMode.issue.minimum', {
          model: modelName, mode: issueMode, kind: kindLabel(item.kind), min: item.min, count: item.count,
        })
      case 'totalReference':
        return t('canvas.videoMode.issue.totalReference', {
          model: modelName, mode: issueMode, max: item.max, count: item.count,
        })
    }
  }
  const requestIssues = request?.issues ?? []
  const modeIssue = requestIssues.find((item) => item.code === 'modeUnavailable')
  const issue = !selectedModel
    ? t('canvas.noModel')
    : inputs.missing
      ? t('canvas.missingInput')
      : requestIssues.length > 0
        ? requestIssues.map(formatIssue).join(t('canvas.videoMode.issueSeparator'))
        : request && !request.supported
          ? t('canvas.unsupported')
          : ''
  const failureMessage = submissionError ?? card.error ?? pollError
  const url = card.assetId ? assetStore.url(card.assetId) : undefined
  const displayName = nameDraft.trim() || defaultName
  const selectedAspectRatio = aspectRatioCss(mode === 'extend' ? undefined : request?.aspectRatio ?? card.aspectRatio)
  const resultAspectRatio = videoRatio ?? selectedAspectRatio
  const nodeWidth = nodeWidthForAspectRatio(url ? resultAspectRatio : selectedAspectRatio)

  const sources = card.inputs.flatMap((sourceId) => cards[sourceId] ? [cards[sourceId]] : [])
  const frameSources = sources.filter((source) => {
    const role = request?.inputStates[source.id]?.role
    return role === 'firstFrame' || role === 'lastFrame'
  })

  const references = sources.flatMap((source) => {
    const kind = referenceKindOf(source)
    if (!kind) return []
    const sourceAssetId = kind === 'image' || kind === 'video' || kind === 'audio'
      ? cardAsset(source, cards)
      : undefined
    const state = request?.inputStates[source.id]
    const invalid = state?.role === 'invalid'
    const typeLabel = kind === 'text'
      ? t(referenceInputTypes[kind].labelKey)
      : invalid
        ? t('canvas.videoMode.invalidForMode', { mode: modeLabel })
        : state?.role === 'firstFrame'
          ? t('canvas.firstFrame')
          : state?.role === 'lastFrame'
            ? t('canvas.lastFrame')
            : state?.role === 'originalVideo'
              ? t('canvas.videoMode.originalVideo')
              : t(referenceInputTypes[kind].labelKey)
    const name = source.name?.trim() ||
      (kind === 'text' ? source.text?.trim() : undefined) ||
      t(referenceInputTypes[kind].labelKey)
    return [{
      sourceId: source.id,
      name,
      typeLabel,
      Icon: referenceInputTypes[kind].Icon,
      imageUrl: kind === 'image' && sourceAssetId ? assetStore.url(sourceAssetId) : undefined,
      invalid,
      reason: state?.issue ? formatIssue(state.issue) : undefined,
    }]
  })

  const portSourceIds = card.inputs.flatMap((sourceId) => {
    const source = cards[sourceId]
    return source ? [`${outputKind(source.kind)}:${sourceId}`] : []
  })
  const otherCards = Object.values(cards).filter((item) => item.id !== id)
  const textCount = otherCards.filter((item) => outputKind(item.kind) === 'text').length
  const imageCount = otherCards.filter((item) =>
    outputKind(item.kind) === 'image' && cardAsset(item, cards)).length
  const videoCount = otherCards.filter((item) =>
    outputKind(item.kind) === 'video' && cardAsset(item, cards)).length
  const audioCount = otherCards.filter((item) =>
    outputKind(item.kind) === 'audio' && cardAsset(item, cards)).length

  const patch = (changes: Partial<CanvasCard>) => patchCard(session, id, changes)
  const removeReference = (sourceId: string) => {
    patch({ inputs: card.inputs.filter((input) => input !== sourceId) })
  }
  const swapFrames = () => {
    const reversed = [...frameSources].reverse()
    const inputs = card.inputs.map((sourceId) => {
      const index = frameSources.findIndex((source) => source.id === sourceId)
      return index >= 0 ? reversed[index]!.id : sourceId
    })
    patch({ inputs })
  }

  async function generate() {
    if (busy || issue || !inputs.prompt || !videoGen || !selectedModel || !request?.supported) return
    setSubmitting(true)
    setSubmissionError(null)
    try {
      const job = await createVideoJob(videoGen.baseUrl, videoGen.dramaId, {
        ...request.body,
        provider: selectedModel.provider.id,
        ...(selectedModel.model && { model: selectedModel.model }),
      }, videoGen.fetchFn)
      patch({ jobId: job.id, error: undefined })
    } catch (error) {
      const message = errorText(error, t)
      setSubmissionError(message)
      patch({ error: message })
    } finally {
      setSubmitting(false)
    }
  }
  const runGenerate = () => void track(generate())
  const openPreview = () => {
    videoRef.current?.pause()
    setPreviewOpen(true)
  }

  const commitName = () => {
    const name = nameDraft.trim()
    if ((card.name ?? '') === name) {
      nameDirty.current = false
      setNameDraft(name || defaultName)
      return
    }
    patch({ name })
    nameDirty.current = false
  }

  const cancelNameEditing = () => {
    cancelNameRef.current = true
    nameDirty.current = false
    setNameDraft(card.name || defaultName)
    setEditingName(false)
  }

  const updatePrompt = (text: string) => patch({ text })
  const handlePromptKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    runGenerate()
  }

  const renderReferenceChips = (glass: boolean) => references.length > 0 ? (
    <div
      data-testid={`video-reference-chips-${id}`}
      className="flex min-h-8 flex-wrap items-center gap-1 px-1 pt-0.5"
    >
      {references.map((reference) => {
        const removeLabel = t('production.nodes.removeReference', { name: reference.name })
        return reference.imageUrl ? (
          <ImageReferenceChip
            key={reference.sourceId}
            imageUrl={reference.imageUrl}
            name={reference.name}
            typeLabel={reference.typeLabel}
            removeLabel={removeLabel}
            glass={glass}
            invalid={reference.invalid}
            reason={reference.reason}
            onRemove={() => removeReference(reference.sourceId)}
          />
        ) : (
          <SimpleReferenceChip
            key={reference.sourceId}
            name={reference.name}
            typeLabel={reference.typeLabel}
            Icon={reference.Icon}
            removeLabel={removeLabel}
            glass={glass}
            invalid={reference.invalid}
            reason={reference.reason}
            onRemove={() => removeReference(reference.sourceId)}
          />
        )
      })}
      {frameSources.length === 2 && (
        <IconTooltipButton
          label={t('canvas.swapFrames')}
          data-testid={`video-swap-frames-${id}`}
          disabled={busy}
          className={cn(
            'size-7 rounded-full border',
            glass
              ? 'border-white/20 bg-white/8 text-white hover:bg-white/15!'
              : 'border-border/55 bg-background/45 text-muted-foreground hover:bg-muted! hover:text-foreground!',
          )}
          onClick={(event) => {
            event.stopPropagation()
            swapFrames()
          }}
        >
          <ArrowsLeftRight className="size-3.5" />
        </IconTooltipButton>
      )}
    </div>
  ) : null

  const generateLabel = card.assetId
    ? t('production.nodes.regenerateVideo')
    : t('production.nodes.generateVideo')
  const renderGenerateControls = (glass: boolean) => (
    <div className="mt-0.5 flex min-h-9 min-w-0 items-center justify-end gap-1 px-0.5">
      {issue && <span role="status" className="line-clamp-2 min-w-0 px-1 text-right text-xs opacity-80">{issue}</span>}
      <GenerateNodeButton
        label={generateLabel}
        title={issue || generateLabel}
        busy={busy}
        disabled={busy || !!issue || !inputs.prompt}
        glass={glass}
        testId={`video-generate-${id}`}
        onClick={runGenerate}
      />
    </div>
  )

  const renderPromptTextarea = (variant: 'empty' | 'overlay') => (
    <Textarea
      data-testid={`video-${variant}-prompt-${id}`}
      value={card.text ?? ''}
      disabled={busy}
      aria-label={t('production.nodes.videoPrompt')}
      placeholder={t(mode === 'reference'
        ? 'canvas.videoMode.placeholder.reference'
        : mode === 'frames'
          ? 'canvas.videoMode.placeholder.frames'
          : 'canvas.videoMode.placeholder.extend')}
      rows={variant === 'empty' ? 3 : 1}
      className={cn(
        'nodrag nowheel resize-none border-0 bg-transparent! shadow-none focus-visible:ring-0 disabled:opacity-70',
        variant === 'empty'
          ? 'min-h-0 flex-1 px-3 pt-3 pb-3 text-sm leading-6 placeholder:text-muted-foreground/55'
          : 'max-h-20 min-h-8 overflow-y-auto px-2.5 py-1.5 text-[13px] leading-5 text-white placeholder:text-white/45',
      )}
      onWheelCapture={(event) => syncCanvasWheelScroll(event.currentTarget)}
      onChange={(event) => updatePrompt(event.target.value)}
      onKeyDown={handlePromptKeyDown}
    />
  )

  const aspectRatioLabel = (ratio: string) =>
    ratio === 'adaptive' ? t('production.shootSettings.direction.adaptive') : ratio

  const toolbarActions = (
    <>
      <VideoModelControl
        providers={models.videos.providers}
        defaultProvider={models.videos.defaultProvider}
        selection={card.videoModel}
        onChange={(videoModel) => patch({ videoModel })}
        disabled={busy}
        collisionBoundary={canvasElement}
        testId={`video-model-${id}`}
        className="min-w-0"
      />
      {caps ? (
        <SettingPicker
          label={t('canvas.videoMode.label')}
          value={mode}
          valueTitle={modeLabel}
          title={modeIssue ? formatIssue(modeIssue) : `${t('canvas.videoMode.label')}: ${modeLabel}`}
          invalid={!modeOptions.includes(mode)}
          options={modeOptions.map((option) => ({
            value: option,
            label: t(videoModeLabelKey(option)),
          }))}
          formatValue={() => modeLabel}
          commitSame
          onChange={(next) => patch({ videoMode: next as VideoMode })}
          disabled={busy}
          collisionBoundary={canvasElement}
          testId={`video-mode-${id}`}
          className="min-w-16"
        />
      ) : null}
      {mode !== 'extend' && request?.aspectRatio && caps?.aspectRatios.length ? (
        <SettingPicker
          label={t('media.videoGen.aspectRatio')}
          value={request.aspectRatio}
          options={caps.aspectRatios.map((ratio) => ({
            value: ratio,
            label: (
              <>
                <AspectRatioGlyph ratio={ratio} />
                {aspectRatioLabel(ratio)}
              </>
            ),
          }))}
          formatValue={aspectRatioLabel}
          onChange={(aspectRatio) => patch({ aspectRatio })}
          disabled={busy}
          collisionBoundary={canvasElement}
          testId={`video-aspect-ratio-${id}`}
          className="min-w-14"
        />
      ) : null}
      {request?.resolution && caps?.resolutions.length ? (
        <SettingPicker
          label={t('media.videoGen.resolution')}
          value={request.resolution}
          options={caps.resolutions.map((resolution) => ({
            value: resolution,
            label: resolution === '2k' ? '2K' : resolution,
          }))}
          formatValue={(resolution) => resolution === '2k' ? '2K' : resolution}
          onChange={(resolution) => patch({ resolution })}
          disabled={busy}
          collisionBoundary={canvasElement}
          testId={`video-resolution-${id}`}
          className="min-w-16"
        />
      ) : null}
      {request && durations?.length ? (
        <SettingPicker
          label={mode === 'extend' ? t('canvas.videoMode.extendDuration') : t('media.videoGen.duration')}
          value={String(request.durationSec)}
          valueTitle={mode === 'extend' ? `+${request.durationSec}s` : `${request.durationSec}s`}
          options={durations.map((duration) => ({
            value: String(duration),
            label: mode === 'extend' ? `+${duration}s` : `${duration}s`,
          }))}
          formatValue={(duration) => mode === 'extend' ? `+${duration}s` : `${duration}s`}
          onChange={(duration) => patch({ durationSec: Number(duration) })}
          disabled={busy}
          collisionBoundary={canvasElement}
          testId={`video-duration-${id}`}
          className="min-w-12"
        />
      ) : null}
      {url && (
        <>
          {(selectedModel || request) && (
            <span
              role="separator"
              aria-orientation="vertical"
              className="h-5 w-px shrink-0 bg-border/80"
            />
          )}
          <IconTooltipLink
            label={t('canvas.download')}
            href={url}
            download={displayName}
            data-testid={`video-download-${id}`}
            className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-[18px]"
          >
            <DownloadSimple />
          </IconTooltipLink>
          <IconTooltipButton
            label={t('production.nodes.previewVideo')}
            aria-haspopup="dialog"
            data-testid={`video-expand-${id}`}
            className="size-7 rounded-full [&_svg]:size-[18px]"
            onClick={(event) => {
              event.stopPropagation()
              openPreview()
            }}
          >
            <ArrowsOut />
          </IconTooltipButton>
        </>
      )}
    </>
  )

  return (
    <>
      <FlowNodeFrame
        testId={`flow-video-node-${id}`}
        selected={selected}
        onRemove={() => removeCards(session, [id], [])}
        removeLabel={t('common.delete')}
        toolbarActions={toolbarActions}
        title={
          editingName ? (
            <Input
              autoFocus
              aria-label={t('production.nodes.videoName')}
              size={titleTextUnits(nameDraft)}
              value={nameDraft}
              {...NO_SUGGESTIONS}
              className="nodrag -mx-1 h-5 w-auto min-w-0 max-w-64 rounded-md border border-border/80 bg-muted/70! px-1 py-0 text-xs leading-4 font-normal text-foreground shadow-none [field-sizing:content] focus-visible:ring-0 md:text-xs"
              onChange={(event) => {
                nameDirty.current = true
                setNameDraft(event.target.value)
              }}
              onFocus={(event) => event.currentTarget.select()}
              onBlur={() => {
                if (cancelNameRef.current) {
                  cancelNameRef.current = false
                  return
                }
                commitName()
                setEditingName(false)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  cancelNameEditing()
                  return
                }
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.currentTarget.blur()
                }
              }}
            />
          ) : (
            <button
              type="button"
              aria-label={`${t('production.nodes.videoName')}: ${displayName}`}
              data-testid={`video-name-trigger-${id}`}
              className="nodrag -mx-1 w-auto min-w-0 max-w-64 cursor-text truncate rounded-md px-1 py-0.5 text-left text-xs leading-4 font-normal text-foreground transition-colors duration-150 hover:bg-muted/75 focus-visible:bg-muted/75 focus-visible:outline-none"
              onDoubleClick={(event) => {
                event.stopPropagation()
                cancelNameRef.current = false
                setEditingName(true)
              }}
            >
              {displayName}
            </button>
          )
        }
        titleIcon={<FilmStrip className="size-3.5" />}
        titleAccessory={failureMessage ? (
          <VideoFailureIndicator
            title={t('production.nodes.videoGenFailed')}
            message={failureMessage}
            testId={`video-failure-${id}`}
            onDismiss={() => {
              setSubmissionError(null)
              clearPollError()
              if (card.error) patch({ error: undefined })
            }}
            onRetry={!busy && selectedModel && inputs.prompt && !issue ? runGenerate : undefined}
          />
        ) : undefined}
        className="group/video"
        style={{ width: nodeWidth }}
      >
        <ReferenceInputPorts
          nodeType="video"
          kinds={['text', 'image', 'video', 'audio']}
          nodeId={id}
          sourceIds={portSourceIds}
          textCount={textCount}
          imageCount={imageCount}
          videoCount={videoCount}
          audioCount={audioCount}
        />
        {url ? (
          <div className="flex flex-col gap-2">
            <div
              data-testid={`video-result-${id}`}
              className="relative w-full overflow-hidden rounded-[calc(1.5rem-1px)] bg-neutral-950"
              style={{ aspectRatio: resultAspectRatio }}
            >
              <video
                key={card.assetId}
                ref={videoRef}
                data-testid={`video-player-${id}`}
                src={url}
                aria-label={displayName}
                playsInline
                preload="metadata"
                className="nodrag nopan absolute inset-0 size-full cursor-pointer object-contain"
                onClick={(event) => {
                  if (event.detail > 1) return
                  const player = event.currentTarget
                  if (player.paused) void player.play().catch(() => {})
                  else player.pause()
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  openPreview()
                }}
                onLoadedMetadata={(event) => {
                  const player = event.currentTarget
                  if (player.videoWidth > 0 && player.videoHeight > 0) {
                    setVideoRatio(`${player.videoWidth} / ${player.videoHeight}`)
                  }
                }}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
              />
              {!playing && !busy && (
                <Button
                  type="button"
                  size="icon"
                  aria-label={t('production.nodes.playVideo')}
                  data-testid={`video-play-${id}`}
                  className="nodrag absolute top-1/2 left-1/2 z-10 size-12 -translate-x-1/2 -translate-y-1/2 rounded-full border-white/20! bg-black/45! text-white! shadow-[0_12px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl hover:scale-105 hover:bg-black/65!"
                  onClick={(event) => {
                    event.stopPropagation()
                    void videoRef.current?.play().catch(() => {})
                  }}
                >
                  <PlayIcon weight="fill" className="size-5 translate-x-0.5" />
                </Button>
              )}
              <div
                data-testid={`video-prompt-surface-${id}`}
                className={cn(
                  'nodrag absolute inset-x-2 bottom-2 z-10 transition-[opacity,transform] duration-150 ease-out',
                  busy || issue
                    ? 'pointer-events-auto translate-y-0 opacity-100'
                    : 'pointer-events-none translate-y-1 opacity-0 group-hover/video:pointer-events-auto group-hover/video:translate-y-0 group-hover/video:opacity-100 group-focus-within/video:pointer-events-auto group-focus-within/video:translate-y-0 group-focus-within/video:opacity-100',
                )}
                onMouseDown={(event) => event.stopPropagation()}
              >
                <div className="group/surface rounded-2xl border border-white/10 bg-neutral-950/20 p-1.5 text-white shadow-[0_12px_40px_-12px_rgba(0,0,0,0.75)] backdrop-blur-xl transition-colors duration-150 ease-out hover:bg-neutral-950/45">
                  <div className="opacity-50 transition-opacity duration-150 ease-out group-hover/surface:opacity-100 group-focus-within/surface:opacity-100">
                    {renderReferenceChips(true)}
                    {renderPromptTextarea('overlay')}
                    {renderGenerateControls(true)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div
            data-testid={`video-empty-state-${id}`}
            className="relative flex flex-col overflow-hidden"
            style={{ aspectRatio: selectedAspectRatio }}
          >
            {renderPromptTextarea('empty')}
            <div
              data-testid={`video-empty-footer-${id}`}
              className="relative z-10 shrink-0 px-2 pb-2"
            >
              {renderReferenceChips(false)}
              <div
                data-testid={`video-empty-controls-${id}`}
                className={cn(
                  'transition-[opacity,transform] duration-150',
                  busy || issue
                    ? 'pointer-events-auto translate-y-0 opacity-100'
                    : 'pointer-events-none translate-y-1 opacity-0 group-hover/flow:pointer-events-auto group-hover/flow:translate-y-0 group-hover/flow:opacity-100 group-focus-within/flow:pointer-events-auto group-focus-within/flow:translate-y-0 group-focus-within/flow:opacity-100',
                )}
              >
                {renderGenerateControls(false)}
              </div>
            </div>
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-[inherit]">
          <ImageGenerationOverlay
            busy={busy}
            status={busy ? t('production.nodes.generating') : undefined}
          />
        </div>
        <FlowSourceHandle />
      </FlowNodeFrame>
      {url && (
        <VideoPreviewDialog
          url={url}
          open={previewOpen}
          onOpenChange={setPreviewOpen}
        />
      )}
    </>
  )
}
