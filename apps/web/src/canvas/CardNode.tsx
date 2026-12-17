import { useContext, useRef, useState } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import {
  ArrowUpRight, Cube, DownloadSimple, FilmStrip, ImageSquare, MagicWand, PencilSimple, Plus,
  SpeakerHigh, TextT, Trash, UploadSimple, VideoCamera, type Icon,
} from '@phosphor-icons/react'
import type { CanvasCard } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { ImageGenerationOverlay } from '@/components/ImageGenerationOverlay'
import { IconTooltipButton, IconTooltipLink } from '@/components/ui/icon-tooltip'
import { useTranslation } from '@/i18n'
import { errorText, UiError } from '@/i18n/ui-error'
import { cn } from '@/lib/utils'
import { buildHash } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { StageCoverImage } from '../stage/StageCoverImage.js'
import { cardAsset, cardSize, mediaKind, outputKind, patchCard, removeCards, uploadTypes, type Cards, type CardKind } from './cards.js'
import { GenerationControls, type useCanvasModels } from './GenerationControls.js'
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

export function CardNode({ data: { card, cards, models, edit }, selected }: NodeProps<FlowCard>) {
  const { t } = useTranslation()
  const { dramaId, session, assetStore } = useAppRuntime()
  const { id, kind, stageId } = card
  const Icon = cardIcons[kind]
  const output = outputKind(kind)
  const asset = cardAsset(card, cards)
  const url = asset && assetStore.url(asset)
  const label = t(`canvas.${kind}`)
  const name = card.name || label
  const generator = kind === 'imageGen' || kind === 'videoGen'
  const editable = kind === 'imageEdit'
  const port = 'z-10! size-4! rounded-full! border-2! border-background! bg-muted-foreground! ring-1 ring-border hover:bg-foreground!'
  return (
    <article className="group relative" data-testid={`canvas-card-${kind}`} style={{ width: cardSize(kind).width }}>
      <div className="mb-1 flex h-7 items-center gap-1.5 px-2 text-xs">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate" title={name}>{name}</span>
        {card.name && <span className="shrink-0 text-[10px] text-muted-foreground">{label}</span>}
        <div className={cn('nodrag nopan ml-auto flex items-center gap-1', !selected && 'opacity-0 group-hover:opacity-100 focus-within:opacity-100')}>
          {url && output === 'image' && (
            <IconTooltipButton label={t('production.nodes.editImage')} onClick={() => edit(card)}><PencilSimple /></IconTooltipButton>
          )}
          {url && <IconTooltipLink label={t('canvas.download')} href={url} download={name}
            className="rounded-md p-1 hover:bg-muted"><DownloadSimple className="size-4" /></IconTooltipLink>}
          <IconTooltipButton label={t('common.delete')} onClick={() => removeCards(session, [id], [])}><Trash /></IconTooltipButton>
        </div>
      </div>
      <div className="dl-flow-card relative">
        {(generator || editable || !!card.inputs.length) && (
          <Handle type="target" position={Position.Left} className={port} isConnectableStart={generator || editable}
            isConnectableEnd={generator || editable} title={t('canvas.connect')} />
        )}
        <Handle type="source" position={Position.Right} isConnectable={kind !== 'stage'}
          className={cn(port, 'flex! items-center justify-center', kind === 'stage' && 'opacity-0')} title={t('canvas.connect')}>
          <Plus className="pointer-events-none size-2.5 text-background" weight="bold" />
        </Handle>
        <div className="overflow-hidden rounded-[calc(1.5rem-1px)]">
          {kind === 'text' ? (
            <textarea className="nodrag nopan nowheel block h-48 w-full resize-none bg-transparent p-5 text-sm leading-relaxed outline-none"
              aria-label={label} placeholder={t('production.nodes.textPlaceholder')} value={card.text ?? ''}
              onChange={(event) => patchCard(session, id, { text: event.target.value })} />
          ) : stageId ? (
            <button type="button" className="nodrag nopan relative block aspect-video w-full bg-muted/30"
              aria-label={t('production.media.openStage', { name })}
              onClick={() => { location.hash = buildHash({ name: 'stageEditor', sceneId: stageId, canvasOrigin: true }) }}>
              <StageCoverImage dramaId={dramaId} sceneId={stageId} className="absolute inset-0 size-full object-cover">
                <img src="/production/studio-scene.svg" alt="" draggable={false} className="size-full object-contain p-4 opacity-70" />
              </StageCoverImage>
              <ArrowUpRight className="absolute right-3 bottom-3 size-8 rounded-full bg-background p-1.5 shadow" />
            </button>
          ) : !generator && !url ? <UploadArea card={card} /> : (
            <div className="relative grid place-items-center bg-muted/40">
              {!url ? <Icon className="h-44 w-10 text-muted-foreground/50" weight="light" /> :
                output === 'audio' ? <audio controls aria-label={name} className="nodrag nopan my-5 w-full px-3" src={url} /> :
                output === 'video' ? <video controls playsInline preload="metadata" aria-label={name}
                  className="nodrag nopan aspect-video w-full bg-black object-contain" src={url} /> :
                <img alt={name} draggable={false} className={cn('w-full object-contain', generator ? 'h-44' : 'max-h-60')} src={url} />}
              {editable && url && (
                <IconTooltipButton label={t('canvas.imageEdit')} onClick={() => edit(card)}
                  className="nodrag nopan absolute right-3 bottom-3 size-8 rounded-full bg-background shadow"><PencilSimple /></IconTooltipButton>
              )}
              {card.jobId && <ImageGenerationOverlay busy status={t('production.nodes.generating')} />}
            </div>
          )}
          {generator && <GenerationControls card={card} cards={cards} models={models} />}
        </div>
      </div>
    </article>
  )
}
