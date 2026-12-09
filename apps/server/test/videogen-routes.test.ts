import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { videoGenJobs } from '../src/db/schema.js'
import { buildServer } from '../src/server.js'
import { parseVideoBrief } from '../src/videogen/service.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { isAssetType, storeAsset } from '../src/storage/assets.js'
import type { VideoGenProvider, VideoGenRequest } from '../src/videogen/types.js'
import { VideoGenError } from '../src/videogen/errors.js'
import { createKlingVideoProvider } from '../src/videogen/providers/kling.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const DRAMA_IDS = ['w-degrade', 'w-list', 'w-nothing', 'w-roll', 'w-previews', 'w-tier', 'w-rejected-shoot', 'w1', 'wf', 'wp', 'wr']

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
    defaultModel: 'fake-standard-v1',
    polls: () => polls,
    capabilities: {
      modes: ['text_to_video', 'image_to_video'],
      aspectRatios: ['16:9', '9:16'],
      durationRange: [4, 15],
      resolutions: ['480p', '720p', '1080p'],
      maxFrames: 2,
      frameInput: 'bytes',
      supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: true, keyframes: false },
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
      supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: false, keyframes: false },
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

function fakeReferenceProvider(id = 'fake-refs') {
  const requests: VideoGenRequest[] = []
  const provider: VideoGenProvider = {
    id,
    capabilities: {
      modes: ['text_to_video', 'image_to_video'],
      aspectRatios: ['16:9'],
      durationRange: [4, 15],
      resolutions: ['720p'],
      maxFrames: 2,
      maxReferenceImages: 4,
      frameInput: 'bytes',
      supports: {
        seed: false,
        negativePrompt: false,
        watermark: false,
        audio: false,
        cameraFixed: false,
        lastFrame: false,
        keyframes: false,
        mixedReferences: true,
      },
      execution: 'async',
    },
    capabilitiesFor(model) {
      if (model === 'portrait-hd') {
        return { ...this.capabilities, resolutions: ['1080p'], durationRange: [8, 12], aspectRatios: ['9:16'] }
      }
      return this.capabilities
    },
    async generate(request) {
      requests.push(request)
      return { kind: 'pending', providerTaskId: 'refs_task' }
    },
    async checkTask(taskId) {
      return { kind: 'pending', providerTaskId: taskId }
    },
  }
  return { provider, requests }
}

async function seedAudioAsset(app: FastifyInstance, dramaId: string): Promise<string> {
  const boundary = '----dreamloom-audio-boundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="voice.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n`,
    ),
    Buffer.from('ID3'),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const res = await app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/assets?type=reference_audio`,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  })
  return res.json().assetId
}

async function seedFrameAsset(app: FastifyInstance, dramaId: string): Promise<string> {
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
    url: `/api/dramas/${dramaId}/assets?type=storyboard_shot`,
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
  const referenceProvider = fakeReferenceProvider()

  beforeAll(async () => {
    const providers = new Map<string, VideoGenProvider>([
      ['fake-vid', asyncProvider],
      ['fake-vid-fail', fakeFailingProvider()],
      [referenceProvider.provider.id, referenceProvider.provider],
    ])
    dir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-test-'))
    app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(dir),
      videoGen: {
        providers, defaultProvider: 'fake-vid', frameExtractor: async () => null,
        previewFrameExtractor: async (_video, positions) => positions.map((position) => Buffer.from(String(position))),
      },
    })
    await registerTestDramas(app, DRAMA_IDS)
  })
  afterAll(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('GET providers advertises configured providers and capabilities', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/video-gen/providers' })
    expect(res.statusCode).toBe(200)
    const { providers, defaultProvider } = res.json()
    expect(defaultProvider).toBe('fake-vid')
    expect(providers.map((p: { id: string }) => p.id)).toEqual([
      'fake-vid',
      'fake-vid-fail',
      'fake-refs',
    ])
    expect(providers[0].capabilities).toMatchObject({
      modes: ['text_to_video', 'image_to_video'],
      aspectRatios: ['16:9', '9:16'],
      durationRange: [4, 15],
      resolutions: ['480p', '720p', '1080p'],
      maxFrames: 2,
    })
    // Standard 使用 Provider 默认模型;未配置 Pro 时明确广告为不可用。
    expect(providers[0].modelModes).toEqual([
      {
        id: 'standard',
        label: 'Standard',
        model: 'fake-standard-v1',
        available: true,
        capabilities: providers[0].capabilities,
      },
      {
        id: 'pro',
        label: 'Pro',
        model: null,
        available: false,
        capabilities: providers[0].capabilities,
      },
    ])
  })

  test('ordinary references use the current avatar and default look, not cached brief ids', async () => {
    const avatar = await seedFrameAsset(app, 'w1')
    const styling = await seedFrameAsset(app, 'w1')
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/dramas/w1/characters/character_reference_authority',
      payload: {
        id: 'character_reference_authority',
        name: '林萧',
        color: 'slate',
        createdAt: 1,
        avatarAssetId: avatar,
        look: {
          id: 'look_default_character_reference_authority', name: '默认造型', stylingNote: '当前默认造型', isDefault: true,
          assets: [{ assetId: styling, role: 'reference', sortOrder: 0 }],
        },
      },
    })
    expect(saved.statusCode).toBe(204)

    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: {
        ...jobBody,
        provider: 'fake-refs',
        brief: {
          shotDescription: '林萧走过码头',
          camera: {},
          characters: [
            {
              characterId: 'character_reference_authority',
              name: '林萧',
              avatarAssetId: 'asset_stale_avatar',
              look: {
                stylingNote: '旧造型',
                assets: [{ assetId: 'asset_stale_styling', role: 'reference', sortOrder: 0 }],
              },
            },
          ],
          set: null,
        },
      },
    })
    expect(res.statusCode).toBe(200)
    const request = res.json().job.request as {
      referenceImageAssetIds: string[]
      referenceImageLabels: string[]
      brief: { characters: Record<string, unknown>[] }
    }
    expect(request.brief.characters[0]).toMatchObject({
      avatarAssetId: avatar,
      look: { stylingNote: '当前默认造型', assets: [{ assetId: styling, role: 'reference', sortOrder: 0 }] },
    })
    expect(request.referenceImageAssetIds).toHaveLength(1)
    expect(request.referenceImageAssetIds[0]).toMatch(/^asset_look_/)
    expect(request.referenceImageAssetIds[0]).not.toBe(avatar)
    expect(request.referenceImageAssetIds[0]).not.toBe(styling)
    expect(request.referenceImageLabels).toEqual(['角色「林萧」形象与造型参考'])
    expect(request.referenceImageAssetIds).not.toContain('asset_stale_avatar')
    expect(request.referenceImageAssetIds).not.toContain('asset_stale_styling')
  })

  test('legacy top-level brief styling fields normalize into look', () => {
    const character = parseVideoBrief({
      shotDescription: '林萧走过码头', camera: {}, set: null,
      characters: [{ name: '林萧', stylingAssetId: 'asset_legacy_look', stylingNote: '旧造型' }],
    }).characters[0]!
    expect(character.look).toEqual({
      stylingNote: '旧造型', assets: [{ assetId: 'asset_legacy_look', role: 'reference', sortOrder: 0 }],
    })
    expect(character).not.toHaveProperty('stylingAssetId')
    expect(character).not.toHaveProperty('stylingNote')
  })

  test('async provider: POST → running, first GET pending, second GET finalized', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/dramas/w1/video-gen/jobs', payload: jobBody })
    expect(res.statusCode).toBe(200)
    const { job } = res.json()
    expect(job).toMatchObject({ provider: 'fake-vid', status: 'running', error: null })
    expect(job.assetIds).toBeNull()

    const g1 = await app.inject({ method: 'GET', url: `/api/dramas/w1/video-gen/jobs/${job.id}` })
    expect(g1.json().job.status).toBe('running')
    const g2 = await app.inject({ method: 'GET', url: `/api/dramas/w1/video-gen/jobs/${job.id}` })
    expect(g2.json().job.status).toBe('succeeded')
    expect(g2.json().job.assetIds).toHaveLength(1)

    // Bytes round-trip through the existing asset GET route.
    const assetId = g2.json().job.assetIds[0]
    const vid = await app.inject({ method: 'GET', url: `/api/dramas/w1/assets/${assetId}` })
    expect(vid.statusCode).toBe(200)
    expect(vid.headers['content-type']).toBe('video/mp4')
    expect(vid.rawPayload.equals(TINY_MP4)).toBe(true)
    // And the object is on disk (local backend).
    expect(existsSync(join(dir, assetId))).toBe(true)

    // Terminal reads do not re-poll.
    const g3 = await app.inject({ method: 'GET', url: `/api/dramas/w1/video-gen/jobs/${job.id}` })
    expect(g3.json().job.status).toBe('succeeded')
    expect(asyncProvider.polls()).toBe(2)
  })

  test('resumes a model-less queued job with its execution adapter default after the catalog changes', async () => {
    const dramaId = 'w1'
    const providerId = 'legacy-video'
    const jobId = 'legacy-video-model-less'
    const frame = await seedFrameAsset(app, dramaId)
    const { provider, requests } = fakeReferenceProvider(providerId)
    const executionProvider: VideoGenProvider = {
      ...provider,
      defaultModel: 'legacy-model',
      async checkTask() {
        return { kind: 'completed', videos: [{ data: TINY_MP4, mimeType: 'video/mp4', durationMs: 5000 }] }
      },
    }
    const catalogProvider: VideoGenProvider = {
      ...executionProvider,
      defaultModel: 'new-model',
      models: [{ id: 'new-model', label: 'New model' }],
      capabilitiesFor: () => ({ ...provider.capabilities, frameInput: 'url' }),
    }
    const { providers, jobProviders } = app.videoGen
    app.videoGen.providers = new Map([...providers, [providerId, catalogProvider]])
    app.videoGen.jobProviders = new Map([...jobProviders ?? providers, [providerId, executionProvider]])
    const now = Date.now()
    try {
      await app.db.insert(videoGenJobs).values({
        id: jobId, dramaId, provider: providerId, status: 'submitting_video',
        requestJson: { ...jobBody, mode: 'image_to_video', firstFrameAssetId: frame, options: {} },
        prompt: jobBody.prompt, createdAt: now, updatedAt: now,
      })
      const url = `/api/dramas/${dramaId}/video-gen/jobs/${jobId}`
      const submitted = await app.inject(url)
      expect(submitted.json().job).toMatchObject({ status: 'running', error: null })
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ model: 'legacy-model', firstFrame: { data: TINY_PNG } })

      app.videoGen.providers = providers
      const completed = await app.inject(url)
      expect(completed.json().job).toMatchObject({ status: 'succeeded', error: null })
    } finally {
      app.videoGen.providers = providers
      if (jobProviders) app.videoGen.jobProviders = jobProviders
      else delete app.videoGen.jobProviders
    }
  })

  test('uses the interactive project frame for scene video jobs and rejects models without that frame', async () => {
    const created = await app.inject({
      method: 'POST', url: '/api/dramas', payload: { name: 'Portrait scenes', medium: 'interactive', aspectRatio: '9:16' },
    })
    expect(created.statusCode).toBe(201)
    const url = `/api/dramas/${created.json().id}/video-gen/jobs`
    const payload = { ...jobBody, sceneId: 'scene_portrait' }
    const response = await app.inject({ method: 'POST', url, payload })
    expect(response.statusCode).toBe(200)
    expect(response.json().job.request.aspectRatio).toBe('9:16')

    const unavailable = await app.inject({ method: 'POST', url, payload: { ...payload, provider: 'fake-vid-fail' } })
    expect(unavailable.statusCode).toBe(400)
    expect(unavailable.json().error.message).toContain('Unsupported video aspect ratio: 9:16')
  })

  test('provider throw lands as job failed with PROVIDER_ERROR', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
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
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { mode: 'text_to_video' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
  })

  test('bad resolution / durationSec → INVALID_BODY', async () => {
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, resolution: '8k' },
    })
    expect(r1.statusCode).toBe(400)
    const r2 = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, durationSec: 999 },
    })
    expect(r2.statusCode).toBe(400)
  })

  test.each([
    [{ resolution: '1080p' }, 'resolution'],
    [{ durationSec: 16 }, '4–15s'],
    [{ aspectRatio: '9:16' }, 'aspect ratio'],
    [{ provider: 'fake-vid-fail' }, 'public asset URL'],
  ])('first-frame preflight and submission reject unsupported settings %j before creating a job', async (overrides, message) => {
    const dramaId = 'w-rejected-shoot'
    const payload = {
      ...jobBody, provider: 'fake-refs', mode: 'image_to_video',
      firstFrameAssetId: await seedFrameAsset(app, dramaId),
      ...overrides,
    }
    const base = `/api/dramas/${dramaId}/video-gen`
    for (const endpoint of ['preflight', 'jobs']) {
      const response = await app.inject({ method: 'POST', url: `${base}/${endpoint}`, payload })
      expect(response.statusCode, response.body).toBe(400)
      expect(response.json().error).toMatchObject({ code: 'INVALID_BODY', message: expect.stringContaining(message) })
    }
    expect((await app.inject({ method: 'GET', url: `${base}/jobs` })).json().jobs).toEqual([])
  })

  test('an omitted shoot setting uses a value supported by the selected model', async () => {
    const payload = {
      provider: 'fake-refs', model: 'portrait-hd', mode: 'image_to_video',
      prompt: '码头', firstFrameAssetId: await seedFrameAsset(app, 'wp'),
    }
    const preflight = await app.inject({ method: 'POST', url: '/api/dramas/wp/video-gen/preflight', payload })
    expect(preflight.statusCode, preflight.body).toBe(200)
    const response = await app.inject({ method: 'POST', url: '/api/dramas/wp/video-gen/jobs', payload })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json().job.request).toMatchObject({ aspectRatio: '9:16', resolution: '1080p', durationSec: 8 })
    expect(referenceProvider.requests.at(-1)).toMatchObject({ aspectRatio: '9:16', resolution: '1080p', durationSec: 8 })
  })

  test('frames with text_to_video mode → INVALID_BODY', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, firstFrameAssetId: 'asset_x' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('image_to_video')
  })

  test('unknown provider → INVALID_BODY naming it', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, provider: 'sora' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('sora')
  })

  test('first frame asset resolves into provider input; shotId persists in request', async () => {
    let seen: { hasFrame: boolean; url: string | undefined } | null = null
    const probing: VideoGenProvider = {
      id: 'probe',
      capabilities: { ...fakeAsyncProvider().capabilities, frameInput: 'url' },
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
        frameExtractor: async () => null,
      },
    })
    await registerTestDramas(probeApp, DRAMA_IDS)
    try {
      const frameId = await seedFrameAsset(probeApp, 'wp')
      const res = await probeApp.inject({
        method: 'POST',
        url: '/api/dramas/wp/video-gen/jobs',
        payload: { ...jobBody, mode: 'image_to_video', shotId: 'shot_abc', firstFrameAssetId: frameId },
      })
      expect(res.statusCode).toBe(200)
      expect(seen).not.toBeNull()
      expect(seen!.hasFrame).toBe(true)
      expect(seen!.url).toBe(`https://my.host/api/dramas/wp/assets/${frameId}`)
      const job = res.json().job
      expect(job.request.shotId).toBe('shot_abc')
      expect(job.request.firstFrameAssetId).toBe(frameId)
      // finalize on first read
      const g = await probeApp.inject({ method: 'GET', url: `/api/dramas/wp/video-gen/jobs/${job.id}` })
      expect(g.json().job.status).toBe('succeeded')
      expect(g.json().job.request.mode).toBe('image_to_video')
    } finally {
      await probeApp.close()
      rmSync(probeDir, { recursive: true, force: true })
    }
  })

  test('a bytes provider can run image_to_video without a public base URL', async () => {
    let seen: VideoGenRequest | null = null
    const bytesProvider: VideoGenProvider = {
      id: 'bytes',
      capabilities: {
        modes: ['text_to_video', 'image_to_video'],
        aspectRatios: ['16:9'],
        durationRange: [4, 15],
        resolutions: ['720p'],
        maxFrames: 2,
        frameInput: 'bytes',
        supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: true, keyframes: false },
        execution: 'async',
      },
      async generate(request) {
        seen = request
        return { kind: 'pending', providerTaskId: 'bytes_task' }
      },
      async checkTask(taskId) {
        return { kind: 'pending', providerTaskId: taskId }
      },
    }
    const dir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-bytes-'))
    const bytesApp = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(dir),
      videoGen: { providers: new Map([['bytes', bytesProvider]]), defaultProvider: 'bytes', frameExtractor: async () => null },
    })
    await registerTestDramas(bytesApp, DRAMA_IDS)
    try {
      const frameId = await seedFrameAsset(bytesApp, 'wp')
      const payload = { ...jobBody, mode: 'image_to_video', firstFrameAssetId: frameId }
      const preflight = await bytesApp.inject({ method: 'POST', url: '/api/dramas/wp/video-gen/preflight', payload })
      expect(preflight.statusCode, preflight.body).toBe(200)
      const res = await bytesApp.inject({
        method: 'POST',
        url: '/api/dramas/wp/video-gen/jobs',
        payload,
      })
      expect(res.statusCode).toBe(200)
      expect(seen).not.toBeNull()
      expect(seen!.firstFrame).toBeDefined()
      expect(seen!.frameUrls).toBeUndefined()
    } finally {
      await bytesApp.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a bytes provider inlines reference images/audio without a public base URL', async () => {
    let seen: VideoGenRequest | null = null
    const bytesProvider: VideoGenProvider = {
      id: 'bytes-refs',
      capabilities: {
        modes: ['text_to_video', 'image_to_video'],
        aspectRatios: ['16:9', 'adaptive'],
        durationRange: [4, 30],
        resolutions: ['720p'],
        maxFrames: 2,
        frameInput: 'bytes',
        referenceAudioInput: 'bytes',
        supports: { seed: false, negativePrompt: false, watermark: false, audio: true, cameraFixed: false, lastFrame: true, keyframes: false, mixedReferences: false },
        execution: 'async',
        maxReferenceImages: 10,
        maxReferenceAudios: 10,
        maxTotalImages: 10,
        maxTotalReferences: 20,
      },
      async generate(request) {
        seen = request
        return { kind: 'pending', providerTaskId: 'bytes_refs_task' }
      },
      async checkTask(taskId) {
        return { kind: 'pending', providerTaskId: taskId }
      },
    }
    const dir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-bytes-refs-'))
    const bytesApp = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(dir),
      videoGen: {
        providers: new Map([
          ['bytes-refs', bytesProvider],
          ['kling-video', createKlingVideoProvider({
            apiKey: 'test',
            fetchFn: async () => new Response(Buffer.from('ID3'), {
              status: 200,
              headers: { 'content-type': 'audio/mpeg' },
            }),
          })],
        ]),
        defaultProvider: 'bytes-refs',
        frameExtractor: async () => null,
      },
    })
    await registerTestDramas(bytesApp, DRAMA_IDS)
    try {
      const img1 = await seedFrameAsset(bytesApp, 'wp')
      const img2 = await seedFrameAsset(bytesApp, 'wp')
      const audio = await seedAudioAsset(bytesApp, 'wp')
      const res = await bytesApp.inject({
        method: 'POST',
        url: '/api/dramas/wp/video-gen/jobs',
        payload: {
          ...jobBody,
          referenceImageAssetIds: [img1, img2],
          referenceAudioAssetIds: [audio],
          brief: {
            shotDescription: '参考资源测试', camera: {}, characters: [], set: null,
            references: ['角色甲', '角色乙'], note: '显性选择',
          },
        },
      })
      expect(res.statusCode).toBe(200)
      expect(seen).not.toBeNull()
      expect(seen!.referenceImageUrls).toBeUndefined()
      expect(seen!.referenceImages).toHaveLength(2)
      expect(seen!.referenceAudios?.[0]?.data).toBeDefined()
      expect(seen!.referenceAudios?.[0]?.url).toBeUndefined()
      expect(res.json().job.request.brief).toMatchObject({ references: ['角色甲', '角色乙'], note: '显性选择' })

      await bytesApp.inject({
        method: 'PUT',
        url: '/api/dramas/wp/characters/character_voice',
        payload: { id: 'character_voice', name: '林萧', color: '#fff', createdAt: Date.now() },
      })
      const selected = await bytesApp.inject({
        method: 'POST',
        url: '/api/dramas/wp/video-gen/providers/kling-video/preset-voices/select',
        payload: {
          voiceId: 'kling_voice',
          name: '清亮女声',
          previewUrl: 'https://cdn.klingai.com/voice.mp3',
          characterId: 'character_voice',
        },
      })
      expect(selected.statusCode).toBe(201)
      const autoVoice = await bytesApp.inject({
        method: 'POST',
        url: '/api/dramas/wp/video-gen/jobs',
        payload: {
          ...jobBody,
          brief: {
            shotDescription: '跨引擎音色参考', camera: {},
            characters: [{ characterId: 'character_voice', name: '林萧' }], set: null, references: [],
          },
        },
      })
      expect(autoVoice.statusCode).toBe(200)
      expect(seen!.referenceAudios?.at(-1)).toMatchObject({
        mimeType: 'audio/mpeg',
        label: '角色「林萧」音色参考',
      })
      expect(seen!.referenceAudios?.at(-1)?.data?.toString()).toBe('ID3')

      const skipped = await bytesApp.inject({
        method: 'POST',
        url: '/api/dramas/wp/video-gen/jobs',
        payload: {
          ...jobBody,
          referenceImageAssetIds: ['asset_missing', img1],
          referenceMissingPolicy: 'skip',
          brief: {
            shotDescription: '失效参考降级', camera: {}, characters: [], set: null,
            references: ['失效参考', '有效参考'],
          },
        },
      })
      expect(skipped.statusCode).toBe(200)
      expect(skipped.json().job.request.referenceImageAssetIds).toEqual([img1])
      expect(skipped.json().job.request.brief.references).toEqual(['有效参考'])
      expect(skipped.json().job.request.brief.note).toContain('缺少参考图')

      const strict = await bytesApp.inject({
        method: 'POST',
        url: '/api/dramas/wp/video-gen/jobs',
        payload: { ...jobBody, referenceImageAssetIds: ['asset_missing'] },
      })
      expect(strict.statusCode).toBe(400)

      rmSync(join(dir, img2))
      const fileMissing = await bytesApp.inject({
        method: 'POST',
        url: '/api/dramas/wp/video-gen/jobs',
        payload: {
          ...jobBody,
          referenceImageAssetIds: [img2],
          referenceMissingPolicy: 'skip',
          brief: { shotDescription: '文件失效', camera: {}, characters: [], set: null, references: ['失效文件'] },
        },
      })
      expect(fileMissing.statusCode).toBe(200)
      expect(fileMissing.json().job.request.referenceImageAssetIds ?? []).toEqual([])
      expect(fileMissing.json().job.request.brief.references).toEqual([])
      expect(fileMissing.json().job.request.brief.note).toContain('缺少参考图')
    } finally {
      await bytesApp.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('POST agent-jobs 保留安全参考,禁用二次自动拼接并记录未配置 LLM 降级', async () => {
    const provider: VideoGenProvider = {
      id: 'agent-video-route',
      capabilities: {
        modes: ['text_to_video', 'image_to_video'],
        aspectRatios: ['16:9', 'adaptive'],
        durationRange: [4, 30],
        resolutions: ['720p'],
        maxFrames: 2,
        frameInput: 'bytes',
        maxReferenceImages: 4,
        supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: true, keyframes: false, mixedReferences: true },
        execution: 'async',
      },
      async generate() {
        return { kind: 'pending', providerTaskId: 'agent_video_route_task' }
      },
      async checkTask(taskId) {
        return { kind: 'pending', providerTaskId: taskId }
      },
    }
    const agentDir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-agent-route-'))
    const agentApp = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(agentDir),
      videoGen: { providers: new Map([['agent-video-route', provider]]), defaultProvider: 'agent-video-route', frameExtractor: async () => null },
    })
    await registerTestDramas(agentApp, ['w-agent-video'])
    try {
      const anchor = await seedFrameAsset(agentApp, 'w-agent-video')
      const res = await agentApp.inject({
        method: 'POST',
        url: '/api/dramas/w-agent-video/video-gen/agent-jobs',
        payload: {
          ...jobBody,
          referenceImageAssetIds: [anchor],
          brief: {
            shotDescription: 'Agent 路由', camera: {}, characters: [], set: null, references: ['布景锚点'],
          },
        },
      })
      expect(res.statusCode).toBe(200)
      expect(res.json().job.request).toMatchObject({
        referenceImageAssetIds: [anchor],
        autoReferences: false,
        brief: { references: ['布景锚点'] },
      })
      expect(res.json().job.request.brief.note).toContain('未配置 Agent LLM')
    } finally {
      await agentApp.close()
      rmSync(agentDir, { recursive: true, force: true })
    }
  })

  test('unknown frame asset → INVALID_BODY 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, mode: 'image_to_video', firstFrameAssetId: 'asset_nope' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('asset_nope')
  })

  test('roll previews include the latest playable version per roll beyond the recent jobs limit', async () => {
    const insert = (id: string, requestJson: object, createdAt: number, dramaId = 'w-previews') => ({
      id, dramaId, provider: 'fake-vid', status: 'succeeded' as const, requestJson,
      assetIdsJson: [`video_${id}`], lastFrameAssetId: `still_${id}`, createdAt, updatedAt: createdAt,
    })
    await app.db.insert(videoGenJobs).values([
      insert('first', { rollId: 'proll_a' }, 1),
      insert('latest', { rollId: 'proll_a' }, 2),
      { ...insert('failed', { rollId: 'proll_a' }, 3), status: 'failed' },
      insert('legacy', { sceneId: 'scene_001' }, 4),
      insert('foreign', { rollId: 'proll_a' }, 5, 'w-list'),
      ...Array.from({ length: 101 }, (_, index) =>
        insert(`shot_${index}`, { shotId: `shot_${index}` }, index + 10)),
    ])

    const response = await app.inject({ method: 'GET', url: '/api/dramas/w-previews/video-gen/roll-previews' })
    expect(response.statusCode).toBe(200)
    expect(response.json().previews).toEqual([
      { sceneId: 'scene_001', jobId: 'legacy', videoAssetId: 'video_legacy', lastFrameAssetId: 'still_legacy', createdAt: 4 },
      { rollId: 'proll_a', jobId: 'latest', videoAssetId: 'video_latest', lastFrameAssetId: 'still_latest', createdAt: 2 },
    ])

    const history = await app.inject({ method: 'GET', url: '/api/dramas/w-previews/video-gen/roll-previews?include=history' })
    expect(history.statusCode).toBe(200)
    expect(history.json().previews.map(({ jobId }: { jobId: string }) => jobId)).toEqual(['legacy', 'latest', 'first'])
  })

  test('filmstrip samples are ordered, evenly spaced and reused across card widths', async () => {
    const dramaId = 'w-previews'
    const { assetId } = await storeAsset(app, { dramaId, type: 'shot_video', buffer: TINY_MP4, mimeType: 'video/mp4' })
    const url = `/api/dramas/${dramaId}/video-gen/preview-frames/${assetId}`
    const load = (count: number) => app.inject({ method: 'GET', url: `${url}?count=${count}` })

    const single = await load(1)
    expect(single.statusCode).toBe(200)
    const full = await load(6)
    expect(full.statusCode).toBe(200)
    const ids: string[] = full.json().frameAssetIds
    expect(new Set(ids).size).toBe(6)
    const samples = await Promise.all(ids.map((id) => app.storage.get(id)))
    expect(samples.map((sample) => Number(sample?.toString()))).toEqual([0.1, 0.26, 0.42, 0.58, 0.74, 0.9])
    expect((await load(1)).json()).toEqual(single.json())
    expect((await load(2)).json().frameAssetIds).toEqual([ids[0], ids[5]])
    expect((await load(7)).statusCode).toBe(400)
    const foreignUrl = url.replace('w-previews', 'w-list')
    expect((await app.inject({ method: 'GET', url: `${foreignUrl}?count=1` })).statusCode).toBe(404)

    expect((await app.inject({ method: 'DELETE', url: `/api/dramas/${dramaId}/assets/${assetId}` })).statusCode).toBe(204)
    for (const id of [...ids, ...single.json().frameAssetIds]) {
      expect(await app.storage.get(id)).toBeNull()
    }
  })

  test('deleting a video version reaps its frames after the last job reference is removed', async () => {
    const dramaId = 'w-previews'
    const { assetId } = await storeAsset(app, { dramaId, type: 'shot_video', buffer: TINY_MP4, mimeType: 'video/mp4' })
    const base = `/api/dramas/${dramaId}`
    await app.db.insert(videoGenJobs).values(['preview-delete-first', 'preview-delete-last'].map((id) => ({
      id, dramaId, provider: 'fake-vid', status: 'succeeded' as const,
      requestJson: { rollId: 'proll_delete' }, assetIdsJson: [assetId], createdAt: 8, updatedAt: 8,
    })))
    const create = await app.inject({
      method: 'GET', url: `${base}/video-gen/preview-frames/${assetId}?count=2`,
    })
    expect(create.statusCode).toBe(200)
    const frameIds: string[] = create.json().frameAssetIds
    const removeJob = (id: string) => app.inject({ method: 'DELETE', url: `${base}/video-gen/jobs/${id}` })
    const getAsset = (id: string) => app.inject({ method: 'GET', url: `${base}/assets/${id}` })
    expect((await app.inject({ method: 'DELETE', url: `${base}/assets/${assetId}` })).statusCode).toBe(409)
    expect((await app.inject({ method: 'DELETE', url: `${base}/assets/${frameIds[0]}` })).statusCode).toBe(409)
    expect((await removeJob('preview-delete-first')).statusCode).toBe(204)
    expect((await getAsset(frameIds[0]!)).statusCode).toBe(200)
    expect((await removeJob('preview-delete-last')).statusCode).toBe(204)
    for (const id of [assetId, ...frameIds]) {
      expect((await getAsset(id)).statusCode).toBe(404)
      expect(await app.storage.get(id)).toBeNull()
    }
  })

  test('deleting a video preserves a preview frame reused as a generation input', async () => {
    const dramaId = 'w-previews'
    const { assetId } = await storeAsset(app, { dramaId, type: 'shot_video', buffer: TINY_MP4, mimeType: 'video/mp4' })
    const base = `/api/dramas/${dramaId}`
    const create = await app.inject({ method: 'GET', url: `${base}/video-gen/preview-frames/${assetId}?count=2` })
    expect(create.statusCode).toBe(200)
    const [reused, unreferenced] = create.json().frameAssetIds as [string, string]
    await app.db.insert(videoGenJobs).values({
      id: 'preview-frame-reused', dramaId, provider: 'fake-vid', status: 'running',
      requestJson: { firstFrameAssetId: reused }, createdAt: 9, updatedAt: 9,
    })

    expect((await app.inject({ method: 'DELETE', url: `${base}/assets/${assetId}` })).statusCode).toBe(204)
    expect((await app.inject({ method: 'GET', url: `${base}/assets/${reused}` })).statusCode).toBe(200)
    expect(await app.storage.get(reused)).not.toBeNull()
    expect(await app.storage.get(unreferenced)).toBeNull()
  })

  test('jobs are drama-isolated and listed newest-first', async () => {
    await app.inject({ method: 'POST', url: '/api/dramas/w-list/video-gen/jobs', payload: jobBody })
    await app.inject({ method: 'POST', url: '/api/dramas/w-list/video-gen/jobs', payload: jobBody })
    const list = await app.inject({ method: 'GET', url: '/api/dramas/w-list/video-gen/jobs' })
    expect(list.statusCode).toBe(200)
    const jobs = list.json().jobs
    expect(jobs.length).toBeGreaterThanOrEqual(2)
    expect(jobs[0].createdAt).toBeGreaterThanOrEqual(jobs[1].createdAt)
    const other = await app.inject({ method: 'GET', url: '/api/dramas/w-nothing/video-gen/jobs' })
    expect(other.json().jobs).toEqual([])
    const foreign = await app.inject({ method: 'GET', url: `/api/dramas/w-nothing/video-gen/jobs/${jobs[0].id}` })
    expect(foreign.statusCode).toBe(404)
    expect(foreign.json().error.code).toBe('JOB_NOT_FOUND')
  })

  test('empty registry → PROVIDER_NOT_CONFIGURED', async () => {
    const bareDir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-bare-'))
    const bare = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(bareDir),
    })
    await registerTestDramas(bare, DRAMA_IDS)
    try {
      const res = await bare.inject({ method: 'POST', url: '/api/dramas/w1/video-gen/jobs', payload: jobBody })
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
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, provider: 'fake-vid-fail', mode: 'image_to_video', lastFrameAssetId: 'asset_x' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('last frame')
  })

  test('brief composes the prompt server-side and persists audit fields', async () => {
    let seenPrompt: string | null = null
    const recording: VideoGenProvider = {
      id: 'rec',
      capabilities: { ...fakeAsyncProvider().capabilities },
      async generate(request) {
        seenPrompt = request.prompt
        return { kind: 'pending', providerTaskId: 'rec_1' }
      },
      async checkTask() {
        return { kind: 'completed', videos: [{ data: TINY_MP4, mimeType: 'video/mp4' }] }
      },
    }
    const recDir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-rec-'))
    const recApp = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(recDir),
      // No composer in the hand-built config → service falls back to template.
      videoGen: { providers: new Map([['rec', recording]]), defaultProvider: 'rec', frameExtractor: async () => null },
    })
    await registerTestDramas(recApp, DRAMA_IDS)
    const brief = {
      shotDescription: '林晚把文件摔在桌上',
      camera: { movement: '推', framing: '中景' },
      characters: [{ name: '林晚', appearance: '短发,黑色西装' }],
      set: { name: '会议室', description: '落地玻璃窗' },
    }
    try {
      const res = await recApp.inject({
        method: 'POST',
        url: '/api/dramas/wr/video-gen/jobs',
        payload: { ...jobBody, prompt: '她摔下文件', brief },
      })
      expect(res.statusCode).toBe(200)
      // The provider received the composed prompt, not the raw one.
      expect(seenPrompt).toContain('布景:会议室,落地玻璃窗')
      expect(seenPrompt).toContain('角色:林晚,短发,黑色西装')
      expect(seenPrompt).toContain('镜头:推镜头,中景')
      expect(seenPrompt).toContain('内容:她摔下文件')
      const job = res.json().job
      // Raw prompt is kept; composed result + engine are recorded for audit.
      expect(job.request.prompt).toBe('她摔下文件')
      expect(job.request.composedPrompt).toBe(seenPrompt)
      expect(job.request.composerEngine).toBe('template')
      expect(job.request.brief).toMatchObject({ shotDescription: '林晚把文件摔在桌上' })
    } finally {
      await recApp.close()
      rmSync(recDir, { recursive: true, force: true })
    }
  })

  test('no-brief job sends the raw prompt and records no composition fields', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/dramas/w1/video-gen/jobs', payload: jobBody })
    expect(res.statusCode).toBe(200)
    const { request } = res.json().job
    expect(request.prompt).toBe(jobBody.prompt)
    expect(request.composedPrompt).toBeUndefined()
    expect(request.composerEngine).toBeUndefined()
    expect(request.brief).toBeUndefined()
  })

  test('contentLanguage reaches the video composer and is persisted for audit', async () => {
    let seenPrompt = ''
    const recording: VideoGenProvider = {
      ...fakeAsyncProvider('rec-language'),
      async generate(request) {
        seenPrompt = request.prompt
        return { kind: 'pending', providerTaskId: 'language_task' }
      },
    }
    const languageDir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-language-'))
    const languageApp = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(languageDir),
      videoGen: {
        providers: new Map([['rec-language', recording]]),
        defaultProvider: 'rec-language',
        frameExtractor: async () => null,
      },
    })
    await registerTestDramas(languageApp, ['w-language'])
    try {
      const res = await languageApp.inject({
        method: 'POST',
        url: '/api/dramas/w-language/video-gen/jobs',
        payload: {
          ...jobBody,
          prompt: 'She throws the file onto the table',
          contentLanguage: 'en',
          brief: {
            shotDescription: 'She throws the file onto the table',
            camera: { movement: 'push in', framing: 'medium shot' },
            characters: [{ name: 'Lin', appearance: 'short hair, black suit' }],
            set: { name: 'Meeting room', description: 'glass wall' },
          },
        },
      })
      expect(res.statusCode).toBe(200)
      expect(seenPrompt).toContain('Set:Meeting room,glass wall')
      expect(seenPrompt).toContain('Camera:push in camera movement,medium shot')
      expect(seenPrompt).toContain('Content:She throws the file onto the table')
      expect(seenPrompt).not.toContain('场景:')
      expect(res.json().job.request.contentLanguage).toBe('en')
    } finally {
      await languageApp.close()
      rmSync(languageDir, { recursive: true, force: true })
    }
  })

  test('invalid brief → INVALID_BODY', async () => {
    const tooMany = {
      shotDescription: 'x',
      characters: Array.from({ length: 9 }, (_, i) => ({ name: `c${i}` })),
    }
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, brief: tooMany },
    })
    expect(r1.statusCode).toBe(400)
    const r2 = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, brief: { shotDescription: 'x', characters: [{ name: 'n'.repeat(101) }] } },
    })
    expect(r2.statusCode).toBe(400)
    const r3 = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, brief: 'not-an-object' },
    })
    expect(r3.statusCode).toBe(400)
    const r4 = await app.inject({
      method: 'POST', url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, brief: { shotDescription: 'x', characters: [], note: 'n'.repeat(201) } },
    })
    expect(r4.statusCode).toBe(400)
    const r5 = await app.inject({
      method: 'POST', url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, brief: { shotDescription: 'x', characters: [], references: Array.from({ length: 17 }, () => 'ref') } },
    })
    expect(r5.statusCode).toBe(400)
  })

  test('roll job: sceneId/timeline/artStyle persist and compose into the prompt', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-roll/video-gen/jobs',
      payload: {
        ...jobBody,
        sceneId: 'scene_1',
        artStyle: '黑色电影',
        productionLevel: 'classic',
        durationSec: 15,
        timeline: [
          { text: '海浪拍打码头', durationSec: 5, shotId: 'shot_1' },
          { text: '灯塔亮起', durationSec: 10 },
        ],
      },
    })
    expect(res.statusCode).toBe(200)
    const { job } = res.json()
    expect(job.request.sceneId).toBe('scene_1')
    expect(job.request.rollId).toBeUndefined()
    expect(job.request.artStyle).toBe('黑色电影')
    expect(job.request.productionLevel).toBe('classic')
    expect(job.request.timeline).toEqual([
      { text: '海浪拍打码头', durationSec: 5, shotId: 'shot_1' },
      { text: '灯塔亮起', durationSec: 10 },
    ])
    // No brief shipped → a minimal brief is synthesized so the template still
    // emits the 美术风格 + 镜头表 lines (main app falls back to the template).
    expect(job.request.composedPrompt).toContain('美术风格:黑色电影')
    expect(job.request.composedPrompt).toContain('镜头表:2 个镜头,共 15 秒。')
    expect(job.request.composedPrompt).toContain('1. 5s 海浪拍打码头')
    expect(job.request.composedPrompt).toContain('2. 10s 灯塔亮起')
    expect(job.request.composerEngine).toBe('template')
  })

  test('manual roll composition carries the current timeline instead of the brief’s stale shots', async () => {
    const timeline = [
      { text: '从桌面推到背面朝上的工牌，让注销章进入清晰焦点。', shotId: 'pshot_reveal' },
      { text: '她说「不是今天注销的」。等原句说完，留一秒看对手收回手。最后工牌留在桌上。', shotId: 'pshot_close' },
    ]
    const response = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-roll/video-gen/jobs',
      payload: {
        ...jobBody,
        provider: referenceProvider.provider.id,
        sceneId: 'scene_1',
        prompt: '让观众发现工牌早已注销',
        timeline,
        brief: { shotDescription: '车站', camera: {}, characters: [], set: null, shots: [{ text: '旧版结尾：她带走工牌。' }] },
      },
    })

    expect(response.statusCode).toBe(200)
    const { request } = response.json().job
    expect(request.timeline).toEqual(timeline)
    expect(referenceProvider.requests.at(-1)?.prompt).toBe(request.composedPrompt)
    expect(request.composedPrompt).toContain(`1. ${timeline[0]!.text}\n2. ${timeline[1]!.text}`)
    expect(request.composedPrompt).not.toContain('旧版结尾')
  })

  test('roll job 手动关键帧:keyframeAssetId 落库;provider 不支持多关键帧时降级为首帧+文本时间轴', async () => {
    // 两个关键帧素材(有图分镜的分镜图)。
    const kf1 = await seedFrameAsset(app, 'w-roll')
    const kf2 = await seedFrameAsset(app, 'w-roll')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-roll/video-gen/jobs',
      payload: {
        ...jobBody,
        mode: 'image_to_video',
        sceneId: 'scene_1',
        durationSec: 10,
        timeline: [
          { text: '海浪拍打码头', durationSec: 5, shotId: 'shot_1', keyframeAssetId: kf1 },
          { text: '灯塔亮起', durationSec: 5, shotId: 'shot_2', keyframeAssetId: kf2 },
        ],
      },
    })
    expect(res.statusCode).toBe(200)
    const { job } = res.json()
    // keyframeAssetId 随 timeline 落库(审计/ UI 明示)。
    expect(job.request.timeline).toEqual([
      { text: '海浪拍打码头', durationSec: 5, shotId: 'shot_1', keyframeAssetId: kf1 },
      { text: '灯塔亮起', durationSec: 5, shotId: 'shot_2', keyframeAssetId: kf2 },
    ])
    // fake-vid 不支持多关键帧 → 降级:首个关键帧作首帧,其余仅留文本时间轴。
    expect(job.request.firstFrameAssetId).toBe(kf1)
    expect(job.request.lastFrameAssetId).toBeUndefined()
    expect(job.request.keyframeDegraded).toBe(true)
  })

  test('roll job 手动关键帧:显式 firstFrameAssetId 优先于关键帧降级;无关键帧不标降级', async () => {
    const kf1 = await seedFrameAsset(app, 'w-roll')
    const explicit = await seedFrameAsset(app, 'w-roll')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-roll/video-gen/jobs',
      payload: {
        ...jobBody,
        mode: 'image_to_video',
        sceneId: 'scene_1',
        firstFrameAssetId: explicit,
        durationSec: 5,
        timeline: [{ text: '海浪拍打码头', durationSec: 5, keyframeAssetId: kf1 }],
      },
    })
    expect(res.statusCode).toBe(200)
    const { job } = res.json()
    expect(job.request.firstFrameAssetId).toBe(explicit)
    expect(job.request.keyframeDegraded).toBe(true)

    const plain = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-roll/video-gen/jobs',
      payload: { ...jobBody, sceneId: 'scene_1', timeline: [{ text: 'x', durationSec: 5 }] },
    })
    expect(plain.statusCode).toBe(200)
    expect(plain.json().job.request.keyframeDegraded).toBeUndefined()
  })

  test('roll job 手动关键帧:坏 keyframeAssetId → 400', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, timeline: [{ text: 'x', durationSec: 5, keyframeAssetId: 42 }] },
    })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error.message).toContain('keyframeAssetId')
  })

  test('roll job: rollId 透传落库;坏 rollId → 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-roll/video-gen/jobs',
      payload: {
        ...jobBody,
        sceneId: 'scene_1',
        rollId: 'proll_1',
        timeline: [{ text: '海浪拍打码头', durationSec: 5 }],
      },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().job.request.rollId).toBe('proll_1')

    const bad = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, rollId: 'r'.repeat(101) },
    })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error.message).toContain('rollId')
  })

  test('roll job validation: bad timeline / productionLevel / sceneId → 400', async () => {
    const tooLong = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: {
        ...jobBody,
        timeline: Array.from({ length: 25 }, (_, i) => ({ text: `镜${i}`, durationSec: 1 })),
      },
    })
    expect(tooLong.statusCode).toBe(400)
    const badDuration = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, timeline: [{ text: 'x', durationSec: 0 }] },
    })
    expect(badDuration.statusCode).toBe(400)
    const badLevel = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, productionLevel: 'deluxe' },
    })
    expect(badLevel.statusCode).toBe(400)
    expect(badLevel.json().error.message).toContain('productionLevel')
    const badScene = await app.inject({
      method: 'POST',
      url: '/api/dramas/w1/video-gen/jobs',
      payload: { ...jobBody, sceneId: 's'.repeat(101) },
    })
    expect(badScene.statusCode).toBe(400)
  })

  test('productionLevel ultra picks the env-overridden tier model; classic stays default', async () => {
    process.env['VIDEO_GEN_ULTRA_MODEL_FAKE_VID'] = 'fake-ultra-v1'
    try {
      const advertised = await app.inject({ method: 'GET', url: '/api/dramas/w-tier/video-gen/providers' })
      expect(advertised.json().providers[0].modelModes[1]).toMatchObject({
        id: 'pro',
        label: 'Pro',
        model: 'fake-ultra-v1',
        available: true,
      })

      const ultra = await app.inject({
        method: 'POST',
        url: '/api/dramas/w-tier/video-gen/jobs',
        payload: { ...jobBody, productionLevel: 'ultra' },
      })
      expect(ultra.statusCode).toBe(200)
      expect(ultra.json().job.model).toBe('fake-ultra-v1')
      expect(ultra.json().job.request.model).toBe('fake-ultra-v1')

      const classic = await app.inject({
        method: 'POST',
        url: '/api/dramas/w-tier/video-gen/jobs',
        payload: { ...jobBody, productionLevel: 'classic' },
      })
      expect(classic.json().job.model).toBeNull()

      // An explicit model always wins over the tier mapping.
      const explicit = await app.inject({
        method: 'POST',
        url: '/api/dramas/w-tier/video-gen/jobs',
        payload: { ...jobBody, productionLevel: 'ultra', model: 'hand-picked' },
      })
      expect(explicit.json().job.model).toBe('hand-picked')
    } finally {
      delete process.env['VIDEO_GEN_ULTRA_MODEL_FAKE_VID']
    }
  })

  test('finalize extracts the last frame into a video_last_frame asset', async () => {
    const frameDir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-frame-'))
    let frameApp: Awaited<ReturnType<typeof buildServer>> | undefined
    try {
      frameApp = await buildServer({
        dbPath: ':memory:',
        assetStorage: createLocalObjectStorage(frameDir),
        videoGen: {
          providers: new Map([['fake-vid', fakeAsyncProvider()]]),
          defaultProvider: 'fake-vid',
          frameExtractor: async () => TINY_PNG,
        },
      })
      await registerTestDramas(frameApp, DRAMA_IDS)
      const res = await frameApp.inject({ method: 'POST', url: '/api/dramas/wf/video-gen/jobs', payload: jobBody })
      const jobId = res.json().job.id as string
      await frameApp.inject({ method: 'GET', url: `/api/dramas/wf/video-gen/jobs/${jobId}` })
      const done = await frameApp.inject({ method: 'GET', url: `/api/dramas/wf/video-gen/jobs/${jobId}` })
      const job = done.json().job
      expect(job.status).toBe('succeeded')
      expect(typeof job.lastFrameAssetId).toBe('string')
      const frame = await frameApp.inject({ method: 'GET', url: `/api/dramas/wf/assets/${job.lastFrameAssetId}` })
      expect(frame.statusCode).toBe(200)
      expect(frame.headers['content-type']).toBe('image/jpeg')
      expect(frame.rawPayload.equals(TINY_PNG)).toBe(true)
    } finally {
      try {
        await frameApp?.close()
      } finally {
        rmSync(frameDir, { recursive: true, force: true })
      }
    }
  })

  test('finalize degrades when the extractor yields nothing', async () => {
    // The shared app's extractor returns null — the video still finalizes.
    const res = await app.inject({ method: 'POST', url: '/api/dramas/w-degrade/video-gen/jobs', payload: jobBody })
    const jobId = res.json().job.id as string
    await app.inject({ method: 'GET', url: `/api/dramas/w-degrade/video-gen/jobs/${jobId}` })
    const done = await app.inject({ method: 'GET', url: `/api/dramas/w-degrade/video-gen/jobs/${jobId}` })
    expect(done.json().job.status).toBe('succeeded')
    expect(done.json().job.lastFrameAssetId).toBeNull()
  })
})
