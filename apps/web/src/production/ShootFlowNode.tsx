import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Handle, Position } from '@xyflow/react'
import { artStyleDisplayName, findArtStyle, productionShotStageOpening } from '@dreamloom/script-core'
import {
  BookmarkSimple,
  Check,
  FilmSlate as Clapperboard,
  Image as ImageIcon,
  CircleNotch as Loader2,
  Package,
  Palette,
  Park,
  Play as PlayIcon,
  ArrowsOut as Expand,
  TextT,
  Users,
  WarningCircle,
  X,
} from '@phosphor-icons/react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n'
import { PreviewIconButton, usePreviewTooltipSide } from '@/components/PreviewControls'
import { ImageGenerationOverlay } from '../components/ImageGenerationOverlay.js'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { dramaImageSource } from '@/media-library/api'
import { CollectMediaDialog } from '@/media-library/CollectMediaDialog'
import { NodeMediaAction } from './NodeMediaAction.js'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { collectRollReferences, collectStoryboardReferences } from '../imagegen/references.js'
import {
  imageSizeForAspectRatio,
  productionPreviewWidth,
  rollReferenceMode,
  rollShootSettings,
  rollUsesStoryboardReference,
} from './reference-config.js'
import { productionImageReferences } from './image-nodes.js'
import { GenerateNodeButton } from '../components/GenerateNodeButton.js'
import { noteKind } from './planner-note.js'
import { productionShootPromptText } from './shoot-references.js'
import { artStyleReferenceMimeType, styleReferenceDescription, uploadStyleReference } from './style-references.js'
import {
  ShootAspectRatioControl,
  ShootDurationControl,
  ShootModeControl,
  ShootResolutionControl,
  ShootStyleGrid,
  resolveShootProvider,
  resolveShootProviderSettings,
} from './ShootSettingsControls.js'
import {
  firstFrameShot,
  missingShootPrerequisites,
  rollBudgetSec,
  rollDisplayName,
  rollShootDurationSec,
  type FlowInputKind,
  videoDurationSec,
  videoTimeline,
} from './flow-model.js'
import { resolveShotSketch } from './shot-sketch.js'
import { useProductionFlow } from './flow-context.js'
import { assembleSceneRollBrief } from '../videogen/brief.js'
import { videoDuration, type VideoPreflightBody } from '../videogen/api.js'
import type { SceneVideoVersion } from '../videogen/useVideoGenJobs.js'
import { NodeShell } from './FlowNodeFrame.js'
import { nodeInputPortRail, NodeInputPort } from './NodePorts.js'

/** 每条开拍前置项的颜色语义:布景、角色、分镜、图片、时长、预算。 */
const MISSING_PREREQ_DOT_CLASS: Record<string, string> = {
  'production.prereq.setBound': 'bg-sky-400',
  'production.prereq.characterAvatars': 'bg-violet-400',
  'production.prereq.needShot': 'bg-cyan-400',
  'production.prereq.needShotImage': 'bg-amber-400',
  'production.prereq.segmentTooShort': 'bg-orange-400',
  'production.prereq.overBudget': 'bg-rose-500',
  'production.prereq.referenceOverflow': 'bg-amber-400',
  'production.prereq.referenceOverflowFirstFrame': 'bg-amber-400',
}

function VideoVersionStrip({
  rollId,
  versions,
  selectedVideoAssetId,
  versionUrl,
  onSelect,
}: {
  rollId: string
  versions: SceneVideoVersion[]
  selectedVideoAssetId: string | undefined
  versionUrl(assetId: string): string
  onSelect(videoAssetId: string): void
}) {
  const { t } = useTranslation()
  const ordered = [...versions].reverse()
  const middle = (ordered.length - 1) / 2
  const selectedNumber = ordered.findIndex((version) => version.videoAssetId === selectedVideoAssetId) + 1

  return (
    <div
      className={cn(
        'nodrag pointer-events-none absolute inset-x-0 top-full z-30 flex justify-center pt-1 opacity-0 transition-opacity duration-150 ease-out motion-reduce:transition-none',
        'group-hover/flow:pointer-events-auto group-hover/flow:opacity-100',
        'group-focus-within/flow:pointer-events-auto group-focus-within/flow:opacity-100',
        'in-[[data-id=shoot]:focus]:pointer-events-auto in-[[data-id=shoot]:focus]:opacity-100',
      )}
      data-testid={`flow-version-strip-${rollId}`}
    >
      <div className="flex max-w-full flex-col items-center gap-1">
        <ol
          className="group/version-strip nowheel flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-border/60 bg-background/40 px-1.5 py-1 shadow-[0_8px_24px_-12px_rgba(0,0,0,0.55)] backdrop-blur-xl transition-colors duration-150 ease-out hover:bg-background/80 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          aria-label={t('production.nodes.history', { count: versions.length })}
        >
          {ordered.map((version, index) => {
            const selected = version.videoAssetId === selectedVideoAssetId
            const versionNumber = index + 1
            const shift = (middle - index) * 22
            return (
              <li
                key={version.jobId}
                className={cn(
                  'flex shrink-0 translate-x-[var(--version-shift)] scale-50 opacity-0 transition-[opacity,translate,scale] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none',
                  'group-hover/flow:translate-x-0 group-hover/flow:scale-100 group-hover/flow:opacity-100',
                  'group-focus-within/flow:translate-x-0 group-focus-within/flow:scale-100 group-focus-within/flow:opacity-100',
                  'in-[[data-id=shoot]:focus]:translate-x-0 in-[[data-id=shoot]:focus]:scale-100 in-[[data-id=shoot]:focus]:opacity-100',
                )}
                style={{
                  '--version-shift': `${shift}px`,
                  transitionDelay: `${Math.abs(index - middle) * 12}ms`,
                } as CSSProperties}
              >
                <div className="opacity-50 transition-opacity duration-150 ease-out group-hover/version-strip:opacity-100 group-focus-within/version-strip:opacity-100">
                  <button
                    type="button"
                    aria-label={t('production.nodes.imageVersion', { index: versionNumber })}
                    aria-current={selected ? 'true' : undefined}
                    title={t('production.nodes.imageVersion', { index: versionNumber })}
                    data-testid={`flow-version-select-${version.jobId}`}
                    className={cn(
                      'relative shrink-0 overflow-hidden rounded-md border bg-neutral-900 transition-[width,height,opacity,box-shadow,border-color] duration-200 ease-out focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-offset-1 focus-visible:ring-offset-background focus-visible:outline-none motion-reduce:transition-none',
                      selected
                        ? 'h-7 w-10 border-foreground/80 opacity-100 shadow-[0_0_0_1px_rgba(255,255,255,0.16)]'
                        : 'h-5 w-7 border-border/70 opacity-55 hover:opacity-100',
                    )}
                    onClick={() => onSelect(version.videoAssetId)}
                  >
                    <video
                      src={`${versionUrl(version.videoAssetId)}#t=0.1`}
                      aria-hidden="true"
                      muted
                      playsInline
                      preload="metadata"
                      tabIndex={-1}
                      className="size-full object-cover"
                      onLoadedMetadata={(event) => {
                        const player = event.currentTarget
                        if (player.duration > 0.1) player.currentTime = 0.1
                      }}
                    />
                    {selected && (
                      <span className="absolute right-0.5 bottom-0.5 flex size-2.5 items-center justify-center rounded-full bg-white text-neutral-950 shadow-sm">
                        <Check className="size-1.5" weight="bold" />
                      </span>
                    )}
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
        {selectedNumber > 0 && (
          <span className="rounded-full bg-background/70 px-1.5 py-0.5 text-[8px] leading-none tabular-nums text-muted-foreground backdrop-blur-md">
            V{selectedNumber} / {versions.length}
          </span>
        )}
      </div>
    </div>
  )
}

function VideoPreviewOverlay({
  videoUrl,
  videoTitle,
  open,
  onOpenChange,
  triggerRef,
}: {
  videoUrl: string
  videoTitle: string
  open: boolean
  onOpenChange(open: boolean): void
  triggerRef: React.RefObject<HTMLElement | null>
}) {
  const { t } = useTranslation()
  const tooltipSide = usePreviewTooltipSide()
  const [collecting, setCollecting] = useState(false)
  const source = dramaImageSource(videoUrl)

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (!nextOpen) setCollecting(false)
      onOpenChange(nextOpen)
    }}>
      <DialogContent
        data-testid="video-preview-overlay"
        finalFocus={(closeType) => closeType === 'keyboard' ? triggerRef.current : false}
        overlayClassName="bg-black/85 supports-backdrop-filter:backdrop-blur-none"
        className="block w-fit max-w-[calc(100dvw-2rem)] bg-transparent p-0 ring-0 motion-reduce:animate-none"
        onClick={(event) => event.stopPropagation()}
      >
        <DialogTitle className="sr-only">{t('production.nodes.videoPreviewDialog')}</DialogTitle>
        <video
          data-testid="video-preview-player"
          src={videoUrl}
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
          {source && (
            <PreviewIconButton label={t('media.library.collect')} side={tooltipSide} aria-haspopup="dialog"
              onClick={() => setCollecting(true)}>
              <BookmarkSimple />
            </PreviewIconButton>
          )}
        </div>
        {open && collecting && source && (
          <CollectMediaDialog
            collection={{ dramaId: source.dramaId, current: { assetId: source.assetId, title: videoTitle } }}
            onClose={() => setCollecting(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

export function ShootFlowNode({ selected }: { selected?: boolean | undefined }) {
  const flow = useProductionFlow()
  const { t, i18n } = useTranslation()
  const { session, entityStore, assetStore, settings, fixedAspectRatio, artStyles, scene, characters, set, currentRoll, videoGen } = flow
  const [shooting, setShooting] = useState(false)
  const [preflight, setPreflight] = useState<
    { key: string; body: VideoPreflightBody } | { key: string; error: string } | null
  >(null)
  const [preflightAttempt, setPreflightAttempt] = useState(0)
  const submittingRef = useRef(false)
  const observedJobId = useRef<string | null>(null)
  const [shootError, setShootError] = useState<{ rollId: string; message: string } | null>(null)
  const [videoPreviewOpen, setVideoPreviewOpen] = useState(false)
  const [videoPlaying, setVideoPlaying] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoExpandRef = useRef<HTMLButtonElement>(null)
  const model = currentRoll
  const { roll, video, prevLastFrameAssetId } = model
  const shootFailedTitle = t('production.nodes.shootFailed')
  const activeJobId = video.activeJob?.id
  const failedJobId = video.failedJob?.id
  const failedJobMessage = video.failedJob?.error?.message ?? shootFailedTitle
  useEffect(() => {
    if (activeJobId !== undefined) {
      observedJobId.current = activeJobId
    } else if (failedJobId === observedJobId.current) {
      observedJobId.current = null
      setShootError({ rollId: roll.id, message: failedJobMessage })
    }
  }, [activeJobId, failedJobId, failedJobMessage, roll.id])
  const currentShootError = shootError?.rollId === roll.id ? shootError : null
  const imageNodes = roll.imageNodes ?? []
  const shots = model.shots.map((shot) => {
    const sketch = resolveShotSketch(shot, imageNodes, session)
    const stageOpening = productionShotStageOpening(shot)
    return {
      ...shot,
      imageAssetId: stageOpening ?? sketch.assetId,
      referenceFrameAssetIds: sketch.frames.map(({ assetId }) => assetId),
    }
  })
  const textNodes = roll.textNodes ?? []
  const shootSettings = rollShootSettings(roll, settings, fixedAspectRatio)
  const shootExcluded = new Set(roll.shootExcludedNodeIds ?? [])
  const videoReferences = {
    sets: flow.references.sets.filter(
      (item) => !shootExcluded.has(`set:${item.id}`),
    ),
    characters: flow.references.characters.filter(
      (item) => !shootExcluded.has(`character:${item.id}`),
    ),
    props: flow.references.props.filter((item) => !shootExcluded.has(`prop:${item.id}`)),
  }
  const connectedImageCount = imageNodes.filter((image) =>
    roll.shootReferenceNodeIds?.includes(`image:${image.id}`),
  ).length
  const connectedTextCount = textNodes.filter((text) =>
    roll.shootReferenceNodeIds?.includes(`text:${text.id}`),
  ).length
  const connectedSet =
    set !== null && !shootExcluded.has(`set:${set.id}`) ? set : null
  const shootInputs: {
    kind: FlowInputKind | 'roll'
    label: string
    Icon: typeof ImageIcon
    current: number
    total: number
    connected: boolean
  }[] = [
    {
      kind: 'roll',
      label: t('production.nodes.storyboardInput'),
      Icon: Clapperboard,
      current: 1,
      total: 1,
      connected: true,
    },
    ...(textNodes.length > 0
      ? [
          {
            kind: 'text' as const,
            label: t('production.nodes.textInput'),
            Icon: TextT,
            current: connectedTextCount,
            total: textNodes.length,
            connected: connectedTextCount > 0,
          },
        ]
      : []),
    ...(imageNodes.length > 0
      ? [
          {
            kind: 'image' as const,
            label: t('production.nodes.imageInput'),
            Icon: ImageIcon,
            current: connectedImageCount,
            total: imageNodes.length,
            connected: connectedImageCount > 0,
          },
        ]
      : []),
    ...(flow.references.characters.length > 0
      ? [
          {
            kind: 'character' as const,
            label: t('production.nodes.characterInput'),
            Icon: Users,
            current: videoReferences.characters.length,
            total: flow.references.characters.length,
            connected: videoReferences.characters.length > 0,
          },
        ]
      : []),
    ...(flow.references.sets.length > 0
      ? [
          {
            kind: 'set' as const,
            label: t('production.nodes.setInput'),
            Icon: Park,
            current: videoReferences.sets.length,
            total: flow.references.sets.length,
            connected: videoReferences.sets.length > 0,
          },
        ]
      : []),
    ...(flow.references.props.length > 0
      ? [
          {
            kind: 'prop' as const,
            label: t('production.nodes.propInput'),
            Icon: Package,
            current: videoReferences.props.length,
            total: flow.references.props.length,
            connected: videoReferences.props.length > 0,
          },
        ]
      : []),
  ]

  const setBound = scene.setId !== null && connectedSet !== null
  const budgetSec = rollBudgetSec(roll)
  const missing = missingShootPrerequisites({
    setBound,
    characters: videoReferences.characters,
    shots,
    automaticTiming: true,
  })
  const busy = video.activeJob !== null || shooting

  const providers = videoGen?.providers ?? []
  const provider = resolveShootProvider(shootSettings, providers, videoGen?.defaultProvider ?? null)
  const {
    selectedMode,
    capabilities,
    capabilitiesReady,
    effectiveAspectRatio,
    effectiveResolution,
  } = resolveShootProviderSettings(shootSettings, provider, fixedAspectRatio)

  const totalDuration = shots.every((shot) => Number.isFinite(shot.durationMs) && (shot.durationMs ?? 0) > 0)
    ? Math.min(budgetSec, videoDurationSec(shots, budgetSec))
    : budgetSec
  const defaultDurationSec = videoDuration(totalDuration, capabilities)
  const storedDurationSec = rollShootDurationSec(roll)
  const explicitDurationSec = storedDurationSec !== undefined && videoDuration(storedDurationSec, capabilities) === storedDurationSec
    ? storedDurationSec
    : undefined
  const durationSec = explicitDurationSec ?? defaultDurationSec
  const storyboardAssets = shots.map((shot) => {
    const frames = shot.referenceFrameAssetIds
    return frames.length > 1 ? frames : frames[0] ?? null
  })
  const storyboardFrameIds = new Set(storyboardAssets.flat())
  const referenceSlots = Math.min(
    capabilities?.maxReferenceImages ?? 0,
    capabilities?.maxTotalImages ?? Infinity,
    capabilities?.maxTotalReferences ?? Infinity,
    16,
  )
  const storyboardReferenceSupported = referenceSlots > 0
  const useStoryboardReference = storyboardReferenceSupported && rollUsesStoryboardReference(roll)
  const openingShot = firstFrameShot(shots)
  const firstFrameAssetId = useStoryboardReference ? undefined
    : openingShot?.stageReferenceAssetId && openingShot.openingImageSource
      ? openingShot.imageAssetId
      : prevLastFrameAssetId ?? openingShot?.imageAssetId
  const timeline = videoTimeline(shots, {
    dictionary: entityStore,
    automaticTiming: true,
  })
  const explicitReferences = collectRollReferences({
    references: videoReferences,
    extraImages: productionImageReferences(roll, {
      nodeIds: roll.shootReferenceNodeIds ?? [],
    }).map((ref) => ({
      assetId: ref.assetId,
      label: ref.label.params ? t(ref.label.key, ref.label.params) : t(ref.label.key),
    })),
  })
  const desiredReferences = explicitReferences.ids.flatMap((assetId, index) =>
    useStoryboardReference && storyboardFrameIds.has(assetId)
      ? []
      : [{ assetId, label: explicitReferences.labels[index]! }],
  )
  const referenceLimit = useStoryboardReference
    ? referenceSlots - 1
    : firstFrameAssetId && capabilities?.supports.mixedReferences
      ? Math.max(0, Math.min(
        capabilities.maxReferenceImages ?? 0,
        (capabilities.maxTotalImages ?? Infinity) - 1,
        (capabilities.maxTotalReferences ?? Infinity) - 1,
        16,
      ))
      : 0
  const allowedReferenceMimeTypes = capabilities?.referenceImageConstraint?.mimeTypes
  const selectedStyle = findArtStyle(artStyles, shootSettings.artStyle)
  const selectedStyleImage = selectedStyle?.referenceImage
  const styleMimeType = selectedStyleImage && artStyleReferenceMimeType(selectedStyleImage)
  const styleReference = referenceLimit > 0 && selectedStyleImage &&
    (!allowedReferenceMimeTypes || (styleMimeType && allowedReferenceMimeTypes.includes(styleMimeType)))
    ? selectedStyleImage
    : undefined
  const styleDescription = styleReference ? styleReferenceDescription(session.getContentLanguage()) : undefined
  const actualReferences = desiredReferences.slice(0, referenceLimit - (styleReference ? 1 : 0))
  const droppedReferences = desiredReferences.length - actualReferences.length
  const referenceMode = rollReferenceMode(roll)
  const promptText = productionShootPromptText(roll)
  const styleName = selectedStyle ? artStyleDisplayName(selectedStyle, i18n.language) : shootSettings.artStyle
  const basePrompt = styleName
    ? t('production.shootPrompt.withStyle', { heading: scene.headingText, duration: durationSec, style: styleName })
    : t('production.shootPrompt.default', { heading: scene.headingText, duration: durationSec })
  const prompt = promptText ? `${basePrompt}\n\n${promptText}` : basePrompt
  const providerLoading = videoGen !== undefined && !videoGen.providersLoaded && !capabilitiesReady
  if (!capabilitiesReady && !providerLoading) missing.push({ key: 'production.nodes.videoUnavailable' })
  if (capabilities && (!capabilities.modes.includes('image_to_video') ||
    (!useStoryboardReference && capabilities.maxFrames === 0) ||
    effectiveResolution === undefined || effectiveAspectRatio === undefined)) {
    missing.push({ key: 'production.prereq.modelUnsupported' })
  }
  const invalidShots = timeline.flatMap((entry, index) =>
    !entry.text.trim() || entry.text.length > 500 ? [index + 1] : [],
  )
  if (invalidShots.length > 0) missing.push({ key: 'production.prereq.shotText', params: { names: invalidShots } })
  if (timeline.length > 24) missing.push({ key: 'production.prereq.shotCount' })
  if (prompt.length > 2500) missing.push({ key: 'production.prereq.promptLength' })

  const brief = {
    ...assembleSceneRollBrief({
      scene,
      characters: videoReferences.characters,
      set: connectedSet,
      settings: shootSettings,
      timeline,
    }),
    references: actualReferences.map((asset) => asset.label),
  }
  const preflightBody = {
    ...(provider ? { provider: provider.id } : {}),
    ...(selectedMode?.model ? { model: selectedMode.model } : {}),
    ...(!selectedMode?.model && selectedMode?.id === 'pro' ? { productionLevel: 'ultra' as const } : {}),
    mode: 'image_to_video',
    prompt,
    brief,
    timeline,
    durationSec,
    ...(effectiveResolution !== undefined ? { resolution: effectiveResolution } : {}),
    ...(effectiveAspectRatio !== undefined ? { aspectRatio: effectiveAspectRatio } : {}),
    ...(firstFrameAssetId ? { firstFrameAssetId } : {}),
    ...(useStoryboardReference ? { storyboardAssetIds: storyboardAssets } : {}),
    referenceImageAssetIds: actualReferences.map((asset) => asset.assetId),
  } satisfies VideoPreflightBody
  const checkPreflight = videoGen?.checkPreflight
  const preflightKey = checkPreflight && missing.length === 0 && capabilitiesReady
    ? JSON.stringify({ body: preflightBody, styleReference, styleDescription })
    : null
  useEffect(() => {
    if (!preflightKey || !checkPreflight) return
    let cancelled = false
    const prepare = async (): Promise<VideoPreflightBody> => {
      const input = JSON.parse(preflightKey) as {
        body: typeof preflightBody
        styleReference?: string
        styleDescription?: string
      }
      const { body } = input
      if (!input.styleReference || !input.styleDescription) return body
      const styleAssetId = await uploadStyleReference(assetStore, input.styleReference)
      return {
        ...body,
        referenceImageAssetIds: [styleAssetId, ...body.referenceImageAssetIds],
        brief: { ...body.brief, references: [input.styleDescription, ...body.brief.references] },
      }
    }
    const timer = window.setTimeout(() => {
      void prepare().then(async (body) => {
        if (cancelled) return
        await checkPreflight(body)
        if (!cancelled) setPreflight({ key: preflightKey, body })
      }).catch((error: unknown) => {
        if (!cancelled) setPreflight({ key: preflightKey, error: error instanceof Error ? error.message : String(error) })
      })
    }, 150)
    return () => {
      window.clearTimeout(timer)
      cancelled = true
    }
  }, [assetStore, checkPreflight, preflightAttempt, preflightKey])
  const currentPreflight = preflightKey !== null && preflight?.key === preflightKey ? preflight : null
  const checking = providerLoading || (preflightKey !== null && currentPreflight === null)
  const preflightError = currentPreflight && 'error' in currentPreflight ? currentPreflight.error : null
  if (preflightError !== null) missing.push({ key: 'production.prereq.assetCheck', params: { message: preflightError } })
  const canShoot = missing.length === 0 && !checking
  const statusNotices: { key: string; params?: Record<string, unknown> }[] =
    droppedReferences > 0 && referenceSlots > 0
      ? [{
          key: useStoryboardReference
            ? 'production.prereq.referenceOverflow'
            : 'production.prereq.referenceOverflowFirstFrame',
          params: { count: droppedReferences },
        }]
      : []
  const statusGroups = [
    { title: t('production.nodes.beforeShooting'), items: missing },
    { title: t('production.nodes.shootNotices'), items: statusNotices },
  ].filter(({ items }) => items.length > 0)

  const selectedVersion =
    video.versions.find((version) => version.videoAssetId === roll.videoSelectedAssetId) ??
    video.versions[0] ??
    null
  useEffect(() => {
    setVideoPlaying(false)
    setVideoPreviewOpen(false)
  }, [selectedVersion?.videoAssetId])
  const rollNameLabel = rollDisplayName(roll, model.index)
  const previewAspectRatio = fixedAspectRatio ?? (effectiveAspectRatio === 'adaptive' ? '16:9' : effectiveAspectRatio ?? '16:9')
  const previewSize = imageSizeForAspectRatio(previewAspectRatio)
  const shootNodeWidth = productionPreviewWidth(previewSize)

  const patchRoll = (patch: Partial<Omit<typeof roll, 'id' | 'episodeId' | 'sceneId'>>) => {
    const latest = session.getProductionRoll(roll.id)
    if (!latest) return
    const updated = { ...latest, ...patch }
    if (updated.artStyle === undefined) delete updated.artStyle
    if (updated.model === undefined) delete updated.model
    if (updated.shootDurationSec === undefined) delete updated.shootDurationSec
    session.upsertProductionRoll(updated)
  }

  const shoot = async () => {
    if (!videoGen || !canShoot || busy || submittingRef.current) return
    submittingRef.current = true
    setShootError(null)
    setShooting(true)
    try {
      const useAgent = referenceMode === 'agent' || effectiveAspectRatio === 'adaptive'
      const setReferences = collectStoryboardReferences(connectedSet, [])
      // 以下 note 是 planner-note 协议串(写入 brief.note 送服务端,随任务
      // 持久化),不是 UI 文案:planner-note.ts 双语识别 zh/en 两种形态,客
      // 户端固定发 zh 形态,故不随界面语言 t() 化(i18n 批次约定:协议串不迁)。
      const capabilityNote = referenceLimit === 0 && desiredReferences.length > 0
        ? '当前模型不支持参考图,已继续生成'
        : undefined
      const missingSetReference =
        referenceMode === 'agent' &&
        connectedSet !== null &&
        setReferences.ids.length === 0
      const planningNote = [
        capabilityNote,
        ...(droppedReferences > 0 && !capabilityNote
          ? ['参考图超出模型上限,已按卡片顺序保留']
          : []),
        ...(missingSetReference ? ['缺少参考图:当前布景没有可用图片'] : []),
      ].filter(Boolean).join(';') || undefined
      const preparedBody = currentPreflight && 'body' in currentPreflight ? currentPreflight.body : preflightBody
      const preparedBrief = preparedBody.brief ?? brief
      const job = await videoGen.createJob({
        ...preparedBody,
        brief: planningNote ? { ...preparedBrief, note: planningNote } : preparedBrief,
        sceneId: scene.sceneId,
        rollId: roll.id,
        ...(shootSettings.artStyle !== undefined
          ? { artStyle: shootSettings.artStyle }
          : {}),
        referenceMode,
        referenceMissingPolicy: 'skip',
        autoReferences: false,
      }, { agent: useAgent })
      if (job.status === 'failed') {
        setShootError({ rollId: roll.id, message: job.error?.message ?? shootFailedTitle })
        return
      }
      if (job.status === 'succeeded' && job.assetIds?.[0]) {
        patchRoll({ videoSelectedAssetId: job.assetIds[0] })
      }
      const jobNoteKind = noteKind(job.request.brief?.note)
      if (capabilityNote) {
        toast.info(t('production.toast.noAppearanceRef'))
      } else if (missingSetReference || jobNoteKind === 'missing-ref' || jobNoteKind === 'stale-asset') {
        toast.info(t('production.toast.noReferences'))
      }
    } catch (error) {
      setShootError({ rollId: roll.id, message: error instanceof Error ? error.message : String(error) })
    } finally {
      submittingRef.current = false
      setShooting(false)
    }
  }

  const statusButtonClass =
    'flex size-5 items-center justify-center rounded-full border border-border/40 bg-background/45 text-muted-foreground backdrop-blur-md outline-none transition-colors hover:bg-muted/55 focus-visible:ring-2 focus-visible:ring-ring/50'
  const statusBadge = busy ? (
    <Tooltip delay={150}>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={t('production.nodes.shooting')}
            data-testid={`flow-shoot-busy-${roll.id}`}
            className={statusButtonClass}
          />
        }
      >
        <Loader2 className="size-3 animate-spin text-primary" />
      </TooltipTrigger>
      <TooltipContent>{t('production.nodes.shooting')}</TooltipContent>
    </Tooltip>
  ) : checking && missing.length === 0 ? (
    <Tooltip delay={150}>
      <TooltipTrigger render={<button type="button" className={statusButtonClass} aria-label={t('production.prereq.checking')} />}>
        <Loader2 className="size-3 animate-spin text-muted-foreground" />
      </TooltipTrigger>
      <TooltipContent>{t('production.prereq.checking')}</TooltipContent>
    </Tooltip>
  ) : statusGroups.length > 0 ? (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={150}
        closeDelay={100}
        render={
          <button
            type="button"
            className={cn(statusButtonClass, 'nodrag h-6 w-auto gap-1 px-2 text-xs font-medium whitespace-nowrap text-foreground')}
            aria-label={
              missing.length > 0
                ? t('production.nodes.missingAria', { count: missing.length })
                : t('production.nodes.noticeAria', { count: statusNotices.length })
            }
            data-testid={`flow-shoot-status-${roll.id}`}
          />
        }
      >
        <WarningCircle className="size-3.5 text-amber-400" weight="fill" />
        {missing.length > 0
          ? t('production.nodes.missingCount', { count: missing.length })
          : t('production.nodes.shootNotices')}
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={8} className="w-64 p-3 text-xs">
        <div data-testid={`flow-shoot-missing-${roll.id}`} className="space-y-3">
          {statusGroups.map(({ title, items }) => (
            <section key={title}>
              <h3 className="mb-1.5 font-medium">{title}</h3>
              <ul className="flex flex-col gap-1.5">
                {items.map((item, index) => {
                  const names = item.params?.names
                  const params = Array.isArray(names)
                    ? {
                        ...item.params,
                        names: names.join(t('production.prereq.nameJoiner')),
                      }
                    : item.params
                  return (
                    <li key={index} className="flex items-start gap-2 text-muted-foreground">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'mt-1.5 size-1.5 shrink-0 rounded-full',
                          MISSING_PREREQ_DOT_CLASS[item.key] ?? 'bg-muted-foreground/60',
                        )}
                      />
                      <span>{params ? t(item.key, params) : t(item.key)}</span>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          {preflightError !== null && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="mt-2"
              onClick={() => {
                setPreflight(null)
                setPreflightAttempt((attempt) => attempt + 1)
              }}
            >
              {t('production.prereq.recheck')}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  ) : selectedVersion !== null && canShoot ? (
    <Tooltip delay={150}>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={t('production.nodes.completed')}
            data-testid={`flow-shoot-completed-${roll.id}`}
            className={statusButtonClass}
          />
        }
      >
        <Check className="size-3 text-emerald-500" />
      </TooltipTrigger>
      <TooltipContent>{t('production.nodes.completed')}</TooltipContent>
    </Tooltip>
  ) : canShoot ? (
    <Tooltip delay={150}>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={t('production.nodes.ready')}
            data-testid={`flow-shoot-ready-${roll.id}`}
            className={statusButtonClass}
          />
        }
      >
        <span className="relative flex size-1.5">
          <span className="absolute inset-0 animate-ping rounded-full bg-emerald-500/40" />
          <span className="relative size-1.5 rounded-full bg-emerald-500" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{t('production.nodes.ready')}</TooltipContent>
    </Tooltip>
  ) : null

  const shootActionLabel = busy
    ? t('production.nodes.shooting')
    : video.versions.length > 0
      ? t('production.nodes.reshoot')
      : t('production.nodes.startShoot')

  const openVideoPreview = () => {
    const player = videoRef.current
    if (player && !player.paused) player.pause()
    setVideoPreviewOpen(true)
  }

  const toolbarActions = (
    <>
      <ShootModeControl
        rollId={roll.id}
        settings={shootSettings}
        provider={provider}
        providers={providers}
        collisionBoundary={flow.canvasElement === null ? undefined : flow.canvasElement}
        onChange={patchRoll}
      />
      {fixedAspectRatio === undefined && <ShootAspectRatioControl
        rollId={roll.id}
        settings={shootSettings}
        provider={provider}
        collisionBoundary={flow.canvasElement === null ? undefined : flow.canvasElement}
        onChange={patchRoll}
      />}
      <ShootResolutionControl
        rollId={roll.id}
        settings={shootSettings}
        provider={provider}
        collisionBoundary={flow.canvasElement === null ? undefined : flow.canvasElement}
        onChange={patchRoll}
      />
      <ShootDurationControl
        rollId={roll.id}
        value={explicitDurationSec}
        automaticValue={defaultDurationSec}
        durationRange={capabilities?.durationRange}
        durationOptions={capabilities?.durationOptions}
        collisionBoundary={flow.canvasElement === null ? undefined : flow.canvasElement}
        onChange={(shootDurationSec) => patchRoll({ shootDurationSec })}
      />
      <span
        role="separator"
        aria-orientation="vertical"
        className="h-5 w-px shrink-0 bg-border/80"
      />
      <Popover>
        <Tooltip delay={150}>
          <TooltipTrigger
            render={
              <PopoverTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t('production.shootSettings.styleHeading')}
                    data-testid={`flow-shoot-style-${roll.id}`}
                    className="size-7 rounded-full [&_svg]:size-[18px]"
                  >
                    <Palette />
                  </Button>
                }
              />
            }
          />
          <TooltipContent>{t('production.shootSettings.styleHeading')}</TooltipContent>
        </Tooltip>
        <PopoverContent
          side="top"
          align="center"
          sideOffset={8}
          className="nowheel flex max-h-(--available-height) w-[48rem] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl p-0 shadow-lg"
        >
          <ShootStyleGrid
            heading={<PopoverTitle>{t('production.shootSettings.styleHeading')}</PopoverTitle>}
            rollId={roll.id}
            settings={shootSettings}
            artStyles={artStyles}
            inherited={roll.artStyle === undefined}
            onChange={patchRoll}
          />
        </PopoverContent>
      </Popover>
      {selectedVersion !== null && (
        <IconTooltipButton
          ref={videoExpandRef}
          label={t('production.nodes.previewVideo')}
          size="icon-sm"
          aria-haspopup="dialog"
          data-testid={`flow-video-expand-${roll.id}`}
          className="size-7 rounded-full [&_svg]:size-[18px]"
          onClick={(event) => {
            event.stopPropagation()
            openVideoPreview()
          }}
        >
          <Expand />
        </IconTooltipButton>
      )}
    </>
  )

  return (
    <>
      <Handle type="target" position={Position.Left} className="opacity-0" />
      <NodeShell
        title={t('production.nodes.shootTitle')}
        tone="shoot"
        testId={`flow-shoot-node-${roll.id}`}
        selected={selected}
        agentReference={{
          type: 'production-node',
          nodeType: 'shoot',
          entityId: roll.id,
          episodeId: scene.episodeId,
          sceneId: scene.sceneId,
          rollId: roll.id,
        }}
        titleMeta={t(rollNameLabel.key, rollNameLabel.params)}
        titleAccessory={video.failedJob && !busy ? (
          <div className="flex items-center gap-1">
            <IconTooltipButton
              label={shootFailedTitle}
              aria-haspopup="dialog"
              className="size-5 rounded-full text-destructive"
              onClick={(event) => {
                event.stopPropagation()
                setShootError({ rollId: roll.id, message: failedJobMessage })
              }}
            >
              <WarningCircle />
            </IconTooltipButton>
            {statusBadge}
          </div>
        ) : statusBadge}
        toolbarActions={toolbarActions}
        toolbarPersistent
        style={{ width: shootNodeWidth }}
        contentClassName="gap-0 p-0"
        floatingBelow={
          video.versions.length > 0 ? (
            <VideoVersionStrip
              rollId={roll.id}
              versions={video.versions}
              selectedVideoAssetId={selectedVersion?.videoAssetId}
              versionUrl={(assetId) => assetStore.url(assetId)}
              onSelect={(videoAssetId) => patchRoll({ videoSelectedAssetId: videoAssetId })}
            />
          ) : undefined
        }
      >
        <div className={cn(nodeInputPortRail, 'gap-3')}>
          {shootInputs.map((input, index) => (
            <NodeInputPort
              key={input.kind}
              testIdPrefix="shoot"
              nodeId="shoot"
              kind={input.kind}
              label={input.label}
              Icon={input.Icon}
              current={input.current}
              total={input.total}
              connected={input.connected}
              revealed={flow.nearNodeId === 'shoot' || flow.connecting}
              rowIndex={index}
              rowCount={shootInputs.length}
            />
          ))}
        </div>
        <div
          data-testid={`flow-shoot-preview-${roll.id}`}
          data-aspect-ratio={previewAspectRatio}
          className={cn(
            'group/preview relative isolate w-full overflow-hidden rounded-[calc(1.5rem-1px)]',
            selectedVersion !== null && 'bg-neutral-950',
          )}
          style={{
            aspectRatio: `${previewSize.width} / ${previewSize.height}`,
          }}
        >
            {selectedVersion !== null && (
              <div
                className="absolute inset-0"
                onDoubleClickCapture={(event) => {
                  event.stopPropagation()
                  openVideoPreview()
                }}
              >
                <video
                  key={selectedVersion.videoAssetId}
                  ref={videoRef}
                  data-testid={`flow-video-${roll.id}`}
                  preload="metadata"
                  playsInline
                  src={assetStore.url(selectedVersion.videoAssetId)}
                  aria-label={t('production.nodes.playVideo')}
                  className="absolute inset-0 size-full cursor-pointer object-contain"
                  onClick={(event) => {
                    if (event.detail > 1) return
                    const player = event.currentTarget
                    if (player.paused) void player.play().catch(() => {})
                    else player.pause()
                  }}
                  onPlay={() => setVideoPlaying(true)}
                  onPause={() => setVideoPlaying(false)}
                  onEnded={() => setVideoPlaying(false)}
                />
                {!videoPlaying && (
                  <NodeMediaAction
                    label={t('production.nodes.playVideo')}
                    testId={`flow-video-play-${roll.id}`}
                    onClick={() => void videoRef.current?.play().catch(() => {})}
                  >
                    <PlayIcon weight="fill" className="size-5 translate-x-0.5" />
                  </NodeMediaAction>
                )}
              </div>
            )}
            {selectedVersion === null && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 pr-14 pb-2.5 pl-3">
                <p className="line-clamp-2 text-[11px] leading-4 text-foreground">
                  {scene.headingText}
                </p>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {durationSec}s · {t(rollNameLabel.key, rollNameLabel.params)}
                </p>
              </div>
            )}
            <ImageGenerationOverlay
              busy={busy}
              status={busy ? t('production.nodes.shooting') : undefined}
              statusTestId={`flow-shoot-progress-${roll.id}`}
              className="z-20"
            />
            <div
              className={cn(
                'nodrag absolute right-2 bottom-2 z-30 transition-[opacity,transform] duration-150 ease-out',
                busy
                  ? 'pointer-events-auto translate-y-0 opacity-100'
                  : 'pointer-events-none translate-y-1 opacity-0 group-hover/flow:pointer-events-auto group-hover/flow:translate-y-0 group-hover/flow:opacity-100 group-focus-within/flow:pointer-events-auto group-focus-within/flow:translate-y-0 group-focus-within/flow:opacity-100',
              )}
            >
              <Tooltip delay={150}>
                <TooltipTrigger render={<span className="inline-flex" />}>
                  <GenerateNodeButton
                    label={shootActionLabel}
                    busy={busy}
                    disabled={busy || !canShoot || !capabilitiesReady}
                    glass={selectedVersion !== null}
                    testId={`flow-shoot-${roll.id}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      void shoot()
                    }}
                  />
                </TooltipTrigger>
                <TooltipContent>
                  {checking ? t('production.prereq.checking') : !capabilitiesReady ? t('production.nodes.videoUnavailable') : shootActionLabel}
                </TooltipContent>
              </Tooltip>
            </div>
        </div>
      </NodeShell>
      <AlertDialog
        open={currentShootError !== null}
        onOpenChange={(open) => {
          if (!open) setShootError(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{shootFailedTitle}</AlertDialogTitle>
            <AlertDialogDescription className="max-h-60 overflow-y-auto break-words">
              {currentShootError?.message}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.close')}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {selectedVersion !== null && (
        <VideoPreviewOverlay
          key={selectedVersion.videoAssetId}
          videoUrl={assetStore.url(selectedVersion.videoAssetId)}
          videoTitle={`${scene.headingText} · ${t(rollNameLabel.key, rollNameLabel.params)} · V${video.versions.length - video.versions.indexOf(selectedVersion)}`}
          open={videoPreviewOpen}
          onOpenChange={setVideoPreviewOpen}
          triggerRef={videoExpandRef}
        />
      )}
    </>
  )
}
