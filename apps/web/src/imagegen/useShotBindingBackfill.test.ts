import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/script-core'
import type { ProductionShot, ProductionShotId, Shot, ShotId, WorkspaceSession } from '@dreamloom/script-core'
import type { ImageGenJobDto } from './api.js'
import { useShotBindingBackfill } from './useShotBindingBackfill.js'

afterEach(cleanup)

const WS = 'workspace_dreamloom'

function makeSession(): { session: WorkspaceSession; shot: Shot } {
  const session = createWorkspaceSession({ ...seedFeatureFilm(), workspaceId: WS })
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
    workspaceId: WS,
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

function renderBackfill(session: WorkspaceSession, fetchFn: typeof fetch) {
  return renderHook(() => useShotBindingBackfill(session, { baseUrl: '', workspaceId: WS, fetchFn }, 'http://localhost/events'))
}

describe('useShotBindingBackfill', () => {
  test('挂载时把 succeeded + shot 绑定的任务产物回填进 shot.assetId', async () => {
    const { session, shot } = makeSession()
    renderBackfill(session, mockJobList([jobWith({ request: shotRequest(shot.id) })]))
    await waitFor(() => expect(session.getShot(shot.id)?.assetId).toBe('asset_1'))
  })

  test('幂等:assetId 相同不重复写', async () => {
    const { session, shot } = makeSession()
    session.upsertShot({ ...shot, assetId: 'asset_1' })
    const spy = vi.spyOn(session, 'upsertShot')
    renderBackfill(session, mockJobList([jobWith({ request: shotRequest(shot.id) })]))
    // 等拉取完成(至少调用过一次 listImageJobs)。
    await waitFor(() => expect(session.getShot(shot.id)?.assetId).toBe('asset_1'))
    expect(spy).not.toHaveBeenCalled()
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
    renderBackfill(session, mockJobList(jobs))
    // 给回填循环一个跑完的机会:没有任务该命中,assetId 保持为空。
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(session.getShot(shot.id)?.assetId).toBeUndefined()
    expect(session.getShot('shot_deleted' as ShotId)).toBeUndefined()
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
    renderBackfill(session, mockJobList([jobWith({ request })]))
    await waitFor(() =>
      expect(session.getProductionShot('pshot_1' as ProductionShotId)?.imageAssetId).toBe('asset_1'),
    )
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
    renderBackfill(session, mockJobList([jobWith({ request })]))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(session.getShot(shot.id)?.assetId).toBeUndefined()
  })
})
