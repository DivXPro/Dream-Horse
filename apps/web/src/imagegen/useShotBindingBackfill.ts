import { useEffect, useRef } from 'react'
import { createProductionShotOpeningImage, productionShotImageState } from '@dreamloom/script-core'
import type { ProductionImageNodeId, ProductionRollId, ProductionShotId, ShotId, DramaSession } from '@dreamloom/script-core'
import { patchProductionImageNode } from '../production/image-nodes.js'
import type { EntityImageBinding, ImageGenJobDto } from './api.js'

export function applyShotImageBinding(
  session: DramaSession,
  binding: Extract<EntityImageBinding, { entity: 'shot' }>,
  assetId: string,
): void {
  const shot = session.getShot(binding.entityId as ShotId)
  if (!shot || shot.sceneId !== binding.sceneId || shot.assetId === assetId) return
  if (binding.expectedAssetId !== undefined && shot.assetId !== binding.expectedAssetId) return
  if (binding.expectedStageReferenceAssetId !== undefined && (shot.stageReferenceAssetId ?? null) !== binding.expectedStageReferenceAssetId) return
  session.upsertShot({ ...shot, assetId })
}

/** Apply the newest completed CRDT binding per target from the workspace snapshot. */
export function useShotBindingBackfill(session: DramaSession, jobs: readonly ImageGenJobDto[]): void {
  const applied = useRef(new Map<string, Pick<ImageGenJobDto, 'id' | 'createdAt'>>())
  useEffect(() => {
    applied.current.clear()
  }, [session])

  useEffect(() => {
    const seen = new Set<string>()
    for (const job of jobs) {
      const binding = job.request?.binding
      if (job.status !== 'succeeded') continue
      const assetId = job.assetIds?.[0]
      if (!assetId || (binding?.entity !== 'productionImage' && binding?.entity !== 'productionShot' && binding?.entity !== 'shot')) continue
      const key = `${binding.entity}:${binding.entityId}`
      if (seen.has(key)) continue
      seen.add(key)
      const previous = applied.current.get(key)
      if (previous && (previous.id === job.id || previous.createdAt > job.createdAt)) continue

      if (binding.entity === 'productionImage') {
        const roll = session.getProductionRoll(binding.rollId as ProductionRollId)
        const current = roll?.imageNodes?.find((node) => node.id === binding.entityId)
        if (!roll || !current) continue
        applied.current.set(key, { id: job.id, createdAt: job.createdAt })
        if (current.imageAssetId === assetId) continue
        const nextRoll = patchProductionImageNode(
          roll,
          binding.entityId as ProductionImageNodeId,
          { imageAssetId: assetId },
          binding.expectedOperationId,
        )
        if (nextRoll) session.upsertProductionRoll(nextRoll)
      } else if (binding.entity === 'productionShot') {
        const shot = session.getProductionShot(binding.entityId as ProductionShotId)
        if (!shot) continue
        applied.current.set(key, { id: job.id, createdAt: job.createdAt })
        if (shot.sceneId !== binding.sceneId) continue
        if (binding.expectedStageReferenceAssetId !== undefined && (shot.stageReferenceAssetId ?? null) !== binding.expectedStageReferenceAssetId) continue
        if (binding.expectedImageRevision === undefined) {
          if (shot.referenceFrameNodeIds === undefined && !shot.sketchSource && shot.imageAssetId !== assetId) {
            session.upsertProductionShot({ ...shot, imageAssetId: assetId })
          }
          continue
        }
        if (productionShotImageState(session, shot).revision !== binding.expectedImageRevision) continue
        const roll = shot.rollId ? session.getProductionRoll(shot.rollId) : undefined
        if (!roll) continue
        const replacement = createProductionShotOpeningImage(shot, assetId, {
          id: `pimage_${job.id}`, kind: 'generate', prompt: job.request?.prompt ?? '', createdAt: job.createdAt,
        })
        session.upsertProductionShotReferenceImages(roll.id, [replacement])
      } else if (session.getShot(binding.entityId as ShotId)) {
        applied.current.set(key, { id: job.id, createdAt: job.createdAt })
        applyShotImageBinding(session, binding, assetId)
      }
    }
  }, [jobs, session])
}
