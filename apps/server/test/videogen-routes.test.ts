import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { isAssetType } from '../src/storage/assets.js'
import type { VideoGenProvider } from '../src/videogen/types.js'
import { VideoGenError } from '../src/videogen/errors.js'

// Tiny mp4-ish payload (content doesn't matter; the service stores bytes as-is)
const TINY_MP4 = Buffer.from('00000018667479706d703432', 'hex')

// 1x1 transparent PNG for reference frames
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

function fakeAsyncProvider(id = 'fake-vid') {
  let polls = 0
  const provider: VideoGenProvider & { polls: () => number } = {
    id,
    polls: () => polls,
    capabilities: {
      modes: ['text_to_video', 'image_to_video'],
      aspectRatios: ['16:9', '9:16'],
      durationRange: [4, 15],
      resolutions: ['480p', '720p', '1080p'],
      maxFrames: 2,
      frameInput: 'url',
      supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: true },
      execution: 'async',
    },
    async generate() {
      return { kind: 'pending', providerTaskId: 'task_1' }
    },
    async checkTask(taskId: string) {
      polls += 1
      if (polls === 1) return { kind: 'pending', providerTaskId: taskId }
      return { kind: 'completed', videos: [{ data: TINY_MP4, mimeType: 'video/mp4', durationMs: 5000 }] }
    },
  }
  return provider
}

function fakeFailingProvider(id = 'fake-vid-fail'): VideoGenProvider {
  return {
    id,
    capabilities: {
      modes: ['text_to_video', 'image_to_video'],
      aspectRatios: ['16:9'],
      durationRange: [4, 8],
      resolutions: ['720p'],
      maxFrames: 1,
      frameInput: 'url',
      supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: false },
      execution: 'async',
    },
    async generate() {
      throw new VideoGenError('PROVIDER_ERROR', 'provider exploded')
    },
    async checkTask() {
      return { kind: 'pending', providerTaskId: 'never' }
    },
  }
}

async function seedFrameAsset(app: FastifyInstance, workspaceId: string): Promise<string> {
  const boundary = '----dreamloom-frame-boundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="frame.png"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    TINY_PNG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const res = await app.inject({
    method: 'POST',
    url: `/api/workspaces/${workspaceId}/assets?type=storyboard_shot`,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  })
  return res.json().assetId
}

const jobBody = {
  prompt: '镜头从海浪推向灯塔',
  mode: 'text_to_video',
  aspectRatio: '16:9',
  durationSec: 5,
  resolution: '720p',
}

describe('video-gen routes', () => {
  let app: FastifyInstance
  let dir: string
  const asyncProvider = fakeAsyncProvider()

  beforeAll(async () => {
    const providers = new Map<string, VideoGenProvider>([
      ['fake-vid', asyncProvider],
      ['fake-vid-fail', fakeFailingProvider()],
    ])
    dir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-test-'))
    app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(dir),
      videoGen: { providers, defaultProvider: 'fake-vid' },
    })
  })
  afterAll(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('GET providers advertises configured providers and capabilities', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/video-gen/providers' })
    expect(res.statusCode).toBe(200)
    const { providers, defaultProvider } = res.json()
    expect(defaultProvider).toBe('fake-vid')
    expect(providers.map((p: { id: string }) => p.id)).toEqual(['fake-vid', 'fake-vid-fail'])
    expect(providers[0].capabilities).toMatchObject({
      modes: ['text_to_video', 'image_to_video'],
      aspectRatios: ['16:9', '9:16'],
      durationRange: [4, 15],
      resolutions: ['480p', '720p', '1080p'],
      maxFrames: 2,
    })
  })

  test('async provider: POST → running, first GET pending, second GET finalized', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/workspaces/w1/video-gen/jobs', payload: jobBody })
    expect(res.statusCode).toBe(200)
    const { job } = res.json()
    expect(job).toMatchObject({ provider: 'fake-vid', status: 'running', error: null })
    expect(job.assetIds).toBeNull()

    const g1 = await app.inject({ method: 'GET', url: `/api/workspaces/w1/video-gen/jobs/${job.id}` })
    expect(g1.json().job.status).toBe('running')
    const g2 = await app.inject({ method: 'GET', url: `/api/workspaces/w1/video-gen/jobs/${job.id}` })
    expect(g2.json().job.status).toBe('succeeded')
    expect(g2.json().job.assetIds).toHaveLength(1)

    // Bytes round-trip through the existing asset GET route.
    const assetId = g2.json().job.assetIds[0]
    const vid = await app.inject({ method: 'GET', url: `/api/workspaces/w1/assets/${assetId}` })
    expect(vid.statusCode).toBe(200)
    expect(vid.headers['content-type']).toBe('video/mp4')
    expect(vid.rawPayload.equals(TINY_MP4)).toBe(true)
    // And the object is on disk (local backend).
    expect(existsSync(join(dir, assetId))).toBe(true)

    // Terminal reads do not re-poll.
    const g3 = await app.inject({ method: 'GET', url: `/api/workspaces/w1/video-gen/jobs/${job.id}` })
    expect(g3.json().job.status).toBe('succeeded')
    expect(asyncProvider.polls()).toBe(2)
  })

  test('provider throw lands as job failed with PROVIDER_ERROR', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w1/video-gen/jobs',
      payload: { ...jobBody, provider: 'fake-vid-fail' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().job).toMatchObject({
      status: 'failed',
      error: { code: 'PROVIDER_ERROR', message: 'provider exploded' },
    })
  })

  test('missing prompt → INVALID_BODY', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w1/video-gen/jobs',
      payload: { mode: 'text_to_video' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
  })

  test('bad resolution / durationSec → INVALID_BODY', async () => {
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w1/video-gen/jobs',
      payload: { ...jobBody, resolution: '8k' },
    })
    expect(r1.statusCode).toBe(400)
    const r2 = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w1/video-gen/jobs',
      payload: { ...jobBody, durationSec: 999 },
    })
    expect(r2.statusCode).toBe(400)
  })

  test('frames with text_to_video mode → INVALID_BODY', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w1/video-gen/jobs',
      payload: { ...jobBody, firstFrameAssetId: 'asset_x' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('image_to_video')
  })

  test('unknown provider → INVALID_BODY naming it', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w1/video-gen/jobs',
      payload: { ...jobBody, provider: 'sora' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('sora')
  })

  test('first frame asset resolves into provider input; shotId persists in request', async () => {
    let seen: { hasFrame: boolean; url: string | undefined } | null = null
    const probing: VideoGenProvider = {
      id: 'probe',
      capabilities: { ...fakeAsyncProvider().capabilities },
      async generate(request) {
        seen = { hasFrame: !!request.firstFrame, url: request.frameUrls?.first }
        return { kind: 'pending', providerTaskId: 'pt_1' }
      },
      async checkTask() {
        return { kind: 'completed', videos: [{ data: TINY_MP4, mimeType: 'video/mp4' }] }
      },
    }
    const probeDir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-probe-'))
    const probeApp = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(probeDir),
      videoGen: {
        providers: new Map([['probe', probing]]),
        defaultProvider: 'probe',
        publicBaseUrl: 'https://my.host',
      },
    })
    try {
      const frameId = await seedFrameAsset(probeApp, 'wp')
      const res = await probeApp.inject({
        method: 'POST',
        url: '/api/workspaces/wp/video-gen/jobs',
        payload: { ...jobBody, mode: 'image_to_video', shotId: 'shot_abc', firstFrameAssetId: frameId },
      })
      expect(res.statusCode).toBe(200)
      expect(seen).not.toBeNull()
      expect(seen!.hasFrame).toBe(true)
      expect(seen!.url).toBe(`https://my.host/api/workspaces/wp/assets/${frameId}`)
      const job = res.json().job
      expect(job.request.shotId).toBe('shot_abc')
      expect(job.request.firstFrameAssetId).toBe(frameId)
      // finalize on first read
      const g = await probeApp.inject({ method: 'GET', url: `/api/workspaces/wp/video-gen/jobs/${job.id}` })
      expect(g.json().job.status).toBe('succeeded')
      expect(g.json().job.request.mode).toBe('image_to_video')
    } finally {
      await probeApp.close()
      rmSync(probeDir, { recursive: true, force: true })
    }
  })

  test('unknown frame asset → INVALID_BODY 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w1/video-gen/jobs',
      payload: { ...jobBody, mode: 'image_to_video', firstFrameAssetId: 'asset_nope' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('asset_nope')
  })

  test('jobs are workspace-isolated and listed newest-first', async () => {
    await app.inject({ method: 'POST', url: '/api/workspaces/w-list/video-gen/jobs', payload: jobBody })
    await app.inject({ method: 'POST', url: '/api/workspaces/w-list/video-gen/jobs', payload: jobBody })
    const list = await app.inject({ method: 'GET', url: '/api/workspaces/w-list/video-gen/jobs' })
    expect(list.statusCode).toBe(200)
    const jobs = list.json().jobs
    expect(jobs.length).toBeGreaterThanOrEqual(2)
    expect(jobs[0].createdAt).toBeGreaterThanOrEqual(jobs[1].createdAt)
    const other = await app.inject({ method: 'GET', url: '/api/workspaces/w-nothing/video-gen/jobs' })
    expect(other.json().jobs).toEqual([])
    const foreign = await app.inject({ method: 'GET', url: `/api/workspaces/w-nothing/video-gen/jobs/${jobs[0].id}` })
    expect(foreign.statusCode).toBe(404)
    expect(foreign.json().error.code).toBe('JOB_NOT_FOUND')
  })

  test('empty registry → PROVIDER_NOT_CONFIGURED', async () => {
    const bareDir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-bare-'))
    const bare = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(bareDir),
    })
    try {
      const res = await bare.inject({ method: 'POST', url: '/api/workspaces/w1/video-gen/jobs', payload: jobBody })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('PROVIDER_NOT_CONFIGURED')
    } finally {
      await bare.close()
      rmSync(bareDir, { recursive: true, force: true })
    }
  })

  test('shot_video is a known asset type', () => {
    expect(isAssetType('shot_video')).toBe(true)
  })

  test('last frame unsupported by provider → INVALID_BODY', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w1/video-gen/jobs',
      payload: { ...jobBody, provider: 'fake-vid-fail', mode: 'image_to_video', lastFrameAssetId: 'asset_x' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('last frame')
  })
})
