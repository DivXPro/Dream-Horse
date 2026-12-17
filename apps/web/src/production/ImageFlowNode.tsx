import { useEffect, useMemo, useRef, useState } from 'react'
import { Handle, Position } from '@xyflow/react'
import {
  CaretDown,
  CaretLeft as ChevronLeft,
  CaretRight as ChevronRight,
  Image as ImageIcon,
  PaintBrush,
  ArrowsOut as Expand,
  Stack,
  UploadSimple as Upload,
} from '@phosphor-icons/react'
import { createId, findArtStyle } from '@dreamloom/script-core'
import type {
  ProductionImageNode,
  ProductionImageNodeId,
  ProductionTextNode,
  ProductionRollId,
} from '@dreamloom/script-core'
import type { AgentNodeReference } from '../agent/prompt-request.js'
import type { CreateImageJobBody, ImageGenProvidersResponse } from '../imagegen/api.js'
import type { RefImageState } from '../imagegen/useImageGenJobs.js'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { NO_SUGGESTIONS } from '@/lib/no-suggestions'
import { syncCanvasWheelScroll } from '@/lib/wheel-scroll'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error.js'
import { Button } from '@/components/ui/button'
import { IconTooltipButton } from '@/components/ui/icon-tooltip'
import { NodeMediaAction } from './NodeMediaAction.js'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ImageArea } from '../components/ImageArea.js'
import { useImageEditReferences } from '../components/ImageEditReferences.js'
import { ImageGenerationOverlay } from '../components/ImageGenerationOverlay.js'
import { ImageGenFailure } from '../components/ImageGenFailure.js'
import { imageSizeForAspectRatio, rollShootSettings } from './reference-config.js'
import {
  patchProductionImageNode,
  productionImageDefaultName,
  productionImageVersions,
} from './image-nodes.js'
import { ImageInpaintCanvas } from './ImageInpaintCanvas.js'
import { GenerateNodeButton } from '../components/GenerateNodeButton.js'
import {
  ImageInpaintControls,
  useImageInpaint,
  type ImageInpaintSubmission,
} from '../components/ImageInpaintControls.js'
import { prepareStyleImageJob } from './style-references.js'
import { STAGE_EXPORT_HANDLE } from './flow-model.js'
import { useProductionFlow, type ProductionFlowContextValue } from './flow-context.js'
import { FlowNodeFrame, titleTextUnits } from './FlowNodeFrame.js'
import { FlowSourceHandle, ReferenceInputPorts, referenceInputTypes } from './NodePorts.js'
import { imageNodeDisplayName, resolveNodeReferences } from './node-references.js'
import { ImageReferenceChip } from './NodeReferenceChip.js'
import { ImageModelControl } from './ImageModelControl.js'
import {
  imageModelCanGenerate,
  imageModelMaxReferences,
  imageModelRequest,
  imageModelSupportsEdit,
  resolveImageModel,
} from '../imagegen/model-selection.js'

type ImageAspectRatio = NonNullable<ProductionImageNode['aspectRatio']>

const IMAGE_ASPECT_RATIOS: readonly ImageAspectRatio[] = ['1:1', '16:9', '9:16', '4:3', '3:4']

function aspectRatioGlyphSize(
  ratio: ImageAspectRatio,
  maxSize: number,
): { width: number; height: number } {
  const [width = 1, height = 1] = ratio.split(':').map(Number)
  const scale = maxSize / Math.max(width, height)
  return {
    width: Math.round(width * scale * 100) / 100,
    height: Math.round(height * scale * 100) / 100,
  }
}

function AspectRatioGlyph({
  ratio,
  className,
}: {
  ratio: ImageAspectRatio
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      data-aspect-ratio-glyph={ratio}
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-[8px] bg-muted/55 p-1.5 text-muted-foreground',
        className,
      )}
    >
      <span
        className="rounded-[2px] bg-current"
        style={aspectRatioGlyphSize(ratio, 12)}
      />
    </span>
  )
}

/** User-owned image: upload or generate from text, with only explicitly selected references. */
export function ImageFlowNode({
  data,
  selected,
}: {
  data: { nodeId: ProductionImageNodeId }
  selected?: boolean | undefined
}) {
  const flow = useProductionFlow()
  const { t } = useTranslation()
  const {
    session,
    entityStore,
    assetStore,
    settings,
    fixedAspectRatio,
    currentRoll,
    imageGen,
    scene,
    removeNode,
  } = flow
  const imageNodes = useMemo(
    () =>
      [...(currentRoll.roll.imageNodes ?? [])].sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      ),
    [currentRoll.roll.imageNodes],
  )
  const textNodes = useMemo(
    () =>
      [...(currentRoll.roll.textNodes ?? [])].sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      ),
    [currentRoll.roll.textNodes],
  )
  const { aspectRatio, artStyle } = rollShootSettings(currentRoll.roll, settings)
  const rollId = currentRoll.roll.id
  const getNode = () => session.getProductionRoll(rollId)?.imageNodes?.find((item) => item.id === data.nodeId)
  const styleReference = findArtStyle(flow.artStyles, artStyle)?.referenceImage
  return <ImageCard data={data} selected={selected} imageNodes={imageNodes} textNodes={textNodes}
    flow={flow} entityStore={entityStore} assetStore={assetStore} imageGen={imageGen}
    imageState={imageGen?.stateForRef(data.nodeId)} fixedAspectRatio={fixedAspectRatio}
    fallbackAspectRatio={aspectRatio && aspectRatio !== 'adaptive' ? aspectRatio : '1:1'}
    rollId={rollId} hasStyleReference={!!styleReference} getNode={getNode}
    agentReference={{
      type: 'production-node', nodeType: 'image', label: t('production.nodes.imageNode'), entityId: data.nodeId,
      episodeId: currentRoll.roll.episodeId, sceneId: scene.sceneId, rollId,
    }}
    onRemove={() => removeNode(`image:${data.nodeId}`)}
    applyPatch={(patch, expected) => {
      const latest = session.getProductionRoll(rollId)
      if (!latest) return
      const next = patchProductionImageNode(latest, data.nodeId, patch, expected)
      if (next) session.upsertProductionRoll(next)
      return next?.imageNodes?.find((item) => item.id === data.nodeId)
    }}
    onSubmit={async (body, expectedOperationId, result) => {
      const latest = session.getProductionRoll(rollId)
      if (!latest || !imageGen) return
      const entityId = result?.id ?? data.nodeId
      if (result) session.upsertProductionRoll({ ...latest, imageNodes: [...(latest.imageNodes ?? []), result] })
      try {
        const job = await imageGen.createJob({
          ...body,
          ...(!result && artStyle !== undefined ? { brief: { artStyle } } : {}),
          binding: { entity: 'productionImage', entityId, rollId, sceneId: scene.sceneId, expectedOperationId },
        }, {
          agent: false,
          prepareBody: result ? undefined : prepareStyleImageJob(assetStore,
            imageModelMaxReferences(resolveImageModel(imageGen.providers, imageGen.defaultProvider, getNode()?.modelSelection)) > 0
              ? styleReference : undefined, session.getContentLanguage()),
        })
        const assetId = job.assetIds?.[0]
        if (job.status === 'failed' && !result) throw new Error(job.error?.message ?? t('script.mentionCard.retryLater'))
        const current = session.getProductionRoll(rollId)
        if (!current || job.status !== 'succeeded' || !assetId) return
        const next = patchProductionImageNode(current, entityId, { imageAssetId: assetId }, expectedOperationId)
        if (next) session.upsertProductionRoll(next)
      } catch (error) {
        const current = session.getProductionRoll(rollId)
        if (current && result) session.upsertProductionRoll({
          ...current, imageNodes: (current.imageNodes ?? []).filter((item) => item.id !== entityId),
        })
        throw error
      }
    }} />
}

export function ImageCard({
  data, selected, flow, entityStore, assetStore, imageNodes, textNodes, imageGen, imageState,
  fixedAspectRatio, fallbackAspectRatio, rollId, hasStyleReference, agentReference, onRemove,
  getNode, applyPatch, onSubmit, track, pending, failure, dismissFailure, onDraftChange, allowPaste,
}: Pick<ProductionFlowContextValue, 'assetStore' | 'entityStore' | 'fixedAspectRatio'> & {
  data: { nodeId: ProductionImageNodeId }
  selected?: boolean | undefined
  flow: Pick<ProductionFlowContextValue, 'inpaintNodeId' | 'openInpaint' | 'closeInpaint' | 'openImageEditor' | 'canvasElement'>
  imageNodes: ProductionImageNode[]
  textNodes: ProductionTextNode[]
  imageGen: ImageGenProvidersResponse | undefined
  imageState?: RefImageState | undefined
  fallbackAspectRatio: ImageAspectRatio
  rollId?: ProductionRollId
  hasStyleReference?: boolean
  agentReference?: AgentNodeReference
  pending?: boolean
  allowPaste?: boolean
  failure?: string | undefined
  dismissFailure?(): void
  onDraftChange?(prompt: string): void
  track?(operation: Promise<void>): Promise<void>
  onRemove(): void
  getNode(): ProductionImageNode | undefined
  applyPatch(patch: Parameters<typeof patchProductionImageNode>[2], expected?: string, beginOperation?: boolean): ProductionImageNode | undefined
  onSubmit(body: CreateImageJobBody, expectedOperationId: string, result?: ProductionImageNode): Promise<void>
}) {
  const { t } = useTranslation()
  const node = imageNodes.find((item) => item.id === data.nodeId)
  const isUploadNode = node?.kind === 'upload'
  const isCompositeNode = node?.kind === 'composite'
  const isGenerationNode = !isUploadNode && !isCompositeNode
  const imageKind = isCompositeNode ? 'composite' : isUploadNode ? 'upload' : 'generate'
  const defaultNameLabel = productionImageDefaultName(imageNodes, data.nodeId)
  const defaultName = defaultNameLabel ? t(defaultNameLabel.key, defaultNameLabel.params) : ''
  const [nameDraft, setNameDraft] = useState(node?.name || defaultName)
  const [editingName, setEditingName] = useState(false)
  const nameDirty = useRef(false)
  const cancelNameRef = useRef(false)
  const nameNodeId = useRef(data.nodeId)
  const [draft, setDraft] = useState(node?.prompt ?? '')
  const draftDirty = useRef(false)
  const draftNodeId = useRef(data.nodeId)
  const [uploading, setUploading] = useState(false)
  const uploadInput = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<(file: File) => void>(() => {})
  const inpaintOpen = !isCompositeNode && flow.inpaintNodeId === data.nodeId
  const inpaint = useImageInpaint(inpaintOpen)
  const [imageCardRatio, setImageCardRatio] = useState<string | null>(null)
  const imagePreviewRef = useRef<React.ComponentRef<typeof ImageArea>>(null)
  const imageJob = imageState?.activeJob
  const [submitting, setSubmitting] = useState(false)
  const busy = uploading || submitting || !!pending || inpaint.submitting || imageJob != null
  const [submissionError, setSubmissionError] = useState<string | null>(null)
  const resolvedModel = resolveImageModel(
    imageGen?.providers ?? [],
    imageGen?.defaultProvider ?? null,
    node?.modelSelection ?? imageGen?.modelDefaults?.generation,
  )
  const inpaintReferences = useImageEditReferences(
    inpaintOpen && node?.imageAssetId ? rollId
      ? { kind: 'production', rollId, nodeId: node.id, assetId: node.imageAssetId }
      : { kind: 'canvas', assetId: node.imageAssetId } : null,
    imageModelMaxReferences(resolvedModel),
    busy,
  )
  const modelReady = imageModelCanGenerate(resolvedModel)
  const modelUnavailable = resolvedModel.explicit && !resolvedModel.available
  const supportsInpaint =
    !isCompositeNode &&
    imageModelSupportsEdit(resolvedModel) &&
    node?.imageAssetId !== undefined
  const maxReferences = imageModelMaxReferences(resolvedModel)
  const referenceAssetIds = node?.referenceAssetIds ?? []
  const sourceIds = node?.referenceNodeIds ?? []
  const sources = resolveNodeReferences(sourceIds, imageNodes, textNodes, entityStore, t)
  const connectedAssetIds = new Set(sources.flatMap((source) => source.assetIds))
  const referenceCount = new Set([...connectedAssetIds, ...referenceAssetIds]).size
  const missingInput = sources.length !== sourceIds.length || sources.some((source) =>
    source.kind === 'text' ? !source.text?.trim() : !source.assetIds.length)
  const inputIssue = rollId || !isGenerationNode ? null
    : missingInput ? t('canvas.missingInput')
    : !modelReady ? t('canvas.noModel')
    : referenceCount > maxReferences ? t('production.nodes.referenceLimit', { count: maxReferences })
    : !referenceCount && !resolvedModel.capabilities?.modes.includes('text_to_image') ? t('canvas.unsupported')
    : null
  const effectivePrompt = [draft.trim(), ...sources.map((source) => source.text?.trim())]
    .filter(Boolean)
    .join('\n\n')
  const removeReferenceNode = (sourceId: string) => {
    if (!node) return
    applyPatch({
      referenceNodeIds: (getNode()?.referenceNodeIds ?? []).filter((id) => id !== sourceId),
    })
  }
  const manualReferences = referenceAssetIds
    .filter((assetId) => !connectedAssetIds.has(assetId))
    .map((assetId) => {
      const source = imageNodes.find((candidate) => candidate.imageAssetId === assetId)
      return {
        key: `asset:${assetId}`,
        assetId,
        label: source ? imageNodeDisplayName(imageNodes, source, t) : t('production.nodes.referenceImage'),
        imageUrl: assetStore.url(assetId),
        typeLabel: t('production.nodes.referenceImage'),
        onRemove: () => toggleReference(assetId),
      }
    })
  const activeReferences = [
    ...sources.flatMap((source) => {
      const firstAsset = source.assetIds[0]
      if (firstAsset === undefined) return []
      return [{
        key: source.sourceId,
        label: source.name,
        typeLabel: t(referenceInputTypes[source.kind].labelKey),
        imageUrl: assetStore.url(firstAsset),
        onRemove: () => removeReferenceNode(source.sourceId),
      }]
    }),
    ...manualReferences,
  ]

  useEffect(() => {
    if (nameNodeId.current !== data.nodeId) {
      nameNodeId.current = data.nodeId
      nameDirty.current = false
      setEditingName(false)
    }
    if (!nameDirty.current) setNameDraft(node?.name || defaultName)
  }, [data.nodeId, defaultName, node?.name])

  useEffect(() => {
    if (draftNodeId.current !== data.nodeId) {
      draftNodeId.current = data.nodeId
      draftDirty.current = false
    }
    if (!draftDirty.current) setDraft(node?.prompt ?? '')
  }, [data.nodeId, node?.prompt])

  useEffect(() => {
    setImageCardRatio(null)
  }, [node?.imageAssetId])

  useEffect(() => {
    if (!isUploadNode || selected !== true || allowPaste === false) return
    const handlePaste = (event: ClipboardEvent) => {
      const target = event.target
      if (
        target instanceof Element &&
        target.closest('input, textarea, [contenteditable="true"]')
      ) {
        return
      }
      const files = [
        ...Array.from(event.clipboardData?.files ?? []),
        ...Array.from(event.clipboardData?.items ?? []).flatMap((item) => {
          if (item.kind !== 'file' || !item.type.startsWith('image/')) return []
          const file = item.getAsFile()
          return file ? [file] : []
        }),
      ]
      const image = files.find((file) => file.type.startsWith('image/'))
      if (!image) return
      event.preventDefault()
      uploadRef.current(image)
    }
    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [isUploadNode, selected, allowPaste])

  if (!node) return null

  const versions = productionImageVersions(node)
  const aspectRatio = fixedAspectRatio ?? node.aspectRatio ?? fallbackAspectRatio
  const currentVersionIndex = Math.max(
    0,
    node.imageAssetId ? versions.indexOf(node.imageAssetId) : 0,
  )

  const run = (operation: Promise<void>) => track ? track(operation) : operation

  const commitName = () => {
    const current = getNode()
    if (!current) return
    const name = nameDraft.trim()
    if ((current.name ?? '') === name) {
      nameDirty.current = false
      setNameDraft(name || defaultName)
      return
    }
    if (applyPatch({ name })) nameDirty.current = false
  }

  const cancelNameEditing = () => {
    cancelNameRef.current = true
    nameDirty.current = false
    setNameDraft(node?.name || defaultName)
    setEditingName(false)
  }

  const updateDraft = (prompt: string) => {
    draftDirty.current = true
    setDraft(prompt)
    onDraftChange?.(prompt)
  }

  const commitPrompt = () => {
    const current = getNode()
    if (!current) return
    if (current.prompt === draft) {
      draftDirty.current = false
      return
    }
    if (applyPatch({ prompt: draft })) draftDirty.current = false
  }

  const toggleReference = (assetId: string) => {
    const current = getNode()
    if (!current) return
    const selected = current.referenceAssetIds ?? []
    const isSelected = selected.includes(assetId)
    if (!isSelected && selected.length >= maxReferences) {
      toast.info(t('production.nodes.referenceLimit', { count: maxReferences }))
      return
    }
    const referenceAssetIds = isSelected
      ? selected.filter((id) => id !== assetId)
      : [...selected, assetId]
    applyPatch({ referenceAssetIds })
  }

  const selectVersion = (assetId: string) => {
    if (busy || assetId === node.imageAssetId) return
    applyPatch({ imageAssetId: assetId })
  }

  const selectAspectRatio = (value: string) => {
    if (busy || !IMAGE_ASPECT_RATIOS.includes(value as ImageAspectRatio)) return
    applyPatch({ aspectRatio: value as ImageAspectRatio })
  }

  const upload = async (file: File) => {
    if (busy) return
    const expectedOperationId = applyPatch({}, undefined, true)?.operationId
    if (expectedOperationId === undefined) return
    setUploading(true)
    try {
      const { assetId } = await assetStore.upload(file, 'production_image')
      applyPatch({ imageAssetId: assetId }, expectedOperationId)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('production.nodes.imageUploadFailed'))
    } finally {
      setUploading(false)
    }
  }
  uploadRef.current = (file) => void run(upload(file))

  const generate = () => run(submitGeneration())
  async function submitGeneration() {
    const prompt = effectivePrompt
    if (!node || !isGenerationNode || !prompt || busy || !imageGen || inputIssue) return
    const touchedNode = applyPatch({ prompt: draft }, undefined, true)
    if (!touchedNode || touchedNode.operationId === undefined) return
    const expectedOperationId = touchedNode.operationId
    const model = resolveImageModel(imageGen.providers, imageGen.defaultProvider, touchedNode.modelSelection ?? imageGen.modelDefaults?.generation)
    if (!imageModelCanGenerate(model)) return
    const referenceLimit = imageModelMaxReferences(model)
    const explicitReferenceAssetIds = [
      ...new Set([
        ...connectedAssetIds,
        ...(touchedNode.referenceAssetIds ?? []),
      ]),
    ].slice(0, Math.max(0, referenceLimit - (hasStyleReference ? 1 : 0)))
    draftDirty.current = false
    setSubmitting(true)
    try {
      await onSubmit({
        ...imageModelRequest(model),
        prompt,
        ...(explicitReferenceAssetIds.length > 0
          ? { mode: 'image_to_image' as const, referenceAssetIds: explicitReferenceAssetIds }
          : { mode: 'text_to_image' as const }),
        size: imageSizeForAspectRatio(aspectRatio),
        targetAssetType: 'production_image',
        refId: node.id,
      }, expectedOperationId)
    } catch (error) {
      setSubmissionError(errorText(error, t))
    } finally {
      setSubmitting(false)
    }
  }

  const exitInpaint = () => flow.closeInpaint(node.id)

  const applyInpaint = async ({ prompt, mask }: ImageInpaintSubmission) => {
    const sourceAssetId = node.imageAssetId
    if (!supportsInpaint || !sourceAssetId || !imageGen) return
    const referenceAssetIds = [sourceAssetId, ...await inpaintReferences.prepare()]
    const maskAssetId = mask ? (await assetStore.upload(mask.blob, 'production_image')).assetId : undefined
    if (!getNode()) return

    const resultNodeId = createId('pimage') as ProductionImageNodeId
    const expectedOperationId = createId('pimageop')
    const now = Date.now()
    const resultNode: ProductionImageNode = {
      id: resultNodeId,
      name: t('production.nodes.inpaintResultName', {
        index: imageNodes.length + 1,
      }),
      kind: 'generate',
      prompt,
      aspectRatio,
      ...(resolvedModel.provider && resolvedModel.modelId
        ? { modelSelection: { provider: resolvedModel.provider.id, model: resolvedModel.modelId } }
        : {}),
      createdAt: now,
      updatedAt: now,
      operationId: expectedOperationId,
    }
    await onSubmit({
        ...imageModelRequest(resolvedModel),
        prompt,
        mode: 'edit',
        referenceAssetIds,
        ...(maskAssetId !== undefined ? { maskAssetId } : {}),
        size: mask ? { width: mask.width, height: mask.height } : imageSizeForAspectRatio(aspectRatio),
        targetAssetType: 'production_image',
        refId: resultNodeId,
    }, expectedOperationId, resultNode)
    exitInpaint()
  }

  const renderReferenceChips = (glass: boolean) =>
    activeReferences.length > 0 ? (
      <div
        className="flex min-h-8 flex-wrap items-center gap-1 px-1 pt-0.5"
        data-testid={`image-reference-chips-${node.id}`}
      >
        {activeReferences.map((reference) => (
          <ImageReferenceChip
            key={reference.key}
            imageUrl={reference.imageUrl}
            name={reference.label}
            typeLabel={reference.typeLabel}
            removeLabel={t('production.nodes.removeReference', { name: reference.label })}
            glass={glass}
            onRemove={reference.onRemove}
          />
        ))}
      </div>
    ) : null

  const renderAspectRatioPicker = () => (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-label={t('production.nodes.imageAspectRatio')}
            title={t('production.nodes.imageAspectRatio')}
            data-testid={`image-aspect-ratio-${node.id}`}
            className="h-7 min-w-14 gap-1.5 rounded-full border border-border/55 bg-background/45 px-2.5 text-[13px] font-medium tabular-nums text-muted-foreground hover:bg-muted! hover:text-foreground!"
          />
        }
      >
        <span>{aspectRatio}</span>
        <CaretDown className="size-3.5 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={8}
        collisionBoundary={flow.canvasElement === null ? undefined : flow.canvasElement}
        collisionPadding={8}
        className="min-w-28"
      >
        <DropdownMenuRadioGroup value={aspectRatio} onValueChange={selectAspectRatio}>
          {IMAGE_ASPECT_RATIOS.map((ratio) => (
            <DropdownMenuRadioItem
              key={ratio}
              value={ratio}
              closeOnClick
              data-testid={`image-aspect-option-${node.id}-${ratio}`}
              className="gap-2 text-xs"
            >
              <AspectRatioGlyph ratio={ratio} className="text-muted-foreground" />
              {ratio}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const toolbarActions =
    isGenerationNode || node.imageAssetId !== undefined ? (
      <>
        {isGenerationNode && (
          <ImageModelControl
            providers={imageGen?.providers ?? []}
            defaultProvider={imageGen?.defaultProvider ?? null}
            selection={node.modelSelection ?? imageGen?.modelDefaults?.generation}
            onChange={(modelSelection) => applyPatch({ modelSelection })}
            disabled={busy}
            collisionBoundary={flow.canvasElement}
            testId={`image-model-${node.id}`}
            className="min-w-0"
          />
        )}
        {isGenerationNode && fixedAspectRatio === undefined && renderAspectRatioPicker()}
        {node.imageAssetId !== undefined && (
          <>
            {isGenerationNode && (
              <span
                role="separator"
                aria-orientation="vertical"
                className="h-5 w-px shrink-0 bg-border/80"
              />
            )}
            <IconTooltipButton
              label={t('media.imageArea.preview')}
              size="icon-sm"
              aria-haspopup="dialog"
              data-testid={`image-preview-${node.id}`}
              className="size-7 rounded-full [&_svg]:size-[18px]"
              onClick={(event) => {
                event.stopPropagation()
                imagePreviewRef.current?.openPreview()
              }}
            >
              <Expand />
            </IconTooltipButton>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t('production.nodes.editImage')}
              title={t('production.nodes.editImage')}
              data-testid={`image-edit-${node.id}`}
              disabled={busy}
              className="size-7 rounded-full [&_svg]:size-[18px]"
              onClick={(event) => {
                event.stopPropagation()
                flow.openImageEditor(node.id)
              }}
            >
              <Stack data-image-action-icon="stack" />
            </Button>
            {!isCompositeNode && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('production.nodes.inpaint')}
                aria-pressed={inpaintOpen}
                title={supportsInpaint
                  ? t('production.nodes.inpaint')
                  : t('production.nodes.inpaintUnsupported')}
                disabled={busy || !supportsInpaint}
                className="size-7 rounded-full aria-pressed:bg-muted aria-pressed:text-foreground [&_svg]:size-[18px]"
                onClick={(event) => {
                  event.stopPropagation()
                  if (node.imageAssetId !== undefined) flow.openInpaint(node.id, node.imageAssetId)
                }}
              >
                <PaintBrush />
              </Button>
            )}
          </>
        )}
      </>
    ) : undefined

  const generateLabel = node.imageAssetId
    ? t('production.nodes.regenerateImage')
    : t('production.nodes.generateImage')
  const renderGenerateControls = (glass: boolean) => (
    <div className="mt-0.5 flex min-h-9 min-w-0 items-center justify-end gap-1 px-0.5">
      {inputIssue && <span role="status" className="min-w-0 px-1 text-xs opacity-80">{inputIssue}</span>}
      <GenerateNodeButton
        label={generateLabel}
        title={inputIssue ?? generateLabel}
        busy={busy}
        disabled={busy || !modelReady || !effectivePrompt || !!inputIssue}
        glass={glass}
        onClick={() => void generate()}
      />
    </div>
  )

  const uploadLabel = t('production.nodes.uploadImage')

  const handleImageLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      setImageCardRatio(`${image.naturalWidth} / ${image.naturalHeight}`)
    }
  }

  const inpaintPanel = inpaintOpen && (
    <ImageInpaintControls
      id={node.id}
      editor={inpaint}
      disabled={busy}
      onCancel={exitInpaint}
      onApply={(submission) => run(applyInpaint(submission))}
      leadingAction={inpaintReferences.action}
      attachments={inpaintReferences.attachments}
    />
  )

  return (
    <FlowNodeFrame
      testId={`flow-image-node-${node.id}`}
      selected={selected}
      onRemove={onRemove}
      {...(!agentReference && { removeLabel: t('common.delete') })}
      toolbarActions={toolbarActions}
      floatingBelow={inpaintPanel}
      agentReference={agentReference}
      title={
        editingName ? (
          <Input
            autoFocus
            aria-label={t('production.nodes.imageName')}
            size={titleTextUnits(nameDraft)}
            value={nameDraft}
            {...NO_SUGGESTIONS}
            className="nodrag -mx-1 h-5 w-auto min-w-0 max-w-64 rounded-md border border-border/80 bg-muted/70! px-1 py-0 text-xs leading-4 font-normal text-foreground shadow-none [field-sizing:content] focus-visible:border-border focus-visible:ring-0 md:text-xs"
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
            aria-label={`${t('production.nodes.imageName')}: ${nameDraft.trim() || defaultName}`}
            data-testid={`image-name-trigger-${node.id}`}
            className="nodrag -mx-1 w-auto min-w-0 max-w-64 cursor-text truncate rounded-md px-1 py-0.5 text-left text-xs leading-4 font-normal text-foreground transition-colors duration-150 hover:bg-muted/75 focus-visible:bg-muted/75 focus-visible:outline-none"
            onDoubleClick={(event) => {
              event.stopPropagation()
              cancelNameRef.current = false
              setEditingName(true)
            }}
          >
            {nameDraft.trim() || defaultName}
          </button>
        )
      }
      titleAccessory={imageGen && (
        <ImageGenFailure
          key={node.id}
          state={imageState}
          title={t('production.nodes.genFailed')}
          fallback={t('script.mentionCard.retryLater')}
          submissionError={submissionError ?? failure ?? null}
          onDismissSubmissionError={() => { setSubmissionError(null); dismissFailure?.() }}
          onRetry={isGenerationNode && !busy && modelReady && effectivePrompt && !inputIssue ? () => void generate() : undefined}
        />
      )}
      titleIcon={
        isCompositeNode ? (
          <Stack
            data-testid={`image-kind-icon-${node.id}`}
            data-image-kind={imageKind}
            data-image-icon="stack"
            className="size-3.5"
          />
        ) : (
          <ImageIcon
            data-testid={`image-kind-icon-${node.id}`}
            data-image-kind={imageKind}
            data-image-icon="image"
            className="size-3.5"
          />
        )
      }
      titleMeta={inpaintOpen ? t('production.nodes.inpaint') : undefined}
      className="group/image w-80"
    >
      {node.sourceStageId && (
        <Handle id={STAGE_EXPORT_HANDLE} type="target" position={Position.Left} isConnectable={false} className="pointer-events-none opacity-0" />
      )}
      {!isUploadNode && (
        <ReferenceInputPorts
          nodeType="image"
          kinds={rollId ? undefined : isCompositeNode ? ['image'] : ['text', 'image']}
          nodeId={node.id}
          sourceIds={sourceIds}
          textCount={textNodes.length}
          imageCount={imageNodes.filter((source) => source.imageAssetId && source.id !== node.id).length}
        />
      )}
      <div className="flex flex-col gap-2">
        <div
          data-testid={`image-card-frame-${node.id}`}
          className="relative w-full rounded-[calc(1.5rem-1px)]"
          style={{ aspectRatio: imageCardRatio ?? '1 / 1' }}
          onDragOver={(event) => {
            if (isUploadNode || (isCompositeNode && !node.imageAssetId)) event.preventDefault()
          }}
          onDrop={(event) => {
            if (!isUploadNode && !(isCompositeNode && !node.imageAssetId)) return
            const file = event.dataTransfer.files[0]
            if (!file?.type.startsWith('image/') || event.dataTransfer.files.length !== 1) return
            event.preventDefault()
            event.stopPropagation()
            uploadRef.current(file)
          }}
        >
          {node.imageAssetId ? (
            <>
              <ImageArea
                ref={imagePreviewRef}
                imageUrl={assetStore.url(node.imageAssetId)}
                alt={t('production.nodes.imageRefAlt')}
                onImageLoad={handleImageLoad}
                showPreviewButton={false}
                previewImages={versions.map((assetId, index) => ({
                  url: assetStore.url(assetId),
                  alt: t('production.nodes.imageVersion', { index: index + 1 }),
                }))}
                className="h-full w-full overflow-hidden rounded-[inherit] bg-muted"
              />
              {isCompositeNode && !busy && (
                <NodeMediaAction
                  label={t('production.nodes.editImage')}
                  testId={`image-edit-center-${node.id}`}
                  onClick={() => flow.openImageEditor(node.id)}
                >
                  <Stack className="size-5" />
                </NodeMediaAction>
              )}
              {inpaintOpen && (
                <ImageInpaintCanvas
                  ref={inpaint.canvasRef}
                  imageUrl={assetStore.url(node.imageAssetId)}
                  brushPercent={inpaint.brushPercent}
                  disabled={busy}
                  onMaskChange={inpaint.setHasMask}
                />
              )}
              {isGenerationNode && !inpaintOpen && (
                <div
                  data-testid={`image-prompt-surface-${node.id}`}
                  className={cn(
                    'nodrag absolute inset-x-2 bottom-2 z-10 transition-[opacity,transform] duration-150 ease-out',
                    busy || modelUnavailable
                      ? 'pointer-events-auto translate-y-0 opacity-100'
                      : 'pointer-events-none translate-y-1 opacity-0 group-hover/image:pointer-events-auto group-hover/image:translate-y-0 group-hover/image:opacity-100 group-focus-within/image:pointer-events-auto group-focus-within/image:translate-y-0 group-focus-within/image:opacity-100',
                  )}
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <div className="group/surface rounded-2xl border border-white/10 bg-neutral-950/20 p-1.5 text-white shadow-[0_12px_40px_-12px_rgba(0,0,0,0.75)] backdrop-blur-xl transition-colors duration-150 ease-out hover:bg-neutral-950/45">
                    <div className="opacity-50 transition-opacity duration-150 ease-out group-hover/surface:opacity-100 group-focus-within/surface:opacity-100">
                      {renderReferenceChips(true)}
                      <Textarea
                        value={draft}
                        disabled={busy}
                        aria-label={t('production.nodes.imagePrompt')}
                        placeholder={t('production.nodes.imagePromptPlaceholder')}
                        className="nodrag nowheel max-h-20 min-h-8 resize-none overflow-y-auto border-0 bg-transparent! px-2.5 py-1.5 text-[13px] leading-5 text-white shadow-none placeholder:text-white/45 focus-visible:border-0 focus-visible:ring-0 disabled:opacity-70"
                        rows={1}
                        onWheelCapture={(event) => syncCanvasWheelScroll(event.currentTarget)}
                        onChange={(event) => updateDraft(event.target.value)}
                        onBlur={commitPrompt}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
                          event.preventDefault()
                          void generate()
                        }}
                      />
                      {renderGenerateControls(true)}
                    </div>
                  </div>
                </div>
              )}
              {versions.length > 1 && !inpaintOpen && (
                <div
                  data-testid={`image-version-strip-${node.id}`}
                  className="nodrag pointer-events-none absolute inset-x-2 top-full z-20 flex justify-center pt-1.5 opacity-0 transition-opacity duration-150 group-hover/image:pointer-events-auto group-hover/image:opacity-100 group-focus-within/image:pointer-events-auto group-focus-within/image:opacity-100"
                >
                  <div className="group/version-strip flex items-center rounded-full border border-border/70 bg-card/55 px-1.5 py-1 text-card-foreground shadow-[0_8px_24px_-10px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-colors duration-150 ease-out hover:bg-card/90">
                    <div
                      data-testid={`image-version-strip-content-${node.id}`}
                      className="flex items-center gap-1 opacity-50 transition-opacity duration-150 ease-out group-hover/version-strip:opacity-100 group-focus-within/version-strip:opacity-100"
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('production.nodes.previousVersion')}
                        disabled={busy || currentVersionIndex <= 0}
                        className="size-5 rounded-full"
                        onClick={() => selectVersion(versions[currentVersionIndex - 1]!)}
                      >
                        <ChevronLeft />
                      </Button>
                      <div className="flex items-center gap-1">
                        {versions.map((assetId, index) => (
                          <button
                            key={assetId}
                            type="button"
                            disabled={busy}
                            aria-label={t('production.nodes.imageVersion', { index: index + 1 })}
                            aria-pressed={assetId === node.imageAssetId}
                            title={t('production.nodes.imageVersion', { index: index + 1 })}
                            className={cn(
                              'size-6 overflow-hidden rounded-lg border border-border/70 transition-[opacity,box-shadow,transform] duration-150 hover:scale-105 disabled:opacity-40',
                              assetId === node.imageAssetId
                                ? 'opacity-100 ring-2 ring-foreground/70 ring-offset-2 ring-offset-card'
                                : 'opacity-55 hover:opacity-100',
                            )}
                            onClick={() => selectVersion(assetId)}
                          >
                            <img
                              src={assetStore.url(assetId)}
                              alt=""
                              className="size-full object-cover"
                            />
                          </button>
                        ))}
                      </div>
                      <span className="px-1 text-[10px] tabular-nums text-muted-foreground">
                        {currentVersionIndex + 1}/{versions.length}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('production.nodes.nextVersion')}
                        disabled={busy || currentVersionIndex >= versions.length - 1}
                        className="size-5 rounded-full"
                        onClick={() => selectVersion(versions[currentVersionIndex + 1]!)}
                      >
                        <ChevronRight />
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div
              data-testid={`image-empty-state-${node.id}`}
              className="relative flex h-full flex-col overflow-hidden bg-transparent"
            >
              <div className="relative z-10 flex min-h-0 flex-1 flex-col">
                {isGenerationNode ? (
                  <>
                    <Textarea
                      data-testid={`image-empty-prompt-${node.id}`}
                      value={draft}
                      disabled={busy}
                      aria-label={t('production.nodes.imagePrompt')}
                      placeholder={t('production.nodes.imagePromptPlaceholder')}
                      className="min-h-24 flex-1 resize-none rounded-none border-0 bg-transparent! px-3 pt-3 pb-4 text-sm leading-6 shadow-none placeholder:text-muted-foreground/55 focus-visible:border-0 focus-visible:ring-0"
                      onChange={(event) => updateDraft(event.target.value)}
                      onBlur={commitPrompt}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
                        event.preventDefault()
                        void generate()
                      }}
                    />
                    <div
                      data-testid={`image-empty-footer-${node.id}`}
                      className="relative z-10 shrink-0 px-2 pb-2"
                    >
                      {renderReferenceChips(false)}
                      <div
                        data-testid={`image-empty-controls-${node.id}`}
                        className={cn(
                          'transition-[opacity,transform] duration-150',
                          !modelUnavailable &&
                            'pointer-events-none translate-y-1 opacity-0 group-hover/image:pointer-events-auto group-hover/image:translate-y-0 group-hover/image:opacity-100 group-focus-within/image:pointer-events-auto group-focus-within/image:translate-y-0 group-focus-within/image:opacity-100',
                        )}
                      >
                        {renderGenerateControls(false)}
                      </div>
                    </div>
                  </>
                ) : (isUploadNode || !rollId) && (
                  <>
                    <div className="flex min-h-24 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                      <span className="flex size-10 items-center justify-center rounded-full border border-border/60 bg-muted/45 text-muted-foreground">
                        <Upload className="size-4" />
                      </span>
                      <p className="text-xs font-medium text-foreground">
                        {t('production.nodes.uploadImageCard')}
                      </p>
                      <p className="max-w-56 text-[11px] leading-4 text-muted-foreground/75">
                        {t('production.nodes.uploadImageHint')}
                      </p>
                    </div>
                    <div
                      data-testid={`image-upload-footer-${node.id}`}
                      className="relative z-10 flex shrink-0 items-center justify-center px-2 pb-2"
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        aria-label={uploadLabel}
                        title={uploadLabel}
                        data-testid={`image-upload-trigger-${node.id}`}
                        className="nodrag h-8 gap-1.5 rounded-full border border-border/70 bg-background/75 px-2.5 text-[11px] text-foreground hover:bg-muted! hover:text-foreground!"
                        onClick={() => uploadInput.current?.click()}
                      >
                        <Upload className="size-3.5" />
                        {uploadLabel}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
          {(isUploadNode || (isCompositeNode && !rollId && !node.imageAssetId)) && (
            <input
              ref={uploadInput}
              type="file"
              accept="image/*"
              disabled={busy}
              data-testid={`image-upload-input-${node.id}`}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) uploadRef.current(file)
              }}
            />
          )}
          <div className="pointer-events-none absolute inset-0 z-10 rounded-[inherit]">
            <ImageGenerationOverlay
              busy={imageJob != null || !!pending || submitting}
              status={imageJob ? t(`generationQueue.status.${imageJob.status}`) :
                pending || submitting ? t('production.nodes.generating') : undefined}
            />
          </div>
        </div>
      </div>
      <FlowSourceHandle />
    </FlowNodeFrame>
  )
}
