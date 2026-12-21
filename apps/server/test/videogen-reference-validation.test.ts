import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createId } from '@dreamloom/script-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { assets } from '../src/db/schema.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { VideoGenMediaProbe, VideoGenMediaMetadata } from '../src/videogen/media.js'
import type { VideoGenProvider, VideoGenRequest } from '../src/videogen/types.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const DRAMA = 'w-reference-validation'
const generatedRequests: VideoGenRequest[] = []

function validationProvider(options: { maxRequestBytes?: number } = {}): VideoGenProvider {
  return {
    id: 'validation-video',
    capabilities: {
      modes: ['text_to_video', 'image_to_video'],
      aspectRatios: ['16:9', 'adaptive'],
      durationRange: [4, 30],
      resolutions: ['720p'],
      maxFrames: 2,
      frameInput: 'bytes',
      referenceVideoInput: 'bytes',
      referenceAudioInput: 'bytes',
      supports: {
        seed: false,
        negativePrompt: false,
        watermark: false,
        audio: true,
        cameraFixed: false,
        lastFrame: true,
        keyframes: false,
        videoEdit: true,
        mixedReferences: true,
      },
      execution: 'async',
      maxReferenceImages: 10,
      maxReferenceVideos: 10,
      maxReferenceAudios: 10,
      maxTotalImages: 10,
      maxTotalReferences: 30,
      referenceImageConstraint: {
        mimeTypes: ['image/png'],
        maxBytes: 100,
        minWidth: 300,
        maxWidth: 6000,
        minHeight: 300,
        maxHeight: 6000,
        minAspectRatio: 0.4,
        maxAspectRatio: 2.5,
      },
      referenceVideoConstraint: {
        mimeTypes: ['video/mp4'],
        maxBytes: 1_000,
        minDurationSec: 2,
        maxDurationSec: 30,
        maxTotalDurationSec: 30,
        minWidth: 300,
        maxWidth: 6000,
        minHeight: 300,
        maxHeight: 6000,
        minAspectRatio: 0.4,
        maxAspectRatio: 2.5,
        minFrameRate: 24,
        maxFrameRate: 60,
        minPixels: 409_600,
        maxPixels: 8_295_044,
      },
      referenceAudioConstraint: {
        mimeTypes: ['audio/mpeg'],
        maxBytes: 1_000,
        minDurationSec: 2,
        maxDurationSec: 30,
        maxTotalDurationSec: 30,
      },
      ...(options.maxRequestBytes !== undefined ? { maxRequestBytes: options.maxRequestBytes } : {}),
    },
    async generate(request) {
      generatedRequests.push(request)
      return { kind: 'pending', providerTaskId: 'validation-task' }
    },
    async checkTask(taskId) {
      return { kind: 'pending', providerTaskId: taskId }
    },
  }
}

const probe: VideoGenMediaProbe = async ({ data }) =>
  JSON.parse(data.toString('utf8')) as VideoGenMediaMetadata

describe('video-gen reference media constraints', () => {
  let app: FastifyInstance
  let dir: string

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-validation-'))
    app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(dir),
      videoGen: {
        providers: new Map([['validation-video', validationProvider()]]),
        defaultProvider: 'validation-video',
        frameExtractor: async () => null,
        mediaProbe: probe,
      },
    })
    await registerTestDramas(app, [DRAMA])
  })

  afterAll(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })

  async function seedAsset(input: {
    type: 'production_image' | 'reference_audio' | 'shot_video'
    mimeType: string
    data: Buffer
    width?: number
    height?: number
  }): Promise<string> {
    const id = createId('asset')
    await app.storage.put(id, input.data, input.mimeType)
    await app.db.insert(assets).values({
      id,
      dramaId: DRAMA,
      type: input.type,
      mimeType: input.mimeType,
      width: input.width ?? null,
      height: input.height ?? null,
      createdAt: Date.now(),
    })
    return id
  }

  async function createJob(payload: Record<string, unknown>) {
    return app.inject({
      method: 'POST',
      url: `/api/dramas/${DRAMA}/video-gen/jobs`,
      payload: {
        provider: 'validation-video',
        prompt: '参考素材约束测试',
        mode: 'text_to_video',
        durationSec: 5,
        ...payload,
      },
    })
  }

  test('rejects an image outside the provider width/height range', async () => {
    const image = await seedAsset({
      type: 'production_image',
      mimeType: 'image/png',
      data: Buffer.alloc(8),
      width: 200,
      height: 200,
    })
    const res = await createJob({ referenceImageAssetIds: [image] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('width 200px is outside 300..6000px')
  })

  test('rejects unsupported image MIME and oversized files', async () => {
    const webp = await seedAsset({
      type: 'production_image',
      mimeType: 'image/webp',
      data: Buffer.alloc(8),
      width: 800,
      height: 800,
    })
    const badType = await createJob({ referenceImageAssetIds: [webp] })
    expect(badType.statusCode).toBe(400)
    expect(badType.json().error.message).toContain('unsupported type image/webp')

    const large = await seedAsset({
      type: 'production_image',
      mimeType: 'image/png',
      data: Buffer.alloc(101),
      width: 800,
      height: 800,
    })
    const tooLarge = await createJob({ referenceImageAssetIds: [large] })
    expect(tooLarge.statusCode).toBe(400)
    expect(tooLarge.json().error.message).toContain('exceeds 100 bytes')
  })

  test('rejects audio outside duration range and over the aggregate duration cap', async () => {
    const short = await seedAsset({
      type: 'reference_audio',
      mimeType: 'audio/mpeg',
      data: Buffer.from(JSON.stringify({ durationSec: 1 })),
    })
    const tooShort = await createJob({ referenceAudioAssetIds: [short] })
    expect(tooShort.statusCode).toBe(400)
    expect(tooShort.json().error.message).toContain('duration 1s is outside 2..30s')

    const first = await seedAsset({
      type: 'reference_audio',
      mimeType: 'audio/mpeg',
      data: Buffer.from(JSON.stringify({ durationSec: 20 })),
    })
    const second = await seedAsset({
      type: 'reference_audio',
      mimeType: 'audio/mpeg',
      data: Buffer.from(JSON.stringify({ durationSec: 20 })),
    })
    const tooLong = await createJob({ referenceAudioAssetIds: [first, second] })
    expect(tooLong.statusCode).toBe(400)
    expect(tooLong.json().error.message).toContain('total duration 40s exceeds 30s')
  })

  test('rejects a reference video with bad dimensions or frame rate', async () => {
    const video = await seedAsset({
      type: 'shot_video',
      mimeType: 'video/mp4',
      data: Buffer.from(
        JSON.stringify({ durationSec: 5, width: 1920, height: 1080, frameRate: 12 }),
      ),
    })
    const res = await createJob({ referenceVideoAssetIds: [video] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('frame rate 12.00fps is outside 24..60fps')
  })

  test('passes reference video bytes to providers that accept inline video', async () => {
    const video = await seedAsset({
      type: 'shot_video',
      mimeType: 'video/mp4',
      data: Buffer.from(
        JSON.stringify({ durationSec: 5, width: 1920, height: 1080, frameRate: 30 }),
      ),
    })
    generatedRequests.length = 0
    const res = await createJob({ referenceVideoAssetIds: [video] })
    expect(res.statusCode).toBe(200)
    expect(generatedRequests[0]!.referenceVideos?.[0]).toMatchObject({
      mimeType: 'video/mp4',
      role: 'feature',
      data: expect.any(Buffer),
    })
    expect(generatedRequests[0]!.referenceVideos?.[0]?.url).toBeUndefined()
  })

  test('passes base video bytes for edit jobs', async () => {
    const base = await seedAsset({
      type: 'shot_video',
      mimeType: 'video/mp4',
      data: Buffer.from(
        JSON.stringify({ durationSec: 5, width: 1920, height: 1080, frameRate: 30 }),
      ),
    })
    generatedRequests.length = 0
    const res = await createJob({ baseVideoAssetId: base })
    expect(res.statusCode).toBe(200)
    expect(generatedRequests[0]!.referenceVideos).toEqual([
      expect.objectContaining({
        mimeType: 'video/mp4',
        role: 'edit',
        label: '待编辑视频',
        data: expect.any(Buffer),
      }),
    ])
  })

  test('rejects an inline request body that would exceed the provider cap', async () => {
    const requestDir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-request-size-'))
    const requestApp = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(requestDir),
      videoGen: {
        providers: new Map([
          ['validation-video', validationProvider({ maxRequestBytes: 1_000 })],
        ]),
        defaultProvider: 'validation-video',
        frameExtractor: async () => null,
        mediaProbe: probe,
      },
    })
    await registerTestDramas(requestApp, [DRAMA])
    try {
      const id = createId('asset')
      const data = Buffer.alloc(8)
      await requestApp.storage.put(id, data, 'image/png')
      await requestApp.db.insert(assets).values({
        id,
        dramaId: DRAMA,
        type: 'production_image',
        mimeType: 'image/png',
        width: 800,
        height: 800,
        createdAt: Date.now(),
      })
      const res = await requestApp.inject({
        method: 'POST',
        url: `/api/dramas/${DRAMA}/video-gen/jobs`,
        payload: {
          provider: 'validation-video',
          prompt: '请求体上限',
          mode: 'text_to_video',
          referenceImageAssetIds: [id],
        },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.message).toContain('request body would exceed')
    } finally {
      await requestApp.close()
      rmSync(requestDir, { recursive: true, force: true })
    }
  })
})
