import { useCallback, useEffect } from 'react'
import type { ProductionImageNodeId, ProductionRollId, ProductionShotId, ShotId, DramaSession } from '@dreamloom/script-core'
import { patchProductionImageNode } from '../production/image-nodes.js'
import { listImageJobs, type EntityImageBinding } from './api.js'
import type { ImageGenClientConfig } from './useImageGenJobs.js'

/** 回填扫描的任务数;与服务端 list 端点的上限一致。 */
const LIST_LIMIT = 100

export function applyShotImageBinding(
  session: DramaSession,
  binding: Extract<EntityImageBinding, { entity: 'shot' }>,
  assetId: string,
): void {
  const shot = session.getShot(binding.entityId as ShotId)
  if (!shot || shot.assetId === assetId) return
  if (binding.expectedAssetId !== undefined && (
    shot.assetId !== binding.expectedAssetId || shot.sceneId !== binding.sceneId
  )) return
  session.upsertShot({ ...shot, assetId })
}

/**
 * shot 图片绑定回填:分镜在客户端 CRDT,服务端写不了 shot.assetId——它在
 * finalize 带 shot 绑定的 job 时只广播 entities.changed(['assets'])。本监听
 * 在挂载时与每次 assets 事件后拉取近期任务,把「succeeded + shot 绑定」的
 * 产物写进 shot.assetId。web 画布与 Agent 工具发起的任务共用这一条回填
 * 路径,与发起方是否还在线无关。productionShot 绑定同理,写入
 * productionShot.imageAssetId。任务按创建时间从新到旧,每个镜头只取首个成功产物。
 * 幂等:assetId 相同不写;镜头已删则跳过。
 */
export function useShotBindingBackfill(
  session: DramaSession,
  config: ImageGenClientConfig | undefined,
  eventsUrl: string,
): void {
  const applyCompletedBindings = useCallback(async () => {
    if (!config) return
    let jobs
    try {
      jobs = await listImageJobs(config.baseUrl, config.dramaId, LIST_LIMIT, config.fetchFn ?? fetch)
    } catch {
      // 拉取失败不致命:下一条事件或下次挂载会再试。
      return
    }
    const seenShotBindings = new Set<string>()
    for (const job of jobs) {
      const binding = job.request?.binding
      if (job.status !== 'succeeded') continue
      const assetId = job.assetIds?.[0]
      if (!assetId) continue
      if (binding?.entity === 'productionImage') {
        const roll = session.getProductionRoll(binding.rollId as ProductionRollId)
        if (!roll) continue
        const current = roll.imageNodes?.find((node) => node.id === binding.entityId)
        if (current?.imageAssetId === assetId) continue
        const nextRoll = patchProductionImageNode(
          roll,
          binding.entityId as ProductionImageNodeId,
          { imageAssetId: assetId },
          binding.expectedOperationId,
        )
        if (nextRoll) session.upsertProductionRoll(nextRoll)
        continue
      }
      if (binding?.entity !== 'productionShot' && binding?.entity !== 'shot') continue
      const bindingKey = `${binding.entity}:${binding.entityId}`
      if (seenShotBindings.has(bindingKey)) continue
      seenShotBindings.add(bindingKey)
      if (binding.entity === 'productionShot') {
        const shot = session.getProductionShot(binding.entityId as ProductionShotId)
        if (!shot || shot.imageAssetId === assetId) continue
        session.upsertProductionShot({ ...shot, imageAssetId: assetId })
        continue
      }
      applyShotImageBinding(session, binding, assetId)
    }
  }, [config, session])

  // 挂载时先补一轮,覆盖应用关闭期间完成的任务。
  useEffect(() => {
    void applyCompletedBindings()
  }, [applyCompletedBindings])

  // 之后靠服务端 finalize 时的 assets 广播驱动(EventSource 断线自动重连)。
  useEffect(() => {
    // 测试环境(jsdom)无 EventSource,保持静默关闭。
    if (typeof EventSource === 'undefined') return
    const source = new EventSource(eventsUrl)
    source.onmessage = (message: MessageEvent<string>) => {
      try {
        const payload = JSON.parse(message.data) as { type?: unknown; kinds?: unknown }
        if (
          payload.type === 'entities.changed' &&
          Array.isArray(payload.kinds) &&
          payload.kinds.includes('assets')
        ) {
          void applyCompletedBindings()
        }
      } catch {
        // 无法解析的帧忽略。
      }
    }
    return () => source.close()
  }, [eventsUrl, applyCompletedBindings])
}
