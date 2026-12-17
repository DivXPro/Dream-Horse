import { useContext, useRef, useState } from 'react'
import { Handle, Position, useStore, type Node, type NodeProps } from '@xyflow/react'
import {
  Cube, DownloadSimple, FilmStrip, ImageSquare, MagicWand, PencilSimple, Plus,
  SpeakerHigh, TextT, Trash, UploadSimple, VideoCamera, type Icon,
} from '@phosphor-icons/react'
import type { CanvasCard, ProductionImageNodeId, ProductionTextNodeId } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { ImageGenerationOverlay } from '@/components/ImageGenerationOverlay'
import { IconTooltipButton, IconTooltipLink } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n'
import { errorText, UiError } from '@/i18n/ui-error'
import { cn } from '@/lib/utils'
import { useHashRoute } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { ImageCard } from '../production/ImageFlowNode.js'
import { TextCard } from '../production/TextFlowNode.js'
import { StageCard, VideoCard } from '../production/ProductionAssetNodes.js'
import { FlowSourceHandle } from '../production/NodePorts.js'
import { useFlowCardInteraction } from '../production/flow-context.js'
import { createImageJob } from '../imagegen/api.js'
import { canConnect, canvasNodes, cardSize, editorImage, mediaKind, outputKind, patchCard, patchImage, removeCards, textNode, uploadTypes, type Cards, type CardKind } from './cards.js'
import { GenerationControls, useCanvasJob, type useCanvasModels } from './GenerationControls.js'
import { CanvasWrites } from './writes.js'

export const cardIcons = {
  text: TextT, image: ImageSquare, video: VideoCamera, audio: SpeakerHigh,
  imageGen: MagicWand, videoGen: FilmStrip, imageEdit: PencilSimple, stage: Cube,
} satisfies Record<CardKind, Icon>
export const cardKinds = Object.keys(cardIcons) as CardKind[]

export type FlowCard = Node<{
  card: CanvasCard
  cards: Cards
  models: ReturnType<typeof useCanvasModels>
  shared: ReturnType<typeof canvasNodes>
  canvasElement: HTMLElement | null
  setInpaint(target: { id: ProductionImageNodeId; assetId: string } | null): void
  addImage(fields: Partial<CanvasCard>, source: CanvasCard): void
  edit(card: CanvasCard): void
}, 'card'>

function UploadArea({ card }: { card: CanvasCard }) {
  const { t } = useTranslation()
  const { session, assetStore } = useAppRuntime()
  const input = useRef<HTMLInputElement>(null)
  const track = useContext(CanvasWrites)
  const [busy, setBusy] = useState(false)
  const kind = outputKind(card.kind)
  async function upload(file: File) {
    setBusy(true)
    try {
      const media = mediaKind(file)
      if (media !== kind) throw new UiError('production.media.invalidFileType')
      const { assetId } = await assetStore.upload(file, uploadTypes[media])
      patchCard(session, card.id, { assetId, name: file.name, inputs: [] })
    } catch (error) {
      toast.error(errorText(error, t))
    } finally {
      setBusy(false)
    }
  }
  return (
    <button type="button" aria-label={t('canvas.upload')} disabled={busy}
      className={cn('nodrag nopan flex w-full flex-col items-center justify-center gap-2 bg-muted/40 px-6 text-center text-xs text-muted-foreground hover:bg-muted', kind === 'audio' ? 'h-24' : 'h-52')}
      onClick={() => input.current?.click()}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        const file = event.dataTransfer.files[0]
        if (!busy && file) void track(upload(file))
      }}>
      <UploadSimple className="size-6" weight="light" />
      {busy ? t('common.loading') : t(card.kind === 'imageEdit' ? 'canvas.editHint' : 'canvas.dropHint')}
      <input ref={input} type="file" hidden accept={`${kind}/*`} onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void track(upload(file))
        }} />
    </button>
  )
}

function CanvasImage({ data, selected }: NodeProps<FlowCard>) {
  const { card, shared, models, edit, canvasElement, setInpaint, addImage } = data
  const { session, assetStore, entityStore, imageGen } = useAppRuntime()
  const { inpaintNodeId } = useFlowCardInteraction()
  const track = useContext(CanvasWrites)
  const pollError = useCanvasJob(card)
  const allowPaste = useStore((state) => selected && !state.nodes.some((node) => node.selected && node.id !== card.id))
  const { id } = card
  return <>
    <ImageCard data={{ nodeId: id as ProductionImageNodeId }} selected={selected} allowPaste={allowPaste}
      flow={{ canvasElement, inpaintNodeId, openInpaint: (id, assetId) => setInpaint({ id, assetId }), closeInpaint: () => setInpaint(null),
        openImageEditor: () => edit(card) }}
      entityStore={entityStore} assetStore={assetStore} imageNodes={shared.images} textNodes={shared.texts}
      imageGen={models.images} fallbackAspectRatio="1:1" track={track}
      pending={!!card.jobId} failure={card.error} dismissFailure={() => patchCard(session, id, { error: undefined })}
      onRemove={() => removeCards(session, [id], [])}
      getNode={() => {
        const latest = session.getCanvasCards()
        return latest[id] && editorImage(latest[id], latest)
      }}
      applyPatch={(patch, expected, begin) => patchImage(session, id, patch, expected, begin)}
      onDraftChange={(text) => patchCard(session, id, { text })}
      onSubmit={async (body, expected, result) => {
        if (!imageGen) throw new UiError('canvas.noModel')
        const job = await createImageJob(imageGen.baseUrl, imageGen.dramaId, body, imageGen.fetchFn)
        if (result) {
          addImage({
            id: result.id, name: result.name, text: result.prompt, aspectRatio: result.aspectRatio,
            imageModel: result.modelSelection, jobId: job.id, operationId: expected,
            referenceAssetIds: body.referenceAssetIds,
          }, card)
        } else if (session.getCanvasCards()[id]?.operationId === expected) {
          patchCard(session, id, { jobId: job.id, error: undefined })
        }
      }} />
    {pollError && <p role="status" className="w-80 text-xs text-muted-foreground">{pollError}</p>}
  </>
}

export function CardNode(props: NodeProps<FlowCard>) {
  return <div data-testid={`canvas-card-${props.data.card.kind}`}><CardBody {...props} /></div>
}

function CardBody(props: NodeProps<FlowCard>) {
  const { data: { card, cards, models, shared }, selected } = props
  const { t } = useTranslation()
  const { dramaId, session, assetStore, entityStore } = useAppRuntime()
  const { navigate } = useHashRoute()
  const { id, kind, stageId } = card
  const Icon = cardIcons[kind]
  const url = card.assetId && assetStore.url(card.assetId)
  const label = t(`canvas.${kind}`)
  const name = card.name || label
  if (kind === 'stage') return stageId ? <StageCard dramaId={dramaId} sceneId={stageId} name={name} scout={undefined}
    onOpen={() => navigate({ name: 'stageEditor', sceneId: stageId, canvasOrigin: true, canvasId: dramaId })} /> : null
  if (outputKind(kind) === 'image') return <CanvasImage {...props} />
  if (kind === 'text') return <TextCard nodeId={id as ProductionTextNodeId} selected={selected}
    assetStore={assetStore} entityStore={entityStore} images={shared.images} texts={shared.texts}
    getNode={() => {
      const latest = session.getCanvasCards()
      return latest[id] && textNode(latest[id], latest)
    }}
    onRemove={() => removeCards(session, [id], [])}
    onPatch={(patch) => patchCard(session, id, patch)}
    onDraftChange={(text) => patchCard(session, id, { text })}
    onToggleReference={(reference, connected) => {
      const source = reference.slice(reference.indexOf(':') + 1)
      const latest = session.getCanvasCards()
      const current = latest[id]
      if (!current || (connected && !canConnect(latest, source, id))) return
      patchCard(session, id, { inputs: connected ? [...current.inputs, source] : current.inputs.filter((key) => key !== source) })
    }} />
  if (kind === 'video') return <div className="group/flow relative">
    <VideoCard id={id} name={name} url={url} stageExport={!!cards[card.inputs[0] ?? '']?.stageId}
      empty={<UploadArea card={card} />} />
    <FlowSourceHandle />
  </div>
  const generator = kind === 'videoGen'
  const port = 'z-10! size-4! rounded-full! border-2! border-background! bg-muted-foreground! ring-1 ring-border hover:bg-foreground!'
  return (
    <article className="group relative" style={{ width: cardSize(kind).width }}>
      <div className="mb-1 flex h-7 items-center gap-1.5 px-2 text-xs">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate" title={name}>{name}</span>
        {card.name && <span className="shrink-0 text-[10px] text-muted-foreground">{label}</span>}
        <div className={cn('nodrag nopan ml-auto flex items-center gap-1', !selected && 'opacity-0 group-hover:opacity-100 focus-within:opacity-100')}>
          {url && <IconTooltipLink label={t('canvas.download')} href={url} download={name}
            className="rounded-md p-1 hover:bg-muted"><DownloadSimple className="size-4" /></IconTooltipLink>}
          <IconTooltipButton label={t('common.delete')} onClick={() => removeCards(session, [id], [])}><Trash /></IconTooltipButton>
        </div>
      </div>
      <div className="dl-flow-card relative">
        {generator && (
          <Handle type="target" position={Position.Left} className={port} title={t('canvas.connect')} />
        )}
        <Handle type="source" position={Position.Right}
          className={cn(port, 'flex! items-center justify-center')} title={t('canvas.connect')}>
          <Plus className="pointer-events-none size-2.5 text-background" weight="bold" />
        </Handle>
        <div className="overflow-hidden rounded-[calc(1.5rem-1px)]">
          {!generator && !url ? <UploadArea card={card} /> : (
            <div className="relative grid place-items-center bg-muted/40">
              {!url ? <Icon className="h-44 w-10 text-muted-foreground/50" weight="light" /> :
                kind === 'audio' ? <audio controls aria-label={name} className="nodrag nopan my-5 w-full px-3" src={url} /> :
                <video controls playsInline preload="metadata" aria-label={name}
                  className="nodrag nopan aspect-video w-full bg-black object-contain" src={url} />}
              {card.jobId && <ImageGenerationOverlay busy status={t('production.nodes.generating')} />}
            </div>
          )}
          {generator && <GenerationControls card={card} cards={cards} models={models} />}
        </div>
      </div>
    </article>
  )
}
