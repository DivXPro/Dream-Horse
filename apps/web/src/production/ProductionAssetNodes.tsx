import { useState } from 'react'
import { ArrowUpRight, Cube, VideoCamera } from '@phosphor-icons/react'
import { Handle, Position, useNodeId } from '@xyflow/react'
import { useTranslation } from '@/i18n'
import { useHashRoute } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { useProductionFlow } from './flow-context.js'
import { STAGE_EXPORT_HANDLE } from './flow-model.js'
import { StageCoverImage } from '../stage/StageCoverImage.js'
import { NodeMediaAction } from './NodeMediaAction.js'
import { imageSizeForAspectRatio, productionPreviewWidth } from './reference-config.js'

const stageCardWidth = productionPreviewWidth(imageSizeForAspectRatio('16:9'))

export function StageFlowNode() {
  const { t } = useTranslation()
  const id = useNodeId()
  const { dramaId, assetStore, entityStore } = useAppRuntime()
  const { navigate } = useHashRoute()
  const { currentRoll: { roll } } = useProductionFlow()
  const stage = roll.stageNodes?.find((node) => `stage:${node.id}` === id)
  if (!stage) return null
  const scout = entityStore.getSets().find((set) => set.stageSceneId === stage.id && set.imageAssetId)

  return (
    <div className="group/flow" style={{ width: stageCardWidth }} data-testid={`flow-stage-node-${stage.id}`}>
      <Handle id={STAGE_EXPORT_HANDLE} type="source" position={Position.Right} isConnectable={false} className="pointer-events-none opacity-0" />
      <div className="mb-2 flex h-7 min-w-0 items-center gap-2 px-2">
        <Cube className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 truncate text-xs leading-4" title={stage.name}>{stage.name}</span>
        <span className="shrink-0 text-[10px] leading-3 text-muted-foreground">
          {t('production.media.stageKind')}
        </span>
      </div>
      <div className="dl-flow-card w-full">
        <div
          data-testid={`flow-stage-preview-${stage.id}`}
          className="relative isolate aspect-video w-full overflow-hidden rounded-[calc(1.5rem-1px)]"
        >
          <StageCoverImage
            dramaId={dramaId}
            sceneId={stage.id}
            scout={scout?.imageAssetId ? { url: assetStore.url(scout.imageAssetId), name: scout.name } : undefined}
            className="absolute inset-0 size-full object-cover"
          >
            <img src="/production/studio-scene.svg" alt="" draggable={false}
              className="pointer-events-none absolute inset-0 size-full object-contain p-3 opacity-60" />
          </StageCoverImage>
          <NodeMediaAction
            label={t('production.media.openStage', { name: stage.name })}
            testId={`flow-stage-open-${stage.id}`}
            onClick={() => navigate({
              name: 'stageEditor',
              dramaId,
              sceneId: stage.id,
              productionOrigin: { episodeId: roll.episodeId, sceneId: roll.sceneId, rollId: roll.id },
            })}
          >
            <ArrowUpRight className="size-5" aria-hidden="true" />
          </NodeMediaAction>
        </div>
      </div>
    </div>
  )
}

export function VideoFlowNode() {
  const { t } = useTranslation()
  const id = useNodeId()
  const { currentRoll: { roll }, assetStore } = useProductionFlow()
  const node = roll.videoNodes?.find((item) => `video:${item.id}` === id)
  const [failedAsset, setFailedAsset] = useState<string | null>(null)
  if (!node) return null

  return (
    <div className="dl-flow-card w-72 overflow-hidden" data-testid={`flow-video-node-${node.id}`}>
      {node.sourceStageId && (
        <Handle id={STAGE_EXPORT_HANDLE} type="target" position={Position.Left} isConnectable={false} className="pointer-events-none opacity-0" />
      )}
      <div className="flex items-center gap-2 px-4 py-3 text-sm font-medium" title={node.name}>
        <VideoCamera className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{node.name}</span>
      </div>
      <video
        className="nodrag nopan aspect-video w-full bg-black object-contain"
        src={assetStore.url(node.assetId)}
        aria-label={node.name}
        controls
        playsInline
        preload="metadata"
        onKeyDown={(event) => event.stopPropagation()}
        onError={() => setFailedAsset(node.assetId)}
        onLoadedMetadata={() => setFailedAsset(null)}
      />
      {failedAsset === node.assetId && (
        <p role="status" className="px-4 py-2 text-xs text-muted-foreground">{t('production.media.playbackFailed')}</p>
      )}
    </div>
  )
}
