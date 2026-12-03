import { useEffect, useMemo, useRef, useState } from 'react'
import { useNodeId, useUpdateNodeInternals } from '@xyflow/react'
import { Image as ImageIcon, Images, LinkSimple, Plus, Trash, X } from '@phosphor-icons/react'
import { createId, type InlineMention, type ProductionShot, type Shot } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n'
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
import { resolveShotSketch, shotSketchNode } from './shot-sketch.js'

const MAX_SHOTS = 24

function ShotCard({ shot, index, rollLabel }: { shot: ProductionShot; index: number; rollLabel: string }) {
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
      <div className="min-w-0 space-y-2">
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
  const full = shots.length >= MAX_SHOTS
  const nodeId = useNodeId()
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    if (nodeId !== null) updateNodeInternals(nodeId)
  }, [nodeId, shots, updateNodeInternals])

  const addShot = () => {
    if (full) return
    session.upsertProductionShot(newProductionShot(Math.max(-1, ...shots.map((shot) => shot.order)) + 1))
  }

  function newProductionShot(order: number, scriptShot?: Shot): ProductionShot {
    return {
      id: createId('pshot') as ProductionShot['id'],
      episodeId: scene.episodeId,
      sceneId: scene.sceneId,
      rollId: roll.id,
      order,
      text: scriptShot?.description ?? '',
      ...(scriptShot?.mentions ? { mentions: scriptShot.mentions } : {}),
      ...(scriptShot?.assetId ? {
        imageAssetId: scriptShot.assetId,
        sketchSource: { kind: 'storyboard' },
        sourceShotId: scriptShot.id,
      } : {}),
      createdAt: Date.now(),
    }
  }

  const importScriptSketches = () => {
    const sceneShots = session.getShotsByScene(scene.sceneId)
    if (!sceneShots.some((shot) => shot.assetId)) {
      toast.info(t('shotSketch.noScriptSketches'))
      return
    }

    const productionShots = session.getProductionShotsByRoll(roll.id)
    const imageNodesForRoll = session.getProductionRoll(roll.id)?.imageNodes ?? []
    const updates: ProductionShot[] = []
    let shotCount = productionShots.length
    let nextOrder = Math.max(-1, ...productionShots.map((shot) => shot.order)) + 1

    for (const [index, scriptShot] of sceneShots.entries()) {
      if (!scriptShot.assetId) continue
      const numberedShot = productionShots[index]
      const productionShot = productionShots.find((shot) => shot.sourceShotId === scriptShot.id)
        ?? (numberedShot?.sourceShotId ? undefined : numberedShot)
      if (!productionShot) {
        if (shotCount >= MAX_SHOTS) continue
        updates.push(newProductionShot(nextOrder, scriptShot))
        nextOrder += 1
        shotCount += 1
        continue
      }

      if (productionShot.imageAssetId || shotSketchNode(productionShot, imageNodesForRoll)) continue
      updates.push({
        ...productionShot,
        imageAssetId: scriptShot.assetId,
        sketchSource: { kind: 'storyboard' },
        sourceShotId: scriptShot.id,
      })
    }

    if (!updates.length) {
      toast.info(t('shotSketch.noImportChanges'))
      return
    }
    session.upsertProductionShots(updates)
    toast.success(t('shotSketch.imported', { count: updates.length }))
  }

  return (
    <>
      <NodeShell
        title={t('shotSketch.title')}
        tone="roll"
        testId={`flow-roll-node-${roll.id}`}
        selected={selected}
        agentReference={{
          type: 'production-node',
          nodeType: 'roll',
          label: rollLabel,
          entityId: roll.id,
          episodeId: scene.episodeId,
          sceneId: scene.sceneId,
          rollId: roll.id,
        }}
        titleAccessory={
          <div className="flex items-center gap-3">
            <span className="max-w-48 truncate text-xs text-muted-foreground">{rollLabel}</span>
            <Button size="xs" className="nodrag" data-testid="flow-add-shot" disabled={full} onClick={addShot}>
              <Plus />
              {t('production.nodes.addShot')}
            </Button>
          </div>
        }
        toolbarActions={
          <Button type="button" variant="accent" size="icon-sm" aria-label={t('shotSketch.importScript')}
            title={t('shotSketch.importScript')} data-testid={`flow-roll-import-sketches-${roll.id}`}
            className="nodrag" onClick={importScriptSketches}>
            <Images />
          </Button>
        }
        contentClassName="px-2 py-1.5"
      >
        <div data-testid={`flow-shot-list-${roll.id}`} className="divide-y divide-border/65">
          {shots.map((shot, shotIndex) => (
            <ShotCard key={shot.id} shot={shot} index={shotIndex + 1} rollLabel={rollLabel} />
          ))}
        </div>
      </NodeShell>
      <FlowSourceHandle />
    </>
  )
}
