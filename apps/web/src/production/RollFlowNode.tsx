import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { arrayMove } from '@dnd-kit/sortable'
import { useNodeId, useUpdateNodeInternals } from '@xyflow/react'
import { Cube, Image as ImageIcon, Images, LinkSimple, Plus, Trash } from '@phosphor-icons/react'
import {
  createId, createProductionShotOpeningImage, productionShotStageOpening, MAX_PRODUCTION_SHOT_REFERENCE_FRAMES, MAX_PRODUCTION_SHOTS_PER_ROLL,
  type InlineMention, type ProductionImageNode, type ProductionShot,
} from '@dreamloom/script-core'
import { Button, destructiveActionClassName } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslation } from '@/i18n'
import { errorText } from '@/i18n/ui-error.js'
import { syncCanvasWheelScroll } from '@/lib/wheel-scroll.js'
import { requestAgentPrompt, type AgentNodeReference } from '../agent/prompt-request.js'
import { ShotDescriptionEditor } from '../components/ShotDescriptionEditor.js'
import { ShotStageReference } from '../components/ShotStageReference.js'
import { ImageAssetPicker } from '../components/ImageEditReferences.js'
import { ImageSourceMenu } from '../components/ImageSourceMenu.js'
import { ImageViewTabs } from '../components/ImageViewTabs.js'
import { useAppRuntime } from '../runtime.js'
import { NodeShell } from './FlowNodeFrame.js'
import { FlowSourceHandle, NodeInputPort, nodeInputPortRail } from './NodePorts.js'
import { useProductionFlow } from './flow-context.js'
import { rollDisplayName, shotReferenceHandleId } from './flow-model.js'
import { imageNodeDisplayName } from './node-references.js'
import { ShotReferenceGallery } from './ShotReferenceGallery.js'
import { resolveShotSketch } from './shot-sketch.js'

function ShotCard({ shot, index }: {
  shot: ProductionShot
  index: number
}) {
  const { session, entityStore, assetStore, currentRoll, nearNodeId, connecting } = useProductionFlow()
  const runtime = useAppRuntime()
  const { t } = useTranslation()
  const [frameSelection, setFrameSelection] = useState<string>()
  const [renderedPickerOpen, setRenderedPickerOpen] = useState(false)
  const [stageReferenceOpen, setStageReferenceOpen] = useState(false)
  const { roll } = currentRoll
  const imageNodes = roll.imageNodes ?? []
  const sketch = resolveShotSketch(shot, imageNodes, session)
  const stageOpening = productionShotStageOpening(shot)
  const frames = sketch.frames
  const selectedFrame = frameSelection && frames.some(({ id }) => id === frameSelection)
    ? frameSelection
    : frames[0]?.id
  const shotNumber = String(index).padStart(2, '0')

  const commitText = (text: string, mentions: InlineMention[]) => {
    const current = session.getProductionShot(shot.id)
    if (current && (current.text !== text || JSON.stringify(current.mentions ?? []) !== JSON.stringify(mentions))) {
      session.upsertProductionShot({ ...current, text, mentions })
    }
  }

  const setOpeningSource = (openingImageSource: NonNullable<ProductionShot['openingImageSource']>) => {
    const current = session.getProductionShot(shot.id)
    if (current && (openingImageSource === 'rendered' || current.stageReferenceAssetId)) {
      session.setShotStageReference(current.id, { openingImageSource })
      setFrameSelection(undefined)
    }
  }

  const applyRenderedImage = (assetId: string) => {
    const current = session.getProductionShot(shot.id)
    if (!current || current.rollId !== roll.id || !session.getProductionRoll(roll.id)) return
    session.upsertProductionShotReferenceImages(roll.id, [createProductionShotOpeningImage(current, assetId)])
    setFrameSelection(undefined)
  }

  const reorderFrames = (frameId: string, targetId: string) => {
    const current = session.getProductionShot(shot.id)
    if (!current || current.rollId !== shot.rollId) return false
    const latestNodes = session.getProductionRoll(roll.id)?.imageNodes ?? []
    const { frames: latestFrames, node: legacyOpeningNode } = resolveShotSketch(current, latestNodes, session)
    const from = latestFrames.findIndex(({ id }) => id === frameId)
    const to = latestFrames.findIndex(({ id }) => id === targetId)
    if (from === to || from < 0 || to < 0) return false
    if (productionShotStageOpening(current) && (from === 0 || to === 0)) return false
    if (current.referenceFrameNodeIds !== undefined) {
      const nodeOrder = current.referenceFrameNodeIds
      const next = arrayMove(nodeOrder, nodeOrder.indexOf(frameId), nodeOrder.indexOf(targetId))
      session.upsertProductionShot({
        ...current,
        referenceFrameNodeIds: next,
      })
    } else if (legacyOpeningNode && (from === 0 || to === 0)) {
      const newNodes: ProductionImageNode[] = []
      const frameIds = arrayMove(latestFrames, from, to).map(({ id, assetId }) => {
        if (id === latestFrames[0]?.id) return legacyOpeningNode.id
        const { nodes: [node] } = createProductionShotOpeningImage(current, assetId)
        newNodes.push(node)
        return node.id
      })
      session.upsertProductionShotReferenceImages(roll.id, [{
        shot: { ...current, rollId: roll.id, referenceFrameNodeIds: frameIds },
        nodes: newNodes,
      }])
      setFrameSelection(frameIds[to])
      return true
    } else {
      const [opening, ...remaining] = arrayMove(latestFrames, from, to).map(({ assetId }) => assetId)
      session.upsertProductionShot({
        ...current,
        ...(opening && (from === 0 || to === 0) ? { imageAssetId: opening } : {}),
        referenceFrameAssetIds: remaining,
      })
    }
    setFrameSelection(frameId)
    return true
  }

  return (
    <div
      data-testid={`flow-shot-${shot.id}`}
      className="relative grid grid-cols-[13.5rem_minmax(0,1fr)] items-start gap-4 rounded-lg border border-transparent px-3 py-2.5 transition-colors hover:border-border/70 hover:bg-muted/20 focus-within:bg-muted/25"
    >
      <div className={`${nodeInputPortRail} mr-3`}>
        <NodeInputPort
          testIdPrefix="shot"
          nodeId={shot.id}
          kind="image"
          handleId={shotReferenceHandleId(shot.id)}
          label={t('production.nodes.imageInput')}
          Icon={ImageIcon}
          current={sketch.nodeIds.length}
          total={MAX_PRODUCTION_SHOT_REFERENCE_FRAMES}
          connected={sketch.nodeIds.length > 0}
          revealed={nearNodeId === 'roll' || connecting}
        />
      </div>
      <div data-testid={`flow-shot-image-${shot.id}`}>
        <div className="relative">
          {shot.stageReferenceAssetId && (
            <ImageViewTabs
              value={stageOpening ? 'stage' : 'rendered'}
              label={t('storyboard.card.openingImageSource')}
              options={[
                { value: 'rendered', label: t('storyboard.card.renderedImage') },
                { value: 'stage', label: t('storyboard.card.stageReference') },
              ]}
              onChange={setOpeningSource}
            />
          )}
          {selectedFrame ? (
            <ShotReferenceGallery
              frames={frames}
              selected={selectedFrame}
              lockedOpening={!!stageOpening}
              assetUrl={(assetId) => assetStore.url(assetId)}
              alt={stageOpening && selectedFrame === frames[0]?.id ? t('storyboard.card.stageReference') : t('production.nodes.shotImageAlt', { index })}
              onSelect={setFrameSelection}
              onReorder={reorderFrames}
            />
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/15 px-3 text-center text-xs text-muted-foreground">
              <ImageIcon className="size-6" aria-hidden />
              {t('shotSketch.connectFrames')}
            </div>
          )}
        </div>
        <div className="nodrag mt-2 flex items-center gap-1">
          <ImageSourceMenu
            trigger={<Button variant="outline" size="icon-sm" className="overflow-hidden" aria-label={t('storyboard.table.headers.image')}>
              {sketch.assetId ? <img src={assetStore.url(sketch.assetId)} alt="" className="size-full object-cover" draggable={false} /> : <ImageIcon />}
            </Button>}
            tooltip={t('storyboard.table.headers.image')}
            onSelectResources={() => setRenderedPickerOpen(true)}
            onSelectFiles={([file]) => {
              if (file) void assetStore.upload(file, 'production_image').then(({ assetId }) => applyRenderedImage(assetId))
                .catch((error: unknown) => toast.error(errorText(error, t)))
            }}
          >
            <DropdownMenuItem onClick={() => setStageReferenceOpen(true)}>
              <Cube aria-hidden />
              {t('storyboard.card.stageReference')}
            </DropdownMenuItem>
          </ImageSourceMenu>
        </div>
        <ShotStageReference
          assetId={shot.stageReferenceAssetId}
          open={stageReferenceOpen}
          onOpenChange={setStageReferenceOpen}
          onChange={(assetId) => {
            session.setShotStageReference(shot.id, {
              stageReferenceAssetId: assetId ?? null,
              ...(assetId && !sketch.assetId ? { openingImageSource: 'stage' } : {}),
            })
            setFrameSelection(undefined)
          }}
        />
        {renderedPickerOpen && (
          <ImageAssetPicker
            runtime={runtime}
            target={{ kind: 'production-shot', rollId: roll.id, sceneId: shot.sceneId, sourceShotId: shot.sourceShotId, assetId: sketch.assetId ?? '' }}
            contextLabel={t('storyboard.card.chooseRenderedImage')}
            mode="rendered"
            references={[]}
            limit={1}
            onConfirm={([image]) => {
              if (image) applyRenderedImage(image.assetId)
              setRenderedPickerOpen(false)
            }}
            onClose={() => setRenderedPickerOpen(false)}
          />
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-2 self-stretch">
        <div className="flex min-h-7 items-center gap-2.5">
          <span
            aria-label={t('production.nodes.shotNumber', { index })}
            data-testid={`flow-shot-number-${shot.id}`}
            className="shrink-0 text-base font-semibold tabular-nums"
          >
            {shotNumber}
          </span>
          <span className="h-4 w-px shrink-0 bg-border" aria-hidden />
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {!stageOpening && sketch.node && <LinkSimple className="size-3.5 shrink-0" aria-hidden />}
            <span className="min-w-0 truncate">
              {stageOpening ? t('storyboard.card.stageReference') : t(`shotSketch.${sketch.kind}`)}
              {!stageOpening && sketch.node && sketch.assetId && ` · ${imageNodeDisplayName(imageNodes, sketch.node, t)}`}
            </span>
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('production.nodes.deleteShot', { index })}
              title={t('production.nodes.deleteShot', { index })}
              className={`nodrag ${destructiveActionClassName}`}
              data-testid={`flow-shot-remove-${shot.id}`}
              onClick={() => session.deleteProductionShot(shot.id)}
            >
              <Trash />
            </Button>
          </div>
        </div>
        <div
          className="nodrag nowheel flow-shot-editor max-h-28 overflow-y-auto overscroll-contain rounded-md px-1.5 py-1"
          onWheelCapture={(event) => syncCanvasWheelScroll(event.currentTarget)}
        >
          <ShotDescriptionEditor description={shot.text} mentions={shot.mentions ?? []} dictionary={entityStore} onCommit={commitText} />
        </div>
      </div>
    </div>
  )
}

export function RollFlowNode({ selected }: { selected?: boolean | undefined }) {
  const { session, scene, currentRoll } = useProductionFlow()
  const { t } = useTranslation()
  const { roll, shots } = currentRoll
  const rollName = rollDisplayName(roll, currentRoll.index)
  const rollLabel = t(rollName.key, rollName.params)
  const full = shots.length >= MAX_PRODUCTION_SHOTS_PER_ROLL
  const agentReference: AgentNodeReference = {
    type: 'production-node',
    nodeType: 'roll',
    label: rollLabel,
    entityId: roll.id,
    episodeId: scene.episodeId,
    sceneId: scene.sceneId,
    rollId: roll.id,
  }
  const nodeId = useNodeId()
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    if (nodeId !== null) updateNodeInternals(nodeId)
  }, [nodeId, shots, updateNodeInternals])

  const addShot = (afterShotId?: ProductionShot['id']) => {
    if (!session.getProductionRoll(roll.id)) return
    const currentShots = session.getProductionShotsByRoll(roll.id)
    const legacyShots = shots.flatMap((shot) => {
      if (shot.rollId === roll.id) return []
      const current = session.getProductionShot(shot.id)
      return current && (!current.rollId || !session.getProductionRoll(current.rollId)) ? [current] : []
    })
    currentShots.push(...legacyShots)
    if (currentShots.length >= MAX_PRODUCTION_SHOTS_PER_ROLL) return
    const afterIndex = afterShotId === undefined
      ? currentShots.length - 1
      : currentShots.findIndex((shot) => shot.id === afterShotId)
    if (afterShotId !== undefined && afterIndex === -1) return
    const newShot: ProductionShot = {
      id: createId('pshot') as ProductionShot['id'],
      episodeId: scene.episodeId,
      sceneId: scene.sceneId,
      rollId: roll.id,
      order: (currentShots.at(-1)?.order ?? -1) + 1,
      text: '',
      createdAt: Date.now(),
    }
    if (afterIndex === currentShots.length - 1 && legacyShots.length === 0) {
      session.upsertProductionShot(newShot)
      return
    }
    currentShots.splice(afterIndex + 1, 0, newShot)
    session.upsertProductionShots(currentShots.flatMap((shot, order) =>
      shot.id === newShot.id || shot.order !== order || shot.rollId !== roll.id
        ? [{ ...shot, order, rollId: roll.id }]
        : [],
    ))
  }

  return (
    <>
      <NodeShell
        title={t('shotSketch.title')}
        tone="roll"
        testId={`flow-roll-node-${roll.id}`}
        selected={selected}
        agentReference={agentReference}
        titleAccessory={<span className="max-w-48 truncate text-xs text-muted-foreground">{rollLabel}</span>}
        toolbarActions={
          <Button type="button" variant="accent" size="icon-sm" aria-label={t('shotSketch.importScript')}
              title={t('shotSketch.importScript')} data-testid={`flow-roll-import-sketches-${roll.id}`}
              className="nodrag" onClick={() => requestAgentPrompt({
                text: t('shotSketch.importPrompt'),
                references: [agentReference],
              })}>
              <Images />
          </Button>
        }
        contentClassName="px-2 py-1.5"
      >
        <div data-testid={`flow-shot-list-${roll.id}`} className="divide-y divide-border/65">
          {shots.length === 0 && (
            <Button type="button" variant="outline" className="nodrag h-32 w-full flex-col gap-2 rounded-lg border-dashed bg-muted/15 text-muted-foreground"
              onClick={() => addShot()}>
              <Plus className="size-6" />
              {t('production.nodes.addShot')}
            </Button>
          )}
          {shots.map((shot, shotIndex) => (
            <ShotCard key={shot.id} shot={shot} index={shotIndex + 1} />
          ))}
          {shots.length > 0 && (
            <Button type="button" variant="ghost" className="nodrag h-9 w-full rounded-lg border border-dashed border-border text-xs text-muted-foreground hover:text-foreground"
              data-testid="flow-add-shot-footer" disabled={full} onClick={() => addShot()}>
              <Plus />
              {t('production.nodes.addShot')}
            </Button>
          )}
        </div>
      </NodeShell>
      <FlowSourceHandle />
    </>
  )
}
