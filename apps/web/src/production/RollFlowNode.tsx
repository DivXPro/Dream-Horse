import { useEffect, useMemo, useRef, useState } from 'react'
import { useNodeId, useUpdateNodeInternals } from '@xyflow/react'
import { Image as ImageIcon, Images, LinkSimple, Plus, Trash, X } from '@phosphor-icons/react'
import { createId, MAX_PRODUCTION_SHOTS_PER_ROLL, type InlineMention, type ProductionShot } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n'
import { requestAgentPrompt, type AgentNodeReference } from '../agent/prompt-request.js'
import { ImageArea } from '../components/ImageArea.js'
import { ImageAssetPicker } from '../components/ImageEditReferences.js'
import { ShotDescriptionEditor } from '../components/ShotDescriptionEditor.js'
import type { ImageReferenceTarget, ReferenceSelection } from '../imagegen/reference-catalog.js'
import { useAppRuntime } from '../runtime.js'
import { NodeShell } from './FlowNodeFrame.js'
import { FlowSourceHandle, NodeInputPort, nodeInputPortRail } from './NodePorts.js'
import { useProductionFlow } from './flow-context.js'
import { rollDisplayName, shotReferenceHandleId } from './flow-model.js'
import { imageNodeDisplayName } from './node-references.js'
import { resolveShotSketch } from './shot-sketch.js'

function ShotCard({ shot, index, rollLabel, canAddShot, onAddAfter }: {
  shot: ProductionShot
  index: number
  rollLabel: string
  canAddShot: boolean
  onAddAfter: (shotId: ProductionShot['id']) => void
}) {
  const runtime = useAppRuntime()
  const { session, entityStore, assetStore, currentRoll, nearNodeId, connecting } = useProductionFlow()
  const { t } = useTranslation()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const uploadPending = useRef(false)
  const { roll } = currentRoll
  const imageNodes = roll.imageNodes ?? []
  const sketch = resolveShotSketch(shot, imageNodes, session)
  const target = useMemo<ImageReferenceTarget>(() => ({
    kind: 'production-shot',
    assetId: '',
    rollId: roll.id,
    sceneId: shot.sceneId,
    sourceShotId: shot.sourceShotId,
  }), [roll.id, shot.sceneId, shot.sourceShotId])
  const shotNumber = String(index).padStart(2, '0')

  const commitText = (text: string, mentions: InlineMention[]) => {
    const current = session.getProductionShot(shot.id)
    if (current && (current.text !== text || JSON.stringify(current.mentions ?? []) !== JSON.stringify(mentions))) {
      session.upsertProductionShot({ ...current, text, mentions })
    }
  }

  const confirmSketch = async ([selection]: ReferenceSelection[]) => {
    if (!selection || uploadPending.current) return
    if (selection.kind === 'file') {
      uploadPending.current = true
      setConfirming(true)
    }
    try {
      const assetId = selection.kind === 'asset'
        ? selection.image.assetId
        : (await assetStore.upload(selection.file, 'production_image')).assetId
      const current = session.getProductionShot(shot.id)
      if (!current || current.rollId !== shot.rollId) {
        setPickerOpen(false)
        return
      }
      const selectedNode = selection.kind === 'asset' ? selection.image.productionNode : undefined
      const node = selectedNode?.rollId === roll.id
        ? session.getProductionRoll(roll.id)?.imageNodes?.find((item) =>
          item.id === selectedNode.nodeId && item.imageAssetId === assetId)
        : undefined
      const kind = selection.kind === 'asset' && selection.image.source === 'storyboard'
        ? 'storyboard'
        : selection.kind === 'asset' && selection.image.source === 'production' ? 'production' : 'resource'
      session.upsertProductionShot({
        ...current,
        imageAssetId: assetId,
        sketchSource: node ? { kind: 'canvas', nodeId: node.id } : { kind },
      })
      setPickerOpen(false)
    } catch {
      toast.error(t('common.error'))
    } finally {
      uploadPending.current = false
      setConfirming(false)
    }
  }

  const clearSketch = () => {
    const current = session.getProductionShot(shot.id)
    if (current) {
      const { imageAssetId: _assetId, ...rest } = current
      session.upsertProductionShot({ ...rest, sketchSource: { kind: 'empty' } })
    }
  }

  return (
    <div
      data-testid={`flow-shot-${shot.id}`}
      className="relative grid grid-cols-[13.5rem_minmax(0,1fr)] items-start gap-4 rounded-lg border border-transparent px-3 py-2.5 transition-colors hover:border-border/70 hover:bg-muted/20 focus-within:border-primary/60 focus-within:bg-muted/25"
    >
      <div className={`${nodeInputPortRail} mr-3`}>
        <NodeInputPort
          testIdPrefix="shot"
          nodeId={shot.id}
          kind="image"
          handleId={shotReferenceHandleId(shot.id)}
          label={t('production.nodes.imageInput')}
          Icon={ImageIcon}
          current={sketch.node ? 1 : 0}
          total={1}
          connected={sketch.node !== undefined}
          revealed={nearNodeId === 'roll' || connecting}
        />
      </div>
      <div data-testid={`flow-shot-image-${shot.id}`}>
        {sketch.assetId ? (
          <ImageArea
            imageUrl={assetStore.url(sketch.assetId)}
            alt={t('production.nodes.shotImageAlt', { index })}
            className="aspect-video w-full overflow-hidden rounded-md border border-border/70 bg-muted/40 [&>img]:object-contain"
          />
        ) : (
          <button
            type="button"
            className="nodrag flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/15 text-xs text-muted-foreground outline-none hover:border-primary/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setPickerOpen(true)}
          >
            <ImageIcon className="size-6" aria-hidden />
            {t('shotSketch.choose')}
          </button>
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
            {sketch.node && <LinkSimple className="size-3.5 shrink-0" aria-hidden />}
            <span className="min-w-0 truncate">
              {t(`shotSketch.${sketch.kind}`)}
              {sketch.node && sketch.assetId && ` · ${imageNodeDisplayName(imageNodes, sketch.node, t)}`}
            </span>
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {(sketch.assetId || sketch.node) && (
              <>
                <Button variant="outline" size="xs" className="nodrag" onClick={() => setPickerOpen(true)}>
                  {t('shotSketch.replace')}
                </Button>
                <Button variant="ghost" size="icon-xs" className="nodrag text-muted-foreground"
                  title={t('shotSketch.clear')} aria-label={t('shotSketch.clear')} onClick={clearSketch}>
                  <X />
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('production.nodes.deleteShot', { index })}
              title={t('production.nodes.deleteShot', { index })}
              className="nodrag text-muted-foreground hover:text-destructive"
              data-testid={`flow-shot-remove-${shot.id}`}
              onClick={() => session.deleteProductionShot(shot.id)}
            >
              <Trash />
            </Button>
          </div>
        </div>
        <div className="nodrag nowheel flow-shot-editor max-h-28 overflow-y-auto overscroll-contain rounded-md px-1.5 py-1">
          <ShotDescriptionEditor description={shot.text} mentions={shot.mentions ?? []} dictionary={entityStore} onCommit={commitText} />
        </div>
        <Button type="button" variant="ghost" size="xs" className="nodrag mt-auto self-end text-muted-foreground"
          disabled={!canAddShot} onClick={() => onAddAfter(shot.id)}>
          <Plus />
          {t('production.nodes.addShot')}
        </Button>
      </div>
      {pickerOpen && (
        <ImageAssetPicker
          runtime={runtime}
          target={target}
          contextLabel={`${rollLabel} · ${t('production.nodes.shotNumber', { index: shotNumber })}`}
          references={[]}
          limit={1}
          mode="sketch"
          confirming={confirming}
          onConfirm={(items) => { void confirmSketch(items) }}
          onClose={() => setPickerOpen(false)}
        />
      )}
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
          <>
            <Button type="button" variant="ghost" size="icon-sm" className="nodrag rounded-full"
              aria-label={t('production.nodes.addShot')} title={t('production.nodes.addShot')}
              data-testid="flow-add-shot" disabled={full} onClick={() => addShot()}>
              <Plus />
            </Button>
            <Button type="button" variant="accent" size="icon-sm" aria-label={t('shotSketch.importScript')}
              title={t('shotSketch.importScript')} data-testid={`flow-roll-import-sketches-${roll.id}`}
              className="nodrag" onClick={() => requestAgentPrompt({
                text: t('shotSketch.importPrompt'),
                references: [agentReference],
              })}>
              <Images />
            </Button>
          </>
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
            <ShotCard key={shot.id} shot={shot} index={shotIndex + 1} rollLabel={rollLabel}
              canAddShot={!full} onAddAfter={addShot} />
          ))}
        </div>
      </NodeShell>
      <FlowSourceHandle />
    </>
  )
}
