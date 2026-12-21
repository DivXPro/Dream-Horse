import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { MockLanguageModelV4 } from 'ai/test'
import { createDramaSession, createHttpDramaStore, seedFeatureFilm, snapshotRowFromSession } from '@dreamloom/script-core'
import { assets, characters, dramaMembers, imageGenJobs, props, sets, videoGenJobs } from '../src/db/schema.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { isAssetType } from '../src/storage/assets.js'
import type { ImageGenProvider } from '../src/imagegen/types.js'
import { ImageGenError } from '../src/imagegen/errors.js'
import { ImageGenService } from '../src/imagegen/service.js'
import { readDramaSession } from '../src/storage/script.js'
import { registerDrama } from '../src/tenancy.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const DRAMA_IDS = ['w-list', 'w-nothing', 'w1', 'wp', 'wr', 'w-count', 'w-count-other', 'w-sketch', 'w-sketch-edit', 'w-events', 'w-advanced']

// 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

function fakeSyncProvider(id = 'fake'): ImageGenProvider {
  return {
    id,
    capabilities: {
      modes: ['text_to_image', 'image_to_image', 'edit'],
      sizeHandling: 'arbitrary',
      maxReferences: 4,
      supports: { seed: false, negativePrompt: false, watermark: false, mask: true, series: false },
      execution: 'sync',
    },
    async generate() {
      return {
        kind: 'completed',
        images: [
          { data: TINY_PNG, mimeType: 'image/png' },
          { data: TINY_PNG, mimeType: 'image/png' },
        ],
      }
    },
  }
}

/** Async fake: first poll pending, second poll completed. */
function fakeAsyncProvider(id = 'fake-async') {
  let polls = 0
  const provider: ImageGenProvider & { polls: () => number } = {
    id,
    polls: () => polls,
    capabilities: {
      modes: ['text_to_image'],
      sizeHandling: 'arbitrary',
      maxReferences: 0,
      supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
      execution: 'async',
    },
    async generate() {
      return { kind: 'pending', providerTaskId: 'task_1' }
    },
    async checkTask(taskId: string) {
      polls += 1
      if (polls === 1) return { kind: 'pending', providerTaskId: taskId }
      return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
    },
  }
  return provider
}

function fakeFailingProvider(id = 'fake-fail'): ImageGenProvider {
  return {
    id,
    capabilities: {
      modes: ['text_to_image'],
      sizeHandling: 'arbitrary',
      maxReferences: 0,
      supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
      execution: 'sync',
    },
    async generate() {
      throw new ImageGenError('PROVIDER_ERROR', 'provider exploded')
    },
  }
}

async function drainImageJobs(app: FastifyInstance): Promise<void> {
  await new ImageGenService({
    db: app.db,
    storage: app.storage,
    config: app.imageGen,
    events: app.events,
  }).advanceRunningJobs()
}

async function seedReferenceAsset(app: FastifyInstance, dramaId: string): Promise<string> {
  const boundary = '----dreamloom-ref-boundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="ref.png"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    TINY_PNG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const res = await app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/assets?type=character_avatar`,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  })
  return res.json().assetId
}

function createAppDramaStore(app: FastifyInstance, dramaId: string) {
  return createHttpDramaStore('/api', dramaId, async (input, init) => {
    const response = await app.inject({
      url: String(input),
      method: (init?.method ?? 'GET') as 'GET' | 'PUT' | 'POST',
      ...(init?.headers ? { headers: init.headers as Record<string, string> } : {}),
      ...(typeof init?.body === 'string' ? { payload: init.body } : {}),
    })
    return new Response(response.statusCode === 204 ? null : response.body, { status: response.statusCode })
  })
}

const jobBody = {
  prompt: '一只橘猫',
  targetAssetType: 'character_avatar',
  size: { width: 1024, height: 1024 },
}

test('lists distinct usable extra references from the authenticated user’s successful edits in completion order', async () => {
  let userId = 'alice'
  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-recent-edit-references-'))
  const provider = fakeSyncProvider()
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(dir),
    imageGen: { providers: new Map([[provider.id, provider]]), defaultProvider: provider.id },
    principalProvider: {
      resolve: async () => ({ userId, actorType: 'user', scopes: ['drama:read', 'drama:write'] }),
    },
  })
  const base = '/api/dramas/shared/image-gen'
  try {
    await registerDrama(app.db, 'shared', 'Shared', 'alice')
    await registerDrama(app.db, 'private', 'Private', 'alice')
    await app.db.insert(dramaMembers).values({ dramaId: 'shared', userId: 'bob', role: 'editor', createdAt: 1 })

    const addAsset = async (id: string, dramaId = 'shared', mimeType = 'image/png') => {
      await app.storage.put(id, TINY_PNG, mimeType)
      await app.db.insert(assets).values({ id, dramaId, mimeType, type: 'character_avatar', createdAt: 1 })
    }
    for (const assetId of ['original', 'repeat', 'older', 'newer', 'deleted', 'pending', 'failed', 'generated', 'legacy', 'bob-only']) {
      await addAsset(assetId)
    }
    await addAsset('foreign', 'private')
    await addAsset('private-original', 'private')
    await addAsset('audio', 'shared', 'audio/mpeg')

    const submit = async (references: string[], mode = 'edit', root = base) => {
      const response = await app.inject({
        method: 'POST', url: `${root}/jobs`, headers: { 'x-user-id': 'bob' },
        payload: { ...jobBody, mode, referenceAssetIds: references, userId: 'bob', editReferenceUserId: 'bob' },
      })
      expect(response.statusCode, response.body).toBe(200)
      return response.json<{ job: { id: string } }>().job.id
    }
    const recent = () => app.inject({
      url: `${base}/recent-edit-references?userId=bob`, headers: { 'x-user-id': 'bob' },
    })
    const finish = async (jobId: string, updatedAt: number) => {
      await drainImageJobs(app)
      const job = await app.inject(`${base}/jobs/${jobId}`)
      expect(job.json().job.status).toBe('succeeded')
      await app.db.update(imageGenJobs).set({ updatedAt }).where(eq(imageGenJobs.id, jobId))
    }

    const newer = await submit(['original', 'newer', 'repeat', 'deleted'])
    expect((await recent()).json()).toEqual({ references: [] })
    await finish(newer, 20)
    const older = await submit(['original', 'repeat', 'older', 'audio'])
    await finish(older, 10)
    await app.db.delete(assets).where(eq(assets.id, 'deleted'))
    await app.db.update(imageGenJobs).set({
      requestJson: { mode: 'edit', referenceAssetIds: ['original', 'newer', 'repeat', 'deleted', 'foreign', null] },
    }).where(eq(imageGenJobs.id, newer))
    await finish(await submit(['original', 'generated'], 'image_to_image'), 30)
    const failed = await submit(['original', 'failed'])
    await app.db.update(imageGenJobs).set({ status: 'failed' }).where(eq(imageGenJobs.id, failed))
    await submit(['private-original', 'foreign'], 'edit', '/api/dramas/private/image-gen')
    await drainImageJobs(app)
    await app.db.update(imageGenJobs).set({ leaseUntil: Date.now() + 60_000 })
      .where(eq(imageGenJobs.id, await submit(['original', 'pending'])))
    await app.db.insert(imageGenJobs).values({
      id: 'legacy-edit', dramaId: 'shared', provider: provider.id, status: 'succeeded',
      requestJson: { mode: 'edit', referenceAssetIds: ['original', 'legacy'] }, createdAt: 40, updatedAt: 40,
    })
    expect((await app.inject(`${base}/jobs/legacy-edit`)).statusCode).toBe(200)

    const response = await recent()
    expect(response.statusCode, response.body).toBe(200)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.json()).toEqual({
      references: [{ assetId: 'newer' }, { assetId: 'repeat' }, { assetId: 'older' }],
    })
    const privateResponse = await app.inject('/api/dramas/private/image-gen/recent-edit-references')
    expect(privateResponse.json()).toEqual({ references: [{ assetId: 'foreign' }] })

    userId = 'bob'
    expect((await recent()).json()).toEqual({ references: [] })
    expect((await app.inject('/api/dramas/private/image-gen/recent-edit-references')).statusCode).toBe(404)
    await finish(await submit(['original', 'bob-only']), 50)
    expect((await recent()).json()).toEqual({ references: [{ assetId: 'bob-only' }] })
    userId = 'alice'
    expect((await recent()).json()).toEqual(response.json())
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('image-gen routes', () => {
  let app: FastifyInstance
  let dir: string
  const asyncProvider = fakeAsyncProvider()

  test('lists all active image and video jobs for the requested drama', async () => {
    const row = { dramaId: 'w-count', provider: 'fake', requestJson: {}, createdAt: 1, updatedAt: 1 }
    await app.db.insert(imageGenJobs).values([
      { ...row, id: 'count-image-active', status: 'queued', createdAt: 0, requestJson: { prompt: '  城市\n街景  ' } },
      ...Array.from({ length: 101 }, (_, index) => ({
        ...row, id: `count-image-complete-${index}`, status: 'succeeded' as const,
      })),
      { ...row, id: 'count-image-other', dramaId: 'w-count-other', status: 'running' },
    ])
    await app.db.insert(videoGenJobs).values([
      { ...row, id: 'count-video-preparing', status: 'preparing_subject' },
      { ...row, id: 'count-video-submitting', status: 'submitting_video' },
      { ...row, id: 'count-video-finalizing', status: 'finalizing' },
      { ...row, id: 'count-video-failed', status: 'failed' },
    ])
    const response = await app.inject('/api/dramas/w-count/generation-jobs/active')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      jobs: [
        { id: 'count-video-finalizing', kind: 'video', status: 'finalizing', label: null },
        { id: 'count-video-preparing', kind: 'video', status: 'preparing_subject', label: null },
        { id: 'count-video-submitting', kind: 'video', status: 'submitting_video', label: null },
        { id: 'count-image-active', kind: 'image', status: 'queued', label: '城市 街景' },
      ],
    })
    const videoOnly = await app.inject('/api/dramas/w-count/generation-jobs/active?kind=video')
    expect(videoOnly.statusCode).toBe(200)
    expect(videoOnly.json()).toEqual({
      jobs: response.json().jobs.filter((job: { kind: string }) => job.kind === 'video')
        .map((job: object) => ({ ...job, createdAt: 1 })),
    })
    const snapshot = await app.inject('/api/dramas/w-count/image-gen/jobs?limit=1&snapshot=1')
    expect(snapshot.statusCode, snapshot.body).toBe(200)
    expect(snapshot.json().jobs).toHaveLength(2)
    expect(snapshot.json().jobs).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'count-image-active', status: 'queued' }),
      expect.objectContaining({ status: 'succeeded' }),
    ]))
  })

  beforeAll(async () => {
    const providers = new Map<string, ImageGenProvider>([
      ['fake', fakeSyncProvider()],
      ['fake-async', asyncProvider],
      ['fake-fail', fakeFailingProvider()],
    ])
    dir = mkdtempSync(join(tmpdir(), 'dreamloom-imagegen-test-'))
    app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(dir),
      imageGen: { providers, defaultProvider: 'fake' },
    })
    await registerTestDramas(app, DRAMA_IDS)
  })
  afterAll(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('a drama created with a default style uses it for set image jobs', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/dramas',
      payload: { name: '夜港', primaryLanguage: 'zh-CN', artStyle: '写实电影', initialEpisodeTitle: '第 1 集' },
    })
    expect(created.statusCode, created.body).toBe(201)
    const { id: dramaId } = created.json()
    const session = await readDramaSession(app.db, dramaId)
    expect(session.getEpisodeIds().map((id) => session.getEpisodeTitle(id))).toEqual(['第 1 集'])

    const setId = 'set_harbor'
    await app.db.insert(sets).values({ id: setId, dramaId, name: '码头', createdAt: 1, updatedAt: 1 })
    const response = await app.inject({
      method: 'POST',
      url: `/api/dramas/${dramaId}/image-gen/entity-image-jobs`,
      payload: { entityId: setId, kind: 'scout', contentLanguage: 'zh-CN' },
    })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().job.request.prompt).toMatch(/\n写实电影风格$/)
  })

  test('a drama without a default style sends only the set details and scouting instructions', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/dramas',
      payload: { name: '灯塔', primaryLanguage: 'zh-CN' },
    })
    expect(created.statusCode, created.body).toBe(201)
    const { id: dramaId } = created.json()
    const setId = 'set_lighthouse'
    const description = '阴天，石墙外有两盏煤油灯。'
    await app.db.insert(sets).values({ id: setId, dramaId, name: '灯塔', description, createdAt: 1, updatedAt: 1 })

    const response = await app.inject({
      method: 'POST',
      url: `/api/dramas/${dramaId}/image-gen/entity-image-jobs`,
      payload: { entityId: setId, kind: 'scout', contentLanguage: 'zh-CN' },
    })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().job.request.prompt.split('\n')).toEqual([
      '灯塔',
      expect.stringContaining('布景堪景空镜'),
      expect.stringContaining('画面中不出现任何角色'),
      description,
    ])
  })

  test('advanced card jobs use the submitted description and preserve distinct reference order', async () => {
    const dramaId = 'w-advanced'
    const first = await seedReferenceAsset(app, dramaId)
    const second = await seedReferenceAsset(app, dramaId)
    const foreign = await seedReferenceAsset(app, 'wr')
    const entityId = 'advanced-card'
    const fields = { id: entityId, dramaId, name: '灯塔', createdAt: 1, updatedAt: 1 }
    await app.db.insert(sets).values({ ...fields, description: '补充旧布景', imageAssetId: first, topViewAssetId: second })
    await app.db.insert(props).values({ ...fields, description: '补充旧道具' })
    await app.db.insert(characters).values({ ...fields, color: 'blue', appearance: '补充旧外貌', avatarAssetId: first })
    const description = '参考图一的轮廓和图二的色彩，生成新的设计。'
    for (const [kind, field, refs] of [
      ['scout', 'imageAssetId', [second, first]],
      ['prop', 'imageAssetId', [second, first]],
      ['avatar', 'avatarAssetId', [second, first]],
      ['top_view', 'topViewAssetId', [first, second]],
      ['multi_view', 'multiViewAssetId', [first, second]],
      ['three_view', 'lookAsset', [first, second]],
    ] as const) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/dramas/${dramaId}/image-gen/${kind === 'three_view' ? 'character-look-jobs' : 'entity-image-jobs'}`,
        payload: {
          ...(kind === 'three_view' ? { characterId: entityId } : { entityId }), kind,
          description, referenceAssetIds: [second, first, second], provider: 'fake',
        },
      })
      expect(response.statusCode, response.body).toBe(200)
      const { request } = response.json().job
      expect(request).toMatchObject({
        mode: 'image_to_image', referenceAssetIds: refs, binding: { entityId, field },
      })
      expect(request.prompt).toContain(description)
      expect(request.prompt).not.toContain('补充旧')
    }
    const rejected = await app.inject({
      method: 'POST', url: `/api/dramas/${dramaId}/image-gen/entity-image-jobs`,
      payload: { entityId, kind: 'prop', description, referenceAssetIds: [foreign] },
    })
    expect(rejected.statusCode, rejected.body).toBe(400)
    const excess = await Promise.all([1, 2, 3].map(() => seedReferenceAsset(app, dramaId)))
    const overLimit = await app.inject({
      method: 'POST', url: `/api/dramas/${dramaId}/image-gen/entity-image-jobs`,
      payload: { entityId, kind: 'prop', description, referenceAssetIds: [first, second, ...excess], provider: 'fake' },
    })
    expect(overLimit.statusCode, overLimit.body).toBe(400)
    expect(overLimit.json().error.message).toContain('at most 4 reference images')
  })

  test('bound jobs publish status changes for existing viewers, including failure and completed binding', async () => {
    const dramaId = 'w-events'
    const setId = 'set_events'
    await app.db.insert(sets).values({ id: setId, dramaId, name: '仓库', createdAt: 1, updatedAt: 1 })
    const transitions: { jobId: string; status: string }[] = []
    const unsubscribe = app.events.subscribe(dramaId, (event) => {
      const change = event.imageJob
      if (change) transitions.push(change)
    })
    const submit = async (provider?: string) => {
      const response = await app.inject({
        method: 'POST', url: `/api/dramas/${dramaId}/image-gen/entity-image-jobs`,
        payload: { entityId: setId, kind: 'scout', provider },
      })
      expect(response.statusCode).toBe(200)
      return response.json().job.id as string
    }
    try {
      const succeededJob = await submit()
      const failedJob = await submit('fake-fail')
      await drainImageJobs(app)
      expect(transitions.filter((job) => job.jobId === succeededJob).map((job) => job.status))
        .toEqual(['queued', 'running', 'finalizing', 'succeeded'])
      expect(transitions.filter((job) => job.jobId === failedJob).map((job) => job.status))
        .toEqual(['queued', 'running', 'failed'])
      const [set] = await app.db.select().from(sets).where(and(eq(sets.dramaId, dramaId), eq(sets.id, setId)))
      const job = await app.inject(`/api/dramas/${dramaId}/image-gen/jobs/${succeededJob}`)
      expect(set?.imageAssetId).toBe(job.json().job.assetIds[0])
    } finally {
      unsubscribe()
    }
  })

  test('storyboard jobs apply sketch style and camera-arrow rules across both submit routes', async () => {
    const dramaId = 'w-sketch'
    const store = createAppDramaStore(app, dramaId)
    const shot = { episodeId: 'episode_001', description: '雨水落在信封上', order: 0, createdAt: 0 }
    const session = createDramaSession({
      ...seedFeatureFilm(),
      dramaId,
      storyboardSketchByScene: { scene_002: true },
      shots: {
        shot_sketch_1: { ...shot, id: 'shot_sketch_1', sceneId: 'scene_001' },
        shot_sketch_2: { ...shot, id: 'shot_sketch_2', sceneId: 'scene_002' },
      },
    })
    await store.writeSnapshot(snapshotRowFromSession(session))

    const submit = async (route: string, sceneId: string, entityId: string, prompt: string) => {
      const response = await app.inject({
        method: 'POST',
        url: `/api/dramas/${dramaId}/image-gen/${route}`,
        payload: {
          prompt,
          targetAssetType: 'storyboard_shot',
          binding: { entity: 'shot', sceneId, entityId },
        },
      })
      expect(response.statusCode).toBe(200)
      return response.json().job.request
    }
    const fixedPrompt = '固定机位，一个人从左走向右'
    const fixedJob = await submit('jobs', 'scene_002', 'shot_sketch_2', fixedPrompt)
    expect(fixedJob.composedPrompt).toMatch(/粗粝.*构图草稿/)
    expect(fixedJob.composedPrompt).toContain('不是精描素描')
    expect(fixedJob.composedPrompt).toContain('姿态、位置、画面方向、视线')
    expect(fixedJob.composedPrompt).toContain('头部、身体和道具的比例')
    expect(fixedJob.composedPrompt).toContain('面部只保留朝向')
    expect(fixedJob.composedPrompt).not.toContain('有节制的排线')
    expect(fixedJob.composedPrompt).toContain(fixedPrompt)
    expect(fixedJob.composedPrompt).toMatch(/圈注.*红色边框/)
    expect(fixedJob.composedPrompt).toContain('不画任何箭头')

    const movingPrompt = '摄影机向右横移，露出门后的信封'
    const defaultJob = await submit('jobs', 'scene_001', 'shot_sketch_1', movingPrompt)
    expect(defaultJob.prompt).toBe(movingPrompt)
    expect(defaultJob.composedPrompt).toBeUndefined()
    const defaultAgentJob = await submit('agent-jobs', 'scene_001', 'shot_sketch_1', movingPrompt)
    expect(defaultAgentJob.composedPrompt).toContain(movingPrompt)
    expect(defaultAgentJob.composedPrompt).not.toMatch(/粗粝|红色运镜箭头/)

    const movingJob = await submit('agent-jobs', 'scene_002', 'shot_sketch_2', movingPrompt)
    expect(movingJob.composedPrompt).toContain(movingPrompt)
    expect(movingJob.composedPrompt).toMatch(/粗粝.*构图草稿/)
    expect(movingJob.composedPrompt).toMatch(/横移.*直箭头/)
    expect(movingJob.composedPrompt).toContain('红色运镜箭头')
  })

  test('sync provider: POST → succeeded with assetIds fetchable via GET /assets', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/dramas/w1/image-gen/jobs', payload: jobBody })
    expect(res.statusCode).toBe(200)
    const { job } = res.json()
    expect(job).toMatchObject({ provider: 'fake', status: 'queued', error: null })
    await drainImageJobs(app)
    const done = await app.inject({ method: 'GET', url: `/api/dramas/w1/image-gen/jobs/${job.id}` })
    const finished = done.json().job
    expect(finished).toMatchObject({ provider: 'fake', status: 'succeeded', error: null })
    expect(finished.assetIds).toHaveLength(2)
    // Bytes round-trip through the existing asset GET route.
    const img = await app.inject({ method: 'GET', url: `/api/dramas/w1/assets/${finished.assetIds[0]}` })
    expect(img.statusCode).toBe(200)
    expect(img.headers['content-type']).toBe('image/png')
    expect(img.rawPayload.equals(TINY_PNG)).toBe(true)
    // And the object is on disk (local backend).
    expect(existsSync(join(dir, finished.assetIds[0]))).toBe(true)
  })

  test('storyboard jobs use the interactive project frame size', async () => {
    const created = await app.inject({
      method: 'POST', url: '/api/dramas', payload: { name: 'Portrait shots', medium: 'interactive', aspectRatio: '9:16' },
    })
    expect(created.statusCode).toBe(201)
    const response = await app.inject({
      method: 'POST', url: `/api/dramas/${created.json().id}/image-gen/jobs`,
      payload: { ...jobBody, targetAssetType: 'storyboard_shot', size: { width: 1920, height: 1080 } },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json().job.request.size).toEqual({ width: 1080, height: 1920 })
  })

  test.each([
    { entity: 'shot', target: 'storyboard_shot', language: 'zh-CN', label: '本镜的 3D 场景截图，构图与调度基准', instruction: '以参考图 1 的 3D 场景截图' },
    { entity: 'productionShot', target: 'production_shot', language: 'en', label: '3D still for this shot: framing and blocking', instruction: 'Use reference 1, the 3D still' },
  ])('bound $entity jobs prioritize the stage reference and keep aligned labels', async ({ entity, target, language, label, instruction }) => {
    const dramaId = `stage-${entity}`
    await registerTestDramas(app, [dramaId])
    const stage = await seedReferenceAsset(app, dramaId)
    const first = await seedReferenceAsset(app, dramaId)
    const second = await seedReferenceAsset(app, dramaId)
    const session = createDramaSession({ ...seedFeatureFilm(), dramaId })
    const sceneId = 'scene_001'
    const shotId = 'shot_stage'
    session.upsertShot({ id: shotId, episodeId: 'episode_001', sceneId, order: 0, description: '门口', createdAt: 1 })
    const roll = session.addProductionRoll(sceneId)!
    const production = session.getProductionShotsByRoll(roll.id)[0]!
    const entityId = entity === 'shot' ? shotId : production.id
    session.setShotStageReference(entityId, { stageReferenceAssetId: stage, ...(entity === 'productionShot' ? { openingImageSource: 'stage' as const } : {}) })
    await createAppDramaStore(app, dramaId).writeSnapshot(snapshotRowFromSession(session))

    const submit = (payload: object) => app.inject({
      method: 'POST', url: `/api/dramas/${dramaId}/image-gen/jobs`,
      payload: { prompt: '人物走向门口', targetAssetType: target, binding: { entity, entityId, sceneId }, ...payload },
    })
    const automatic = await submit({})
    expect(automatic.statusCode, automatic.body).toBe(200)
    expect(automatic.json().job.request).toMatchObject({ mode: 'image_to_image', referenceAssetIds: [stage] })
    const unsupported = await submit({ provider: 'fake-async' })
    expect(unsupported.statusCode, unsupported.body).toBe(400)
    expect(unsupported.body).toContain('image_to_image')
    const response = await submit({
      contentLanguage: language, referenceAssetIds: [first, stage, second, stage],
      brief: { references: ['first', 'duplicate stage', 'second', 'duplicate again'] },
    })
    expect(response.statusCode, response.body).toBe(200)
    const { job } = response.json()
    expect(job.request.mode).toBe('image_to_image')
    expect(job.request.binding.expectedStageReferenceAssetId).toBe(stage)
    expect(job.request.referenceAssetIds).toEqual([stage, first, second])
    expect(job.request.brief.references).toEqual([label, 'first', 'second'])
    expect(job.request.composedPrompt.startsWith(instruction)).toBe(true)
    expect(job.request.composedPrompt.indexOf(label)).toBeLessThan(job.request.composedPrompt.indexOf('first'))
    expect(job.request.composedPrompt.indexOf('first')).toBeLessThan(job.request.composedPrompt.indexOf('second'))
    await drainImageJobs(app)
    const completed = await app.inject(`/api/dramas/${dramaId}/image-gen/jobs/${job.id}`)
    expect(completed.json().job.status).toBe('succeeded')
    expect(completed.json().job.assetIds).toHaveLength(2)
    const restored = await readDramaSession(app.db, dramaId)
    if (entity === 'productionShot') {
      expect(restored.getProductionShot(production.id)).toMatchObject({ stageReferenceAssetId: stage, openingImageSource: 'stage' })
    } else {
      expect(restored.getShot(shotId)).toMatchObject({ stageReferenceAssetId: stage })
    }

    const edit = await submit({ mode: 'edit', referenceAssetIds: [first] })
    expect(edit.statusCode, edit.body).toBe(200)
    expect(edit.json().job.request.referenceAssetIds).toEqual([first])
    const wrongScene = await submit({ binding: { entity, entityId, sceneId: 'scene_002' } })
    expect(wrongScene.statusCode, wrongScene.body).toBe(400)
    expect(wrongScene.body).toContain('binding.sceneId')
    session.setShotStageReference(entityId, { stageReferenceAssetId: null })
    session.upsertProductionRoll({ ...roll, imageNodes: [{
      id: 'pimage_camera', sourceStageId: 'stage_camera', kind: 'upload', imageAssetId: stage,
      prompt: '', createdAt: 1, updatedAt: 1,
    }] })
    await createAppDramaStore(app, dramaId).writeSnapshot(snapshotRowFromSession(session))
    const selected = await submit({ referenceAssetIds: [first, stage], contentLanguage: language })
    expect(selected.statusCode, selected.body).toBe(200)
    expect(selected.json().job.request.referenceAssetIds).toEqual([stage, first])
    expect(selected.json().job.request.composedPrompt.startsWith(instruction)).toBe(true)
  })

  test('async provider: POST → running, first GET pending, second GET finalized', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { ...jobBody, provider: 'fake-async' },
    })
    expect(res.statusCode).toBe(200)
    const { job } = res.json()
    expect(job.status).toBe('queued')
    expect(job.assetIds).toBeNull()
    await drainImageJobs(app)

    const g1 = await app.inject({ method: 'GET', url: `/api/dramas/w1/image-gen/jobs/${job.id}` })
    expect(g1.json().job.status).toBe('running')
    const g2 = await app.inject({ method: 'GET', url: `/api/dramas/w1/image-gen/jobs/${job.id}` })
    expect(g2.json().job.status).toBe('succeeded')
    expect(g2.json().job.assetIds).toHaveLength(1)
    // Terminal reads do not re-poll.
    const g3 = await app.inject({ method: 'GET', url: `/api/dramas/w1/image-gen/jobs/${job.id}` })
    expect(g3.json().job.status).toBe('succeeded')
    expect(asyncProvider.polls()).toBe(2)
  })

  test('provider throw lands as job failed with PROVIDER_ERROR', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { ...jobBody, provider: 'fake-fail' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().job.status).toBe('queued')
    await drainImageJobs(app)
    const done = await app.inject({ method: 'GET', url: `/api/dramas/w1/image-gen/jobs/${res.json().job.id}` })
    expect(done.json().job).toMatchObject({
      status: 'failed',
      error: { code: 'PROVIDER_ERROR', message: 'provider exploded' },
    })
  })

  test('missing prompt → INVALID_BODY', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { targetAssetType: 'character_avatar' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
  })

  test('storyboard repaint persists its mask and the original image binding', async () => {
    const dramaId = 'w-sketch-edit'
    const store = createAppDramaStore(app, dramaId)
    await store.writeSnapshot(snapshotRowFromSession(createDramaSession({
      ...seedFeatureFilm(),
      dramaId,
      storyboardSketchByScene: { scene_002: true },
    })))
    const original = await seedReferenceAsset(app, dramaId)
    const mask = await seedReferenceAsset(app, dramaId)
    const binding = { entity: 'shot', entityId: 'shot_repaint', sceneId: 'scene_002', expectedAssetId: original }
    const submitted = await app.inject({
      method: 'POST',
      url: `/api/dramas/${dramaId}/image-gen/jobs`,
      payload: {
        ...jobBody,
        targetAssetType: 'storyboard_shot',
        mode: 'edit',
        referenceAssetIds: [original],
        maskAssetId: mask,
        binding,
      },
    })
    expect(submitted.statusCode).toBe(200)
    const { composedPrompt } = submitted.json().job.request
    expect(composedPrompt).toMatch(/粗粝.*构图草稿/)
    expect(composedPrompt).not.toContain('运镜箭头')
    await drainImageJobs(app)
    const completed = await app.inject(`/api/dramas/${dramaId}/image-gen/jobs/${submitted.json().job.id}`)
    expect(completed.json().job).toMatchObject({
      status: 'succeeded',
      request: { mode: 'edit', referenceAssetIds: [original], maskAssetId: mask, binding },
    })
  })

  test('bad targetAssetType → INVALID_BODY', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { ...jobBody, targetAssetType: 'bogus' },
    })
    expect(res.statusCode).toBe(400)
  })

  test('unknown provider → INVALID_BODY naming it', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { ...jobBody, provider: 'midjourney' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('midjourney')
  })

  test('reference assets resolve into provider input', async () => {
    let seenRefs = 0
    const probing: ImageGenProvider = {
      ...fakeSyncProvider('probe'),
      async generate(request) {
        seenRefs = request.references.length
        expect(request.references[0]!.data.equals(TINY_PNG)).toBe(true)
        return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
      },
    }
    const probeDir = mkdtempSync(join(tmpdir(), 'dreamloom-imagegen-probe-'))
    const probeApp = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(probeDir),
      imageGen: { providers: new Map([['probe', probing]]), defaultProvider: 'probe' },
    })
    await registerTestDramas(probeApp, DRAMA_IDS)
    try {
      const refId = await seedReferenceAsset(probeApp, 'wp')
      const res = await probeApp.inject({
        method: 'POST',
        url: '/api/dramas/wp/image-gen/jobs',
        payload: { ...jobBody, mode: 'image_to_image', referenceAssetIds: [refId] },
      })
      expect(res.statusCode).toBe(200)
      await drainImageJobs(probeApp)
      expect(seenRefs).toBe(1)
    } finally {
      await probeApp.close()
      rmSync(probeDir, { recursive: true, force: true })
    }
  })

  test('skip policy filters dangling references and aligned labels without blocking generation', async () => {
    const valid = await seedReferenceAsset(app, 'w1')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: {
        prompt: '雨夜中的角色',
        targetAssetType: 'production_shot',
        mode: 'image_to_image',
        referenceAssetIds: ['asset_missing', valid],
        referenceMissingPolicy: 'skip',
        brief: { references: ['失效参考', '有效参考'] },
      },
    })
    expect(res.statusCode).toBe(200)
    const request = res.json().job.request
    expect(request.referenceAssetIds).toEqual([valid])
    expect(request.brief.references).toEqual(['有效参考'])
    expect(request.brief.note).toContain('缺少参考图')
    expect(request.composedPrompt).toContain('有效参考')
    expect(request.composedPrompt).not.toContain('失效参考')
  })

  test('skip policy falls back to text_to_image when every reference is dangling', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: {
        prompt: '无参考也继续生成',
        targetAssetType: 'production_shot',
        mode: 'image_to_image',
        referenceAssetIds: ['asset_missing'],
        referenceMissingPolicy: 'skip',
        brief: { references: ['失效参考'] },
      },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().job.request).toMatchObject({
      mode: 'text_to_image',
      referenceAssetIds: [],
    })
    expect(res.json().job.request.brief.references).toEqual([])
    expect(res.json().job.request.brief.note).toContain('缺少参考图')
  })

  test('unknown reference asset → INVALID_BODY 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { ...jobBody, referenceAssetIds: ['asset_nope'] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('asset_nope')
  })

  test('jobs are drama-isolated and listed newest-first', async () => {
    await app.inject({ method: 'POST', url: '/api/dramas/w-list/image-gen/jobs', payload: jobBody })
    await app.inject({ method: 'POST', url: '/api/dramas/w-list/image-gen/jobs', payload: jobBody })
    const list = await app.inject({ method: 'GET', url: '/api/dramas/w-list/image-gen/jobs' })
    expect(list.statusCode).toBe(200)
    const jobs = list.json().jobs
    expect(jobs.length).toBeGreaterThanOrEqual(2)
    expect(jobs[0].createdAt).toBeGreaterThanOrEqual(jobs[1].createdAt)
    const other = await app.inject({ method: 'GET', url: '/api/dramas/w-nothing/image-gen/jobs' })
    expect(other.json().jobs).toEqual([])
    const foreign = await app.inject({ method: 'GET', url: `/api/dramas/w-nothing/image-gen/jobs/${jobs[0].id}` })
    expect(foreign.statusCode).toBe(404)
    expect(foreign.json().error.code).toBe('JOB_NOT_FOUND')
  })

  test('empty registry → PROVIDER_NOT_CONFIGURED', async () => {
    const bareDir = mkdtempSync(join(tmpdir(), 'dreamloom-imagegen-bare-'))
    const bare = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(bareDir),
    })
    await registerTestDramas(bare, DRAMA_IDS)
    try {
      const res = await bare.inject({ method: 'POST', url: '/api/dramas/w1/image-gen/jobs', payload: jobBody })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('PROVIDER_NOT_CONFIGURED')
    } finally {
      await bare.close()
      rmSync(bareDir, { recursive: true, force: true })
    }
  })

  test('mode unsupported by provider → INVALID_BODY', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { ...jobBody, provider: 'fake-async', mode: 'edit' },
    })
    expect(res.statusCode).toBe(400)
  })

  test('GET providers advertises configured providers and capabilities', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/image-gen/providers' })
    expect(res.statusCode).toBe(200)
    const { providers, defaultProvider } = res.json()
    expect(defaultProvider).toBe('fake')
    expect(providers.map((p: { id: string }) => p.id)).toEqual(['fake', 'fake-async', 'fake-fail'])
    expect(providers[0].capabilities).toMatchObject({
      modes: ['text_to_image', 'image_to_image', 'edit'],
      maxReferences: 4,
    })
  })

  test('refId + brief persist; the provider receives the composed prompt', async () => {
    let seenPrompt: string | null = null
    const recording: ImageGenProvider = {
      id: 'rec',
      capabilities: { ...fakeSyncProvider('rec').capabilities },
      async generate(request) {
        seenPrompt = request.prompt
        return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
      },
    }
    const recDir = mkdtempSync(join(tmpdir(), 'dreamloom-imagegen-rec-'))
    const recApp = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(recDir),
      imageGen: { providers: new Map([['rec', recording]]), defaultProvider: 'rec' },
    })
    await registerTestDramas(recApp, DRAMA_IDS)
    const brief = {
      artStyle: '黑色电影',
      set: '旧货码头',
      characters: ['林萧', '周正'],
      shots: ['海浪拍打码头', '灯塔亮起'],
    }
    try {
      const res = await recApp.inject({
        method: 'POST',
        url: '/api/dramas/wr/image-gen/jobs',
        payload: { ...jobBody, targetAssetType: 'storyboard_shot', prompt: '整卷分镜定稿', refId: 'scene_1', brief },
      })
      expect(res.statusCode).toBe(200)
      const { job } = res.json()
      await drainImageJobs(recApp)
      expect(job.request.refId).toBe('scene_1')
      expect(job.request.brief).toEqual(brief)
      expect(job.request.prompt).toBe('整卷分镜定稿')
      expect(job.request.composedPrompt).toBe(seenPrompt)
      expect(seenPrompt).toContain('美术风格:黑色电影')
      expect(seenPrompt).toContain('布景:旧货码头')
      expect(seenPrompt).toContain('角色:林萧、周正')
      expect(seenPrompt).toContain('镜头 1:海浪拍打码头')
      expect(seenPrompt).toContain('镜头 2:灯塔亮起')
      expect(seenPrompt).toContain('内容:整卷分镜定稿')
    } finally {
      await recApp.close()
      rmSync(recDir, { recursive: true, force: true })
    }
  })

  test('no-brief job keeps the raw prompt and records no composition', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { ...jobBody, targetAssetType: 'prop_image' },
    })
    expect(res.statusCode).toBe(200)
    const { request } = res.json().job
    expect(request.prompt).toBe(jobBody.prompt)
    expect(request.refId).toBeUndefined()
    expect(request.brief).toBeUndefined()
    expect(request.composedPrompt).toBeUndefined()
  })

  test('contentLanguage selects English image-composer scaffolding', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: {
        ...jobBody,
        targetAssetType: 'production_shot',
        prompt: 'Lin enters the harbor office',
        contentLanguage: 'en',
        brief: { artStyle: 'Noir', set: 'Harbor', characters: ['Lin'], shots: ['Wide shot'] },
      },
    })
    expect(res.statusCode).toBe(200)
    const { request } = res.json().job
    expect(request.contentLanguage).toBe('en')
    expect(request.composedPrompt).toBe([
      'Art style:Noir',
      'Set:Harbor',
      'Characters:Lin',
      'Shot 1:Wide shot',
      'Content:Lin enters the harbor office',
    ].join('\n'))
  })

  test('invalid refId / brief → INVALID_BODY', async () => {
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { ...jobBody, refId: 'r'.repeat(101) },
    })
    expect(r1.statusCode).toBe(400)
    const r2 = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { ...jobBody, brief: { shots: Array.from({ length: 25 }, (_, i) => `s${i}`) } },
    })
    expect(r2.statusCode).toBe(400)
    const r3 = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/image-gen/jobs',
      payload: { ...jobBody, brief: 'not-an-object' },
    })
    expect(r3.statusCode).toBe(400)
  })
})

describe('storeAsset shared helper', () => {
  test('isAssetType guards the known types', () => {
    expect(isAssetType('character_avatar')).toBe(true)
    expect(isAssetType('storyboard_shot')).toBe(true)
    expect(isAssetType('video_last_frame')).toBe(true)
    expect(isAssetType('bogus')).toBe(false)
    expect(isAssetType(42)).toBe(false)
  })
})

describe('POST /image-gen/agent-jobs', () => {
  let app: FastifyInstance
  let dir: string

  /** 从 ai/test 的 mock 推断结果类型,避免直接依赖(未声明的)@ai-sdk/provider 包。 */
  type GenerateResult = Awaited<ReturnType<MockLanguageModelV4['doGenerate']>>
  const USAGE: GenerateResult['usage'] = {
    inputTokens: { total: 0, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 0, text: undefined, reasoning: undefined },
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dreamloom-imagegen-agent-test-'))
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'submit_image_job', input: '{}' }],
          finishReason: { unified: 'tool-calls', raw: undefined },
          usage: USAGE,
          warnings: [],
        },
        {
          content: [{ type: 'text', text: 'ok' }],
          finishReason: { unified: 'stop', raw: undefined },
          usage: USAGE,
          warnings: [],
        },
      ],
    })
    app = await buildServer({
      dbPath: join(dir, 'route-agent.db'),
      assetStorage: createLocalObjectStorage(join(dir, 'route-agent-assets')),
      imageGen: { providers: new Map([['fake', fakeSyncProvider()]]), defaultProvider: 'fake' },
      agentLlm: {
        providers: new Map([
          ['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }],
        ]),
        defaultProvider: 'mock',
      },
    })
    await registerTestDramas(app, ['w-agent', 'w-agent2'])
  })

  afterAll(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('LLM 空选择时按 text_to_image 建 job', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-agent/image-gen/agent-jobs',
      payload: { prompt: '一杯咖啡', targetAssetType: 'prop_image' },
    })
    expect(res.statusCode).toBe(200)
    const job = res.json().job
    expect(job.status).toBe('queued')
    expect(job.request.mode).toBe('text_to_image')
    await drainImageJobs(app)
    const done = await app.inject({ method: 'GET', url: `/api/dramas/w-agent/image-gen/jobs/${job.id}` })
    expect(done.json().job.status).toBe('succeeded')
  })

  test('缺 prompt 返回 400 INVALID_BODY', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-agent2/image-gen/agent-jobs',
      payload: { targetAssetType: 'prop_image' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
  })
})
