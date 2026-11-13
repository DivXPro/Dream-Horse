import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { closeDb, createDb } from '../src/db/index.js'
import type { Db } from '../src/db/index.js'
import { imageGenJobs, videoGenJobs } from '../src/db/schema.js'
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
  test('image job: running → succeeded,资产入库', async () => {
    const service = new ImageGenService({
      db,
      storage: createLocalObjectStorage(join(tmp, 'img-assets')),
      config: { providers: new Map([['fake-async', fakeAsyncImageProvider()]]), defaultProvider: 'fake-async' },
    })
    const job = await service.createJob('w-sweep', {
      prompt: '码头夜景',
      targetAssetType: 'storyboard_shot',
    })
    expect(job.status).toBe('running')

    const row = async () =>
      (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]

    // 第一步:provider 仍 pending,任务保持 running。
    expect(await service.advanceRunningJobs()).toBe(1)
    expect((await row())?.status).toBe('running')

    // 第二步:provider 完成 → finalize 落资产。
    expect(await service.advanceRunningJobs()).toBe(1)
    const done = await row()
    expect(done?.status).toBe('succeeded')
    expect((done?.assetIdsJson as string[]).length).toBe(1)

    // 没有 running 任务时零推进。
    expect(await service.advanceRunningJobs()).toBe(0)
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
