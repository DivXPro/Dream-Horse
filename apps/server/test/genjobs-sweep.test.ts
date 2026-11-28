import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { closeDb, createDb } from '../src/db/index.js'
import type { Db } from '../src/db/index.js'
import { assets, imageGenJobs, videoGenJobs } from '../src/db/schema.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { ImageGenService } from '../src/imagegen/service.js'
import type { ImageGenProvider } from '../src/imagegen/types.js'
import { VideoGenService } from '../src/videogen/service.js'
import type { VideoGenProvider } from '../src/videogen/types.js'
import { createGenJobSweep } from '../src/genjobs.js'
import type { GenJobAdvancer } from '../src/genjobs.js'

// 执行器接缝的请求外推进:任务从 create 到终态全程不经 getJob/listJobs,
// 由 advanceRunningJobs(worker/定时器驱动的那一步)推进——这是多实例
// SaaS 下外置 worker 接管任务推进的最小单元。

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)
const TINY_MP4 = Buffer.from('0000001c667479706d703432000000006d70343269736f6d', 'hex')

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
let tmp: string
let db: Db

function fakeAsyncImageProvider(): ImageGenProvider {
  let polls = 0
  return {
    id: 'fake-async',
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
}

function fakeSyncImageProvider(onGenerate?: () => void): ImageGenProvider {
  return {
    id: 'fake-sync',
    capabilities: {
      modes: ['text_to_image'],
      sizeHandling: 'arbitrary',
      maxReferences: 0,
      supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
      execution: 'sync',
    },
    async generate() {
      onGenerate?.()
      return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
    },
  }
}

function fakeAsyncVideoProvider(): VideoGenProvider {
  let polls = 0
  return {
    id: 'fake-async-vid',
    capabilities: {
      modes: ['text_to_video'],
      aspectRatios: ['16:9'],
      durationRange: [4, 15],
      resolutions: ['720p'],
      maxFrames: 0,
      frameInput: 'url',
      supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: false, keyframes: false },
      execution: 'async',
    },
    async generate() {
      return { kind: 'pending', providerTaskId: 'task_v1' }
    },
    async checkTask(taskId: string) {
      polls += 1
      if (polls === 1) return { kind: 'pending', providerTaskId: taskId }
      return { kind: 'completed', videos: [{ data: TINY_MP4, mimeType: 'video/mp4', durationMs: 5000 }] }
    },
  }
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dreamloom-genjobs-'))
  db = createDb(join(tmp, 'app.db'), migrationsFolder)
})
afterAll(() => {
  closeDb(db)
  rmSync(tmp, { recursive: true, force: true })
})

describe('advanceRunningJobs:不经任何读取把任务推到终态', () => {
  test('同步生图创建时只入队,provider 由后台推进器调用', async () => {
    let calls = 0
    const service = new ImageGenService({
      db,
      storage: createLocalObjectStorage(join(tmp, 'sync-assets')),
      config: {
        providers: new Map([['fake-sync', fakeSyncImageProvider(() => { calls += 1 })]]),
        defaultProvider: 'fake-sync',
      },
    })
    const job = await service.createJob('w-sweep', {
      prompt: '同步生图',
      targetAssetType: 'storyboard_shot',
    })
    expect(job.status).toBe('queued')
    expect(calls).toBe(0)

    await service.advanceRunningJobs()
    expect(calls).toBe(1)
    expect((await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]?.status).toBe('succeeded')
  })

  test('排队重试中的临时上游错误不会作为任务错误暴露', async () => {
    const service = new ImageGenService({
      db,
      storage: createLocalObjectStorage(join(tmp, 'retry-assets')),
      config: { providers: new Map([['fake-sync', fakeSyncImageProvider()]]), defaultProvider: 'fake-sync' },
    })
    const job = await service.createJob('w-retry', {
      prompt: '重试中的角色形象',
      targetAssetType: 'character_avatar',
    })
    await db
      .update(imageGenJobs)
      .set({
        status: 'queued',
        attempt: 1,
        leaseUntil: Date.now() + 60_000,
        errorCode: 'PROVIDER_ERROR',
        errorMessage: 'openai 502: Post images/generations: EOF',
      })
      .where(eq(imageGenJobs.id, job.id))

    expect(await service.getJob('w-retry', job.id)).toMatchObject({
      status: 'queued',
      error: null,
    })
  })

  test('并发轮询完成时仅一个 worker 能收尾落资产', async () => {
    const releasePolls: (() => void)[] = []
    const provider: ImageGenProvider = {
      ...fakeAsyncImageProvider(),
      id: 'fake-concurrent',
      async checkTask(taskId: string) {
        await new Promise<void>((resolve) => releasePolls.push(resolve))
        return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
      },
    }
    const config = { providers: new Map([['fake-concurrent', provider]]), defaultProvider: 'fake-concurrent' }
    const storage = createLocalObjectStorage(join(tmp, 'concurrent-assets'))
    const first = new ImageGenService({ db, storage, config })
    const second = new ImageGenService({ db, storage, config })
    const job = await first.createJob('w-sweep', {
      prompt: '并发收尾',
      targetAssetType: 'storyboard_shot',
    })
    await first.advanceRunningJobs()

    const firstAdvance = first.advanceRunningJobs()
    await vi.waitFor(() => expect(releasePolls).toHaveLength(1))
    // 模拟 poll lease 到期后另一个 worker 接管;两个 provider 结果同时返回。
    await db.update(imageGenJobs).set({ leaseUntil: null }).where(eq(imageGenJobs.id, job.id))
    const secondAdvance = second.advanceRunningJobs()
    await vi.waitFor(() => expect(releasePolls).toHaveLength(2))
    releasePolls.forEach((release) => release())
    await Promise.all([firstAdvance, secondAdvance])

    const done = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]!
    expect(done.status).toBe('succeeded')
    const assetId = (done.assetIdsJson as string[])[0]!
    expect((await db.select().from(assets).where(eq(assets.id, assetId)))).toHaveLength(1)
  })

  test('同步僵尸任务重排队,异步提交结果未知时明确失败', async () => {
    const sync = new ImageGenService({
      db,
      storage: createLocalObjectStorage(join(tmp, 'stale-sync-assets')),
      config: { providers: new Map([['fake-sync', fakeSyncImageProvider()]]), defaultProvider: 'fake-sync' },
    })
    const syncJob = await sync.createJob('w-sweep', {
      prompt: '恢复同步任务',
      targetAssetType: 'storyboard_shot',
    })
    await db
      .update(imageGenJobs)
      .set({ status: 'running', attempt: 1, leaseUntil: null, updatedAt: Date.now() - 11 * 60_000 })
      .where(eq(imageGenJobs.id, syncJob.id))
    await sync.advanceRunningJobs()
    expect((await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, syncJob.id)))[0]).toMatchObject({
      status: 'queued',
      errorCode: 'JOB_RETRY',
    })

    const asyncService = new ImageGenService({
      db,
      storage: createLocalObjectStorage(join(tmp, 'stale-async-assets')),
      config: { providers: new Map([['fake-async', fakeAsyncImageProvider()]]), defaultProvider: 'fake-async' },
    })
    const asyncJob = await asyncService.createJob('w-sweep', {
      prompt: '恢复异步任务',
      targetAssetType: 'storyboard_shot',
    })
    await db
      .update(imageGenJobs)
      .set({ status: 'running', attempt: 1, leaseUntil: null, updatedAt: Date.now() - 11 * 60_000 })
      .where(eq(imageGenJobs.id, asyncJob.id))
    await asyncService.advanceRunningJobs()
    expect((await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, asyncJob.id)))[0]).toMatchObject({
      status: 'failed',
      errorCode: 'SUBMIT_UNKNOWN',
    })
  })

  test('image job: queued → succeeded,资产入库', async () => {
    const service = new ImageGenService({
      db,
      storage: createLocalObjectStorage(join(tmp, 'img-assets')),
      config: { providers: new Map([['fake-async', fakeAsyncImageProvider()]]), defaultProvider: 'fake-async' },
    })
    const job = await service.createJob('w-sweep', {
      prompt: '码头夜景',
      targetAssetType: 'storyboard_shot',
    })
    expect(job.status).toBe('queued')

    const row = async () =>
      (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]

    // 第一步:提交 provider,任务进入 running。
    expect(await service.advanceRunningJobs()).toBe(1)
    expect((await row())?.status).toBe('running')

    // 第二步:provider 仍 pending。
    expect(await service.advanceRunningJobs()).toBe(1)
    expect((await row())?.status).toBe('running')

    // 第三步:provider 完成 → finalize 落资产。
    expect(await service.advanceRunningJobs()).toBe(1)
    const done = await row()
    expect(done?.status).toBe('succeeded')
    expect((done?.assetIdsJson as string[]).length).toBe(1)

    // 没有 running 任务时零推进。
    expect(await service.advanceRunningJobs()).toBe(0)
  })

  test('同剧目最多运行 2 个图片任务，其余保持 queued 并等待空位', async () => {
    let generates = 0
    const provider: ImageGenProvider = {
      ...fakeAsyncImageProvider(),
      id: 'fake-queue',
      async generate() {
        generates += 1
        return { kind: 'pending', providerTaskId: `task_${generates}` }
      },
      async checkTask(taskId: string) {
        return { kind: 'pending', providerTaskId: taskId }
      },
    }
    const service = new ImageGenService({
      db,
      storage: createLocalObjectStorage(join(tmp, 'queue-assets')),
      config: { providers: new Map([['fake-queue', provider]]), defaultProvider: 'fake-queue' },
    })
    const dramaId = 'w-queue-5'
    const created = await Promise.all(
      Array.from({ length: 5 }, (_, index) => service.createJob(dramaId, {
        prompt: `排队分镜 ${index + 1}`,
        targetAssetType: 'storyboard_shot',
      })),
    )
    expect(created.every((job) => job.status === 'queued')).toBe(true)

    const statuses = async () =>
      (await db.select().from(imageGenJobs).where(eq(imageGenJobs.dramaId, dramaId)))
        .map((row) => row.status)
        .sort()

    expect(await service.advanceRunningJobs()).toBe(2)
    expect(generates).toBe(2)
    expect(await statuses()).toEqual(['queued', 'queued', 'queued', 'running', 'running'])

    expect(await service.advanceRunningJobs()).toBe(2)
    expect(generates).toBe(2)
    expect(await statuses()).toEqual(['queued', 'queued', 'queued', 'running', 'running'])

    const running = await db
      .select()
      .from(imageGenJobs)
      .where(and(eq(imageGenJobs.dramaId, dramaId), eq(imageGenJobs.status, 'running')))
    await db
      .update(imageGenJobs)
      .set({ status: 'succeeded', providerTaskId: null, leaseUntil: null })
      .where(eq(imageGenJobs.id, running[0]!.id))

    expect(await service.advanceRunningJobs()).toBe(2)
    expect(generates).toBe(3)
    expect(await statuses()).toEqual(['queued', 'queued', 'running', 'running', 'succeeded'])
  })

  test('video job: running → succeeded,资产入库', async () => {
    const service = new VideoGenService({
      db,
      storage: createLocalObjectStorage(join(tmp, 'vid-assets')),
      config: {
        providers: new Map([['fake-async-vid', fakeAsyncVideoProvider()]]),
        defaultProvider: 'fake-async-vid',
        frameExtractor: async () => null,
      },
    })
    const job = await service.createJob('w-sweep', { prompt: '空镜推进' })
    expect(job.status).toBe('running')

    expect(await service.advanceRunningJobs()).toBe(1)
    expect(await service.advanceRunningJobs()).toBe(1)

    const done = (await db.select().from(videoGenJobs).where(eq(videoGenJobs.id, job.id)))[0]
    expect(done?.status).toBe('succeeded')
    expect((done?.assetIdsJson as string[]).length).toBe(1)
  })

  test('视频任务轮询重试中的临时错误不会作为任务错误暴露', async () => {
    const service = new VideoGenService({
      db,
      storage: createLocalObjectStorage(join(tmp, 'video-retry-assets')),
      config: {
        providers: new Map([['fake-async-vid', fakeAsyncVideoProvider()]]),
        defaultProvider: 'fake-async-vid',
        frameExtractor: async () => null,
      },
    })
    const job = await service.createJob('w-video-retry', { prompt: '重试中的视频' })
    await db
      .update(videoGenJobs)
      .set({
        leaseUntil: Date.now() + 60_000,
        errorCode: 'PROVIDER_ERROR',
        errorMessage: 'openai 502: Post images/generations: EOF',
      })
      .where(eq(videoGenJobs.id, job.id))

    expect(await service.getJob('w-video-retry', job.id)).toMatchObject({
      status: 'running',
      error: null,
    })
  })

  test('视频提交失败直接进入 failed,不留无 task id 的 running', async () => {
    const provider: VideoGenProvider = {
      ...fakeAsyncVideoProvider(),
      id: 'fake-submit-fail',
      async generate() {
        throw new Error('submit failed')
      },
    }
    const service = new VideoGenService({
      db,
      storage: createLocalObjectStorage(join(tmp, 'failed-video-assets')),
      config: {
        providers: new Map([['fake-submit-fail', provider]]),
        defaultProvider: 'fake-submit-fail',
        frameExtractor: async () => null,
      },
    })
    const job = await service.createJob('w-sweep', { prompt: '提交失败' })
    expect(job.status).toBe('failed')
    expect(job.error?.code).toBe('PROVIDER_ERROR')
  })
})

describe('createGenJobSweep:定时驱动多个推进器', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  test('按间隔推进,stop 后不再推进', async () => {
    let calls = 0
    const advancer: GenJobAdvancer = {
      async advanceRunningJobs() {
        calls += 1
        return 0
      },
    }
    const sweep = createGenJobSweep([advancer], { intervalMs: 5 })
    sweep.start()
    await vi.waitFor(() => expect(calls).toBeGreaterThanOrEqual(2), { timeout: 1000, interval: 5 })
    sweep.stop()
    const atStop = calls
    await sleep(20)
    expect(calls).toBe(atStop)
  })

  test('一个推进器抛错不影响其他推进器与后续轮次', async () => {
    let goodCalls = 0
    const bad: GenJobAdvancer = {
      async advanceRunningJobs() {
        throw new Error('boom')
      },
    }
    const good: GenJobAdvancer = {
      async advanceRunningJobs() {
        goodCalls += 1
        return 0
      },
    }
    const errors: unknown[] = []
    const sweep = createGenJobSweep([bad, good], { intervalMs: 5, onError: (err) => errors.push(err) })
    sweep.start()
    await vi.waitFor(() => expect(goodCalls).toBeGreaterThanOrEqual(2), { timeout: 1000, interval: 5 })
    sweep.stop()
    expect(errors.length).toBe(goodCalls)
  })
})
