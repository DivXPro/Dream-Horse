import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createDramaSession, productionShotImageState, seedFeatureFilm } from '@dreamloom/script-core'
import type { ProductionImageNode, ProductionRoll, ProductionShot, ProductionShotId, Shot, ShotId, DramaSession } from '@dreamloom/script-core'
import type { ImageGenJobDto } from './api.js'
import { useShotBindingBackfill } from './useShotBindingBackfill.js'
import { createImageJobStore, useImageJobSnapshot } from './imageJobStore.js'

afterEach(cleanup)

const WS = 'dreamloom'

function makeSession(): { session: DramaSession; shot: Shot } {
  const session = createDramaSession({ ...seedFeatureFilm(), dramaId: WS })
  const shot: Shot = {
    id: 'shot_1' as ShotId,
    episodeId: 'episode_1' as Shot['episodeId'],
    sceneId: 'scene_1' as Shot['sceneId'],
    order: 0,
    description: '提灯穿过集装箱迷宫',
    createdAt: 1,
  }
  session.upsertShot(shot)
  return { session, shot }
}

function jobWith(partial: Partial<ImageGenJobDto> & { request: ImageGenJobDto['request'] }): ImageGenJobDto {
  return {
    id: 'imgjob_1',
    dramaId: WS,
    provider: 'fake',
    model: null,
    status: 'succeeded',
    assetIds: ['asset_1'],
    error: null,
    createdAt: 1,
    updatedAt: 2,
    ...partial,
  }
}

const shotBinding = (entityId: string) => ({ entity: 'shot' as const, entityId, sceneId: 'scene_1' })

const shotRequest = (entityId: string): ImageGenJobDto['request'] => ({
  prompt: 'prompt',
  mode: 'text_to_image',
  size: { width: 1920, height: 1080 },
  targetAssetType: 'storyboard_shot',
  referenceAssetIds: [],
  n: 1,
  options: {},
  refId: entityId,
  binding: shotBinding(entityId),
})

function mockJobList(jobs: ImageGenJobDto[]) {
  return vi.fn(async () => new Response(JSON.stringify({ jobs }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
}

async function renderBackfill(session: DramaSession, fetchFn: typeof fetch) {
  const store = createImageJobStore({ baseUrl: '', dramaId: WS, fetchFn })
  renderHook(() => useShotBindingBackfill(session, useImageJobSnapshot(store)))
  await act(async () => {
    await store.refresh()
  })
}

function productionImageRequest(
  rollId: string,
  entityId = 'pimage_1',
  expectedOperationId = 'op_1',
): ImageGenJobDto['request'] {
  return {
    ...shotRequest(entityId),
    targetAssetType: 'production_image',
    binding: { entity: 'productionImage', entityId, rollId, sceneId: 'scene_1', expectedOperationId },
  }
}

function rollWithImage(id: string, over: Partial<ProductionImageNode> = {}): ProductionRoll {
  return {
    id: id as ProductionRoll['id'],
    episodeId: 'episode_1' as ProductionRoll['episodeId'],
    sceneId: 'scene_1' as ProductionRoll['sceneId'],
    order: 0,
    createdAt: 1,
    imageNodes: [{
      id: 'pimage_1' as ProductionImageNode['id'],
      prompt: '雨夜霓虹',
      createdAt: 1,
      updatedAt: 20,
      operationId: 'op_1',
      ...over,
    }],
  }
}

describe('useShotBindingBackfill', () => {
  test('挂载时把 succeeded + shot 绑定的任务产物回填进 shot.assetId', async () => {
    const { session, shot } = makeSession()
    await renderBackfill(session, mockJobList([jobWith({ request: shotRequest(shot.id) })]))
    await waitFor(() => expect(session.getShot(shot.id)?.assetId).toBe('asset_1'))
  })

  test('幂等:assetId 相同不重复写', async () => {
    const { session, shot } = makeSession()
    session.upsertShot({ ...shot, assetId: 'asset_1' })
    const spy = vi.spyOn(session, 'upsertShot')
    await renderBackfill(session, mockJobList([jobWith({ request: shotRequest(shot.id) })]))
    expect(session.getShot(shot.id)?.assetId).toBe('asset_1')
    expect(spy).not.toHaveBeenCalled()
  })

  test('重绘结果不会覆盖任务期间手动更换的分镜图片', async () => {
    const { session, shot } = makeSession()
    session.upsertShot({ ...shot, assetId: 'asset_manual' })
    const other = { ...shot, id: 'shot_other' as ShotId, order: 1 }
    session.upsertShot(other)
    const fetchFn = mockJobList([
      jobWith({ request: {
        ...shotRequest(shot.id),
        mode: 'edit',
        binding: { ...shotBinding(shot.id), expectedAssetId: 'asset_original' },
      } }),
      jobWith({ id: 'imgjob_other', request: shotRequest(other.id) }),
    ])
    await renderBackfill(session, fetchFn)
    await waitFor(() => expect(session.getShot(other.id)?.assetId).toBe('asset_1'))
    expect(session.getShot(shot.id)?.assetId).toBe('asset_manual')
  })

  test('镜头已删除则跳过;非 shot 绑定/未成功的任务忽略', async () => {
    const { session, shot } = makeSession()
    const jobs = [
      jobWith({ id: 'imgjob_gone', request: shotRequest('shot_deleted') }),
      jobWith({ id: 'imgjob_running', status: 'running', assetIds: null, request: shotRequest(shot.id) }),
      jobWith({
        id: 'imgjob_char',
        request: {
          ...shotRequest(shot.id),
          targetAssetType: 'character_avatar',
          binding: { entity: 'character', entityId: 'char_1', field: 'avatarAssetId' },
        },
      }),
    ]
    await renderBackfill(session, mockJobList(jobs))
    expect(session.getShot(shot.id)?.assetId).toBeUndefined()
    expect(session.getShot('shot_deleted' as ShotId)).toBeUndefined()
  })

  test('更换截图或场次后，旧任务不会覆盖剧本分镜和制片镜头的成图', () => {
    const { session, shot } = makeSession()
    const production: ProductionShot = {
      id: 'pshot_1', sceneId: shot.sceneId, episodeId: shot.episodeId, order: 0, text: '开场', createdAt: 1,
    }
    session.upsertProductionShot(production)
    for (const id of [shot.id, production.id]) session.setShotStageReference(id, { stageReferenceAssetId: 'new-still' })
    for (const mismatch of [{ expectedStageReferenceAssetId: 'old-still' }, { sceneId: 'scene_2' }]) {
      const jobs = [
        jobWith({ request: { ...shotRequest(shot.id), binding: { ...shotBinding(shot.id), ...mismatch } } }),
        jobWith({ id: 'imgjob_2', request: {
          ...shotRequest(production.id), targetAssetType: 'production_shot',
          binding: { entity: 'productionShot', sceneId: shot.sceneId, entityId: production.id, ...mismatch },
        } }),
      ]
      const hook = renderHook(() => useShotBindingBackfill(session, jobs))
      expect(session.getShot(shot.id)?.assetId).toBeUndefined()
      expect(session.getProductionShot(production.id)?.imageAssetId).toBeUndefined()
      hook.unmount()
    }
  })

  test('productionShot 绑定的产物回填进 productionShot.imageAssetId', async () => {
    const { session } = makeSession()
    const productionShot: ProductionShot = {
      id: 'pshot_1' as ProductionShotId,
      episodeId: 'episode_1' as ProductionShot['episodeId'],
      sceneId: 'scene_1' as ProductionShot['sceneId'],
      order: 0,
      text: '便利店门口对峙',
      createdAt: 1,
    }
    session.upsertProductionShot(productionShot)
    const request: ImageGenJobDto['request'] = {
      ...shotRequest('pshot_1'),
      targetAssetType: 'production_shot',
      binding: { entity: 'productionShot', entityId: 'pshot_1', sceneId: 'scene_1' },
    }
    await renderBackfill(session, mockJobList([jobWith({ request })]))
    await waitFor(() =>
      expect(session.getProductionShot('pshot_1' as ProductionShotId)?.imageAssetId).toBe('asset_1'),
    )
  })

  test('制片分镜重新生成后保留最新成功任务的图片', async () => {
    const { session, shot } = makeSession()
    const productionShot: ProductionShot = {
      id: 'pshot_1' as ProductionShotId,
      episodeId: shot.episodeId,
      sceneId: shot.sceneId,
      order: 0,
      text: '便利店门口对峙',
      imageAssetId: 'asset_old',
      createdAt: 1,
    }
    session.upsertProductionShot(productionShot)
    const request: ImageGenJobDto['request'] = {
      ...shotRequest(productionShot.id),
      targetAssetType: 'production_shot',
      binding: { entity: 'productionShot', entityId: productionShot.id, sceneId: shot.sceneId },
    }
    await renderBackfill(session, mockJobList([
      jobWith({ id: 'imgjob_failed', request, status: 'failed', assetIds: null, createdAt: 5, updatedAt: 6 }),
      jobWith({ id: 'imgjob_new', request, assetIds: ['asset_new'], createdAt: 3, updatedAt: 4 }),
      jobWith({ id: 'imgjob_old', request, assetIds: ['asset_old'] }),
    ]))

    await waitFor(() =>
      expect(session.getProductionShot(productionShot.id)?.imageAssetId).toBe('asset_new'),
    )
  })

  test.each([false, true])('制片分镜生图回填检查原图版本（画布图已改变：%s）', async (changed) => {
    const { session, shot } = makeSession()
    const roll = rollWithImage('roll_1', { imageAssetId: 'asset_canvas' })
    const node = roll.imageNodes![0]!
    session.upsertProductionRoll(roll)
    const productionShot: ProductionShot = {
      id: 'pshot_1' as ProductionShotId,
      episodeId: shot.episodeId,
      sceneId: shot.sceneId,
      rollId: roll.id,
      order: 0,
      text: '便利店门口对峙',
      sketchSource: { kind: 'canvas', nodeId: node.id },
      createdAt: 1,
    }
    session.upsertProductionShot(productionShot)
    session.setShotStageReference(productionShot.id, { stageReferenceAssetId: 'studio_still' })
    const expectedImageRevision = productionShotImageState(session, session.getProductionShot(productionShot.id)!).revision
    session.setShotStageReference(productionShot.id, { openingImageSource: 'stage' })
    if (changed) {
      session.upsertProductionRoll({ ...roll, imageNodes: [{ ...node, imageAssetId: 'asset_newer_canvas' }] })
    }
    const request: ImageGenJobDto['request'] = {
      ...shotRequest(productionShot.id),
      targetAssetType: 'production_shot',
      binding: { entity: 'productionShot', entityId: productionShot.id, sceneId: shot.sceneId, expectedImageRevision },
    }
    await renderBackfill(session, mockJobList([jobWith({ request })]))
    const updated = session.getProductionShot(productionShot.id)!
    expect(updated).toMatchObject({ stageReferenceAssetId: 'studio_still', openingImageSource: 'stage' })
    if (changed) {
      expect(updated).toEqual({ ...productionShot, stageReferenceAssetId: 'studio_still', openingImageSource: 'stage' })
    } else {
      expect(updated.referenceFrameNodeIds).toEqual(['pimage_imgjob_1'])
      expect(productionShotImageState(session, updated).assetId).toBe('asset_1')
      expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(2)
    }
    expect(session.getProductionRoll(roll.id)?.imageNodes?.[0]?.imageAssetId)
      .toBe(changed ? 'asset_newer_canvas' : 'asset_canvas')
  })

  test('productionShot 回填幂等,且不碰同 id 的剧本分镜', async () => {
    const { session, shot } = makeSession()
    const productionShot: ProductionShot = {
      id: 'pshot_1' as ProductionShotId,
      episodeId: 'episode_1' as ProductionShot['episodeId'],
      sceneId: 'scene_1' as ProductionShot['sceneId'],
      order: 0,
      text: '对峙',
      imageAssetId: 'asset_1',
      createdAt: 1,
    }
    session.upsertProductionShot(productionShot)
    const request: ImageGenJobDto['request'] = {
      ...shotRequest('pshot_1'),
      targetAssetType: 'production_shot',
      binding: { entity: 'productionShot', entityId: 'pshot_1', sceneId: 'scene_1' },
    }
    await renderBackfill(session, mockJobList([jobWith({ request })]))
    expect(session.getShot(shot.id)?.assetId).toBeUndefined()
  })

  test('productionImage 只回填绑定卷里的精确节点', async () => {
    const { session } = makeSession()
    session.upsertProductionRoll(rollWithImage('roll_1'))
    session.upsertProductionRoll(rollWithImage('roll_2'))
    await renderBackfill(session, mockJobList([jobWith({ request: productionImageRequest('roll_1') })]))
    await waitFor(() =>
      expect(session.getProductionRoll('roll_1' as ProductionRoll['id'])?.imageNodes?.[0]?.imageAssetId).toBe('asset_1'),
    )
    expect(session.getProductionRoll('roll_2' as ProductionRoll['id'])?.imageNodes?.[0]?.imageAssetId).toBeUndefined()
  })

  test('productionImage 拒绝过期操作令牌、已删除卷与已删除节点', async () => {
    const { session } = makeSession()
    session.upsertProductionRoll(rollWithImage('roll_stale', { operationId: 'op_2' }))
    session.upsertProductionRoll(rollWithImage('roll_without_node', { id: 'pimage_other' as ProductionImageNode['id'] }))
    const spy = vi.spyOn(session, 'upsertProductionRoll')
    await renderBackfill(session, mockJobList([
      jobWith({ id: 'imgjob_stale', request: productionImageRequest('roll_stale') }),
      jobWith({ id: 'imgjob_missing_roll', request: productionImageRequest('roll_deleted') }),
      jobWith({ id: 'imgjob_missing_node', request: productionImageRequest('roll_without_node') }),
    ]))
    expect(spy).not.toHaveBeenCalled()
    expect(session.getProductionRoll('roll_stale' as ProductionRoll['id'])?.imageNodes?.[0]?.imageAssetId).toBeUndefined()
    expect(session.getProductionRoll('roll_deleted' as ProductionRoll['id'])).toBeUndefined()
  })

  test('productionImage 已有相同资产时不重复写卷', async () => {
    const { session } = makeSession()
    session.upsertProductionRoll(rollWithImage('roll_1', { imageAssetId: 'asset_1' }))
    const spy = vi.spyOn(session, 'upsertProductionRoll')
    await renderBackfill(session, mockJobList([jobWith({ request: productionImageRequest('roll_1') })]))
    expect(spy).not.toHaveBeenCalled()
  })
})
