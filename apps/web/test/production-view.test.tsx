import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CharacterId, SceneId, Shot } from '@dreamloom/script-core'
import { ProductionView } from '../src/views/ProductionView.js'
import { AppRuntimeContext } from '../src/runtime.js'
import type { AppRuntime } from '../src/runtime.js'
import { createTestRuntime } from './helpers.js'
import type { VideoGenJobDto } from '../src/videogen/api.js'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const VIDEO_PROVIDERS = {
  providers: [
    {
      id: 'seedance',
      capabilities: {
        modes: ['text_to_video', 'image_to_video'],
        aspectRatios: ['16:9'],
        durationRange: [4, 15],
        resolutions: ['480p', '720p', '1080p'],
        maxFrames: 2,
        frameInput: 'url',
        supports: {
          seed: true,
          negativePrompt: false,
          watermark: true,
          audio: true,
          cameraFixed: true,
          lastFrame: true,
        },
        execution: 'async',
      },
    },
  ],
  defaultProvider: 'seedance',
}

/** Fake fetch covering both gen APIs; the POST echo carries the submitted body
 * as `request` so the hook indexes the new job under its sceneId/refId. */
function fakeApi(videoJobsList: () => VideoGenJobDto[]) {
  const calls: { url: string; body?: Record<string, unknown> }[] = []
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
    calls.push({ url: u, ...(body !== undefined ? { body } : {}) })
    if (u.includes('/video-gen/providers')) return json(VIDEO_PROVIDERS)
    if (u.includes('/image-gen/providers')) return json({ providers: [], defaultProvider: null })
    if (u.includes('/video-gen/jobs?')) return json({ jobs: videoJobsList() })
    if (u.includes('/image-gen/jobs?')) return json({ jobs: [] })
    if (u.includes('/video-gen/jobs') && init?.method === 'POST') {
      return json({
        job: {
          id: 'vjob_new',
          workspaceId: 'ws',
          provider: 'seedance',
          model: null,
          status: 'running',
          request: body,
          assetIds: null,
          lastFrameAssetId: null,
          error: null,
          createdAt: 100,
          updatedAt: 100,
        },
      })
    }
    throw new Error(`unexpected request: ${u}`)
  }) as unknown as typeof fetch
  return { fetchFn, calls }
}

function rollJob(over: Partial<VideoGenJobDto>): VideoGenJobDto {
  return {
    id: 'vjob_x',
    workspaceId: 'ws',
    provider: 'seedance',
    model: null,
    status: 'succeeded',
    request: {
      prompt: 'p',
      mode: 'image_to_video',
      aspectRatio: '16:9',
      durationSec: 15,
      resolution: '720p',
      sceneId: 'scene_001',
    },
    assetIds: ['asset_vid1'],
    lastFrameAssetId: null,
    error: null,
    createdAt: 50,
    updatedAt: 50,
    ...over,
  }
}

function createRuntime(fetchFn: typeof fetch): AppRuntime {
  const base = createTestRuntime()
  return {
    ...base,
    videoGen: { baseUrl: '/api', workspaceId: 'ws', fetchFn },
    imageGen: { baseUrl: '/api', workspaceId: 'ws', fetchFn },
  }
}

/** Make a scene shootable: two shots summing to the 15s budget mentioning
 * 林萧 (who gets an avatar), plus the 分镜定稿 patch. */
function prepareScene(runtime: AppRuntime, sceneId: string) {
  act(() => {
    const character = runtime.entityStore.getCharacter('character_001' as CharacterId)
    if (character && character.avatarAssetId === undefined) {
      runtime.entityStore.upsertCharacter({ ...character, avatarAssetId: 'asset_avatar' })
    }
    const shot = (order: number, durationMs: number): Shot =>
      ({
        id: `${sceneId}_s${order}`,
        episodeId: 'episode_001',
        sceneId,
        order,
        description: order === 0 ? '开场' : '收尾',
        durationMs,
        mentions: [{ characterId: 'character_001', index: 0 }],
        createdAt: 0,
      }) as Shot
    runtime.session.upsertShot(shot(0, 7000))
    runtime.session.upsertShot(shot(1, 8000))
    runtime.session.patchSceneProduction(sceneId as SceneId, {
      storyboardAssetId: `asset_board_${sceneId}`,
    })
  })
}

function renderProduction(runtime: AppRuntime) {
  return render(
    <AppRuntimeContext.Provider value={runtime}>
      <ProductionView />
    </AppRuntimeContext.Provider>,
  )
}

test('胶卷带为每场戏渲染一卡,缺项时列出前置清单并禁拍', async () => {
  const { fetchFn } = fakeApi(() => [])
  const runtime = createRuntime(fetchFn)
  renderProduction(runtime)

  // 种子剧本 3 场 → 3 条胶卷。
  expect(await screen.findByTestId('roll-card-scene_001')).toBeInTheDocument()
  expect(screen.getByTestId('roll-card-scene_002')).toBeInTheDocument()
  expect(screen.getByTestId('roll-card-scene_003')).toBeInTheDocument()
  expect(screen.getByText('胶卷 1')).toBeInTheDocument()
  expect(screen.getByText('胶卷 3')).toBeInTheDocument()

  // 未准备:文字分镜为空 + 分镜图未定稿(场次已绑定地点,无出场人物)。
  const missing = screen.getByTestId('roll-missing-scene_001')
  expect(missing).toHaveTextContent('还差几样才能开拍')
  expect(missing).toHaveTextContent('文字分镜为空')
  expect(missing).toHaveTextContent('分镜图未定稿')
  expect(screen.getByTestId('roll-shoot-scene_001')).toBeDisabled()
  expect(screen.getByTestId('roll-budget-scene_001')).toHaveTextContent('0 / 15s')
})

test('开拍提交胶卷级 POST:sceneId/timeline/首帧=定稿图/brief 时间轴', async () => {
  const { fetchFn, calls } = fakeApi(() => [])
  const runtime = createRuntime(fetchFn)
  prepareScene(runtime, 'scene_001')
  renderProduction(runtime)

  expect(await screen.findByTestId('roll-ready-scene_001')).toBeInTheDocument()
  const shootButton = screen.getByTestId('roll-shoot-scene_001')
  expect(shootButton).toBeEnabled()
  fireEvent.click(shootButton)

  await waitFor(() => {
    expect(calls.some((call) => call.url.includes('/video-gen/jobs') && call.body)).toBe(true)
  })
  const post = calls.find((call) => call.url.includes('/video-gen/jobs') && call.body)
  const body = post!.body!
  expect(body).toMatchObject({
    sceneId: 'scene_001',
    mode: 'image_to_video',
    durationSec: 15,
    firstFrameAssetId: 'asset_board_scene_001',
  })
  // 时间轴:两个镜头,秒数与 durationMs 换算一致,带 shotId。
  expect(body.timeline).toEqual([
    { text: '开场', durationSec: 7, shotId: 'scene_001_s0' },
    { text: '收尾', durationSec: 8, shotId: 'scene_001_s1' },
  ])
  // brief 时间轴 + 出场角色(并集)+ 场景地点。
  const brief = body.brief as {
    shots?: unknown[]
    characters?: { name: string }[]
    location?: { name: string } | null
  }
  expect(brief.shots).toHaveLength(2)
  expect(brief.characters?.map((character) => character.name)).toEqual(['林萧'])
  expect(brief.location?.name).toBe('旧货码头')
  // 默认设置:不带 artStyle/productionLevel/resolution。
  expect(body).not.toHaveProperty('artStyle')
  expect(body).not.toHaveProperty('productionLevel')
  expect(body).not.toHaveProperty('resolution')

  // POST 回显进入任务列表 → 该胶卷进入「拍摄中」。
  await screen.findByText('拍摄中…')
})

test('尾帧接力:下一卷开拍以上一卷最近成片的尾帧为首帧;成片版本可选', async () => {
  const done = rollJob({ lastFrameAssetId: 'asset_lf1' })
  const { fetchFn, calls } = fakeApi(() => [done])
  const runtime = createRuntime(fetchFn)
  prepareScene(runtime, 'scene_001')
  prepareScene(runtime, 'scene_002')
  act(() => {
    runtime.session.patchSceneProduction('scene_002' as SceneId, { continuity: 'lastFrame' })
  })
  renderProduction(runtime)

  // 胶卷 1 的成片区渲染选中版本(未显式选择时回落到最新成功版本)。
  const video = await screen.findByTestId('roll-video-scene_001')
  expect(video).toHaveAttribute('src', '/api/assets/asset_vid1')
  expect(screen.getByText('历史版本(1)')).toBeInTheDocument()
  expect(screen.getByTestId('roll-version-select-vjob_x')).toBeInTheDocument()

  // 胶卷 2 尾帧接力 → 首帧用胶卷 1 的尾帧而不是自己的定稿图。
  expect(await screen.findByTestId('roll-ready-scene_002')).toBeInTheDocument()
  fireEvent.click(screen.getByTestId('roll-shoot-scene_002'))
  await waitFor(() => {
    expect(
      calls.some(
        (call) => call.url.includes('/video-gen/jobs') && call.body?.sceneId === 'scene_002',
      ),
    ).toBe(true)
  })
  const post = calls.find((call) => call.body?.sceneId === 'scene_002')
  expect(post!.body!.firstFrameAssetId).toBe('asset_lf1')
})
