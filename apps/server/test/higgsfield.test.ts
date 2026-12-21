import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { HiggsfieldClient } from '../src/higgsfield/client.js'
import { HIGGSFIELD_VIDEO_MODELS } from '../src/higgsfield/models.js'
import { buildServer } from '../src/server.js'
import { createVideoGenProvidersFromEnv } from '../src/videogen/index.js'
import { createHiggsfieldVideoProvider } from '../src/videogen/providers/higgsfield.js'
import type { VideoGenRequest } from '../src/videogen/types.js'
import { ImageGenService } from '../src/imagegen/service.js'
import { storeAsset } from '../src/storage/assets.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const dramaId = 'higgsfield-tests'
const dramaUrl = `/api/dramas/${dramaId}`
const settingsUrl = '/api/settings/providers'
const api = 'https://api.higgsfield.ai'
const publicUrl = 'https://cdn.example/reference.mp4'
const uploadUrl = 'https://storage.example/presigned'
const video = Buffer.from('00000018667479706d703432', 'hex')
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)
const env = { ARK_API_KEY: 'ark-test-key' }

describe('Higgsfield integration', () => {
  let app: FastifyInstance
  let directory: string
  let upstream: ReturnType<typeof vi.fn<typeof fetch>>

  beforeEach(async () => {
    upstream = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', upstream)
    directory = await mkdtemp(join(tmpdir(), 'dreamloom-higgsfield-'))
    app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(directory),
      providerEnv: env,
      providerSettingsKey: Buffer.alloc(32, 1),
      videoGen: {
        ...createVideoGenProvidersFromEnv(env),
        frameExtractor: async () => null,
        mediaProbe: async () => ({ width: 1280, height: 720, frameRate: 30, durationSec: 5 }),
      },
    })
    await registerTestDramas(app, [dramaId])
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await app?.close()
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  test('shares the saved key and advertises only enabled generation models', async () => {
    const saved = await app.inject({
      method: 'PUT',
      url: settingsUrl,
      payload: {
        imageGen: { providers: { higgsfield: { added: true, apiKey: 'test-id:test-secret' } } },
        videoGen: {
          providers: { higgsfield: {
            added: true,
            disabledModels: HIGGSFIELD_VIDEO_MODELS.map(({ id }) => id)
              .filter((id) => id !== 'kling-4.0' && id !== 'minimax-h3-highspeed'),
          } },
        },
      },
    })
    expect(saved.statusCode).toBe(200)
    expect(saved.body).not.toContain('test-secret')
    expect(saved.json().modules.videoGen.providers).toContainEqual(expect.objectContaining({
      id: 'higgsfield',
      keySource: 'settings',
      model: 'kling-4.0',
    }))
    const listing = await app.inject(`${dramaUrl}/video-gen/providers`)
    expect(listing.json().providers).toContainEqual(expect.objectContaining({
      id: 'higgsfield',
      models: [
        expect.objectContaining({
          id: 'kling-4.0',
          label: 'Kling 4.0',
          capabilities: expect.objectContaining({
            durationRange: [3, 30], maxKeyframes: 10, maxReferenceImages: 10, maxReferenceVideos: 5,
          }),
        }),
        expect.objectContaining({ id: 'minimax-h3-highspeed' }),
      ],
    }))
    const rejected = await app.inject({
      method: 'POST',
      url: `${dramaUrl}/video-gen/jobs`,
      payload: { provider: 'higgsfield', model: 'seedance-2.5', prompt: 'Seaside', durationSec: 5 },
    })
    expect(rejected.statusCode).toBe(400)
    const unknown = await app.inject({
      method: 'POST',
      url: `${dramaUrl}/video-gen/jobs`,
      payload: { provider: 'higgsfield', model: 'unknown-model', prompt: 'Seaside', durationSec: 5 },
    })
    expect(unknown.statusCode).toBe(400)
    expect(upstream).not.toHaveBeenCalled()
  })

  test('publishes a local video to use with the direct Seedance API', async () => {
    upstream.mockImplementation(async (target) => {
      if (target === `${api}/files/generate-upload-url`) return Response.json({
        public_url: publicUrl,
        upload_url: uploadUrl,
        upload_headers: { 'Content-Type': 'video/mp4', 'x-amz-tagging': 'retention=temporary' },
      })
      if (target === uploadUrl) return new Response(null, { status: 200 })
      if (String(target).endsWith('/api/v3/contents/generations/tasks')) return Response.json({ id: 'ark-task' })
      throw new Error('Unexpected upstream request')
    })
    const saved = await app.inject({
      method: 'PUT',
      url: settingsUrl,
      payload: { videoGen: {
        higgsfieldUploads: true,
        providers: { higgsfield: { added: true, enabled: false, apiKey: 'test-id:test-secret' } },
      } },
    })
    expect(saved.statusCode).toBe(200)
    expect(app.videoGen.providers.has('higgsfield')).toBe(false)
    const asset = await storeAsset(app, { dramaId, type: 'shot_video', buffer: video, mimeType: 'video/mp4' })
    const created = await app.inject({
      method: 'POST',
      url: `${dramaUrl}/video-gen/jobs`,
      payload: { provider: 'seedance', prompt: 'Seaside', durationSec: 5, referenceVideoAssetIds: [asset.assetId] },
    })
    expect(created.json()).toMatchObject({ job: { status: 'running', provider: 'seedance' } })
    expect(upstream).toHaveBeenCalledTimes(3)
    const uploadRequest = upstream.mock.calls[0]![1]
    expect(new Headers(uploadRequest?.headers).get('authorization')).toBe('Key test-id:test-secret')
    expect(JSON.parse(String(uploadRequest?.body))).toEqual({ content_type: 'video/mp4' })
    const putRequest = upstream.mock.calls[1]![1]
    expect(putRequest?.method).toBe('PUT')
    expect(new Headers(putRequest?.headers).get('authorization')).toBeNull()
    expect(new Headers(putRequest?.headers).get('x-amz-tagging')).toBe('retention=temporary')
    expect(Buffer.from(putRequest?.body as Uint8Array)).toEqual(video)
    expect(JSON.parse(String(upstream.mock.calls[2]![1]?.body)).content).toContainEqual({
      type: 'video_url', role: 'reference_video', video_url: { url: publicUrl },
    })
    await app.inject({ method: 'PUT', url: settingsUrl, payload: { videoGen: { higgsfieldUploads: false } } })
    const rejected = await app.inject({
      method: 'POST',
      url: `${dramaUrl}/video-gen/jobs`,
      payload: { provider: 'seedance', prompt: 'Seaside', durationSec: 5, referenceVideoAssetIds: [asset.assetId] },
    })
    expect(rejected.statusCode).toBe(400)
    expect(upstream).toHaveBeenCalledTimes(3)
  })

  test('re-publishes a reference video once when Higgsfield rejects an expired URL', async () => {
    const expiredUrl = 'https://cdn.example/expired.mp4'
    const freshUrl = 'https://cdn.example/fresh.mp4'
    let tickets = 0
    let submissions = 0
    upstream.mockImplementation(async (target) => {
      if (target === `${api}/files/generate-upload-url`) {
        const url = tickets++ === 0 ? expiredUrl : freshUrl
        return Response.json({
          public_url: url,
          upload_url: uploadUrl,
          upload_headers: { 'Content-Type': 'video/mp4' },
        })
      }
      if (target === uploadUrl) return new Response(null, { status: 200 })
      if (target === `${api}/bytedance/seedance-2.5/reference-to-video`) {
        submissions += 1
        if (submissions === 1) {
          return Response.json(
            { error: { message: 'reference video URL expired' } },
            { status: 400 },
          )
        }
        return Response.json({ request_id: 'hf-task', status: 'queued' })
      }
      throw new Error('Unexpected upstream request')
    })
    const saved = await app.inject({
      method: 'PUT',
      url: settingsUrl,
      payload: { videoGen: { providers: { higgsfield: { added: true, apiKey: 'test-id:test-secret' } } } },
    })
    expect(saved.statusCode).toBe(200)
    const asset = await storeAsset(app, { dramaId, type: 'shot_video', buffer: video, mimeType: 'video/mp4' })
    const created = await app.inject({
      method: 'POST',
      url: `${dramaUrl}/video-gen/jobs`,
      payload: {
        provider: 'higgsfield',
        model: 'seedance-2.5',
        prompt: 'Seaside',
        durationSec: 5,
        referenceVideoAssetIds: [asset.assetId],
      },
    })
    expect(created.statusCode).toBe(200)
    expect(created.json()).toMatchObject({ job: { status: 'running', provider: 'higgsfield' } })
    expect(tickets).toBe(2)
    const submits = upstream.mock.calls.filter(
      ([target]) => target === `${api}/bytedance/seedance-2.5/reference-to-video`,
    )
    expect(submits).toHaveLength(2)
    expect(JSON.parse(String(submits[0]![1]?.body)).video_urls).toEqual([expiredUrl])
    expect(JSON.parse(String(submits[1]![1]?.body)).video_urls).toEqual([freshUrl])
  })

  test('refreshes an expired reference URL once after an async task fails', async () => {
    const expiredUrl = 'https://cdn.example/expired.mp4'
    const freshUrl = 'https://cdn.example/fresh.mp4'
    const outputUrl = 'https://cdn.example/result.mp4'
    let tickets = 0
    let submissions = 0
    upstream.mockImplementation(async (target) => {
      if (target === `${api}/files/generate-upload-url`) {
        const url = tickets++ === 0 ? expiredUrl : freshUrl
        return Response.json({
          public_url: url,
          upload_url: uploadUrl,
          upload_headers: { 'Content-Type': 'video/mp4' },
        })
      }
      if (target === uploadUrl) return new Response(null, { status: 200 })
      if (String(target).endsWith('/api/v3/contents/generations/tasks')) {
        submissions += 1
        return Response.json({ id: `ark-task-${submissions}` })
      }
      if (String(target).endsWith('/api/v3/contents/generations/tasks/ark-task-1')) {
        return Response.json({
          status: 'failed',
          error: { code: 'DownloadFailed', message: 'reference video URL expired' },
        })
      }
      if (String(target).endsWith('/api/v3/contents/generations/tasks/ark-task-2')) {
        return Response.json({
          status: 'succeeded',
          content: { video_url: outputUrl },
          usage: { duration: 5 },
        })
      }
      if (target === outputUrl) {
        return new Response(new Uint8Array(video), { headers: { 'content-type': 'video/mp4' } })
      }
      throw new Error('Unexpected upstream request')
    })
    const saved = await app.inject({
      method: 'PUT',
      url: settingsUrl,
      payload: { videoGen: {
        higgsfieldUploads: true,
        providers: { higgsfield: { added: true, enabled: false, apiKey: 'test-id:test-secret' } },
      } },
    })
    expect(saved.statusCode).toBe(200)
    const asset = await storeAsset(app, { dramaId, type: 'shot_video', buffer: video, mimeType: 'video/mp4' })
    const created = await app.inject({
      method: 'POST',
      url: `${dramaUrl}/video-gen/jobs`,
      payload: {
        provider: 'seedance',
        prompt: 'Seaside',
        durationSec: 5,
        referenceVideoAssetIds: [asset.assetId],
      },
    })
    const jobId = created.json().job.id
    expect(created.json()).toMatchObject({ job: { status: 'running' } })

    const reset = await app.inject(`${dramaUrl}/video-gen/jobs/${jobId}`)
    expect(reset.json().job.status).toBe('submitting_video')
    const resubmitted = await app.inject(`${dramaUrl}/video-gen/jobs/${jobId}`)
    expect(resubmitted.json().job.status).toBe('running')
    expect(tickets).toBe(2)
    const submits = upstream.mock.calls.filter(
      ([target]) => String(target).endsWith('/api/v3/contents/generations/tasks'),
    )
    expect(submits).toHaveLength(2)
    expect(JSON.stringify(submits[0]![1]?.body)).toContain(expiredUrl)
    expect(JSON.stringify(submits[1]![1]?.body)).toContain(freshUrl)

    const completed = await app.inject(`${dramaUrl}/video-gen/jobs/${jobId}`)
    expect(completed.json()).toMatchObject({ job: { status: 'succeeded' } })
    expect(await app.storage.get(completed.json().job.assetIds[0])).toEqual(video)
  })

  test.each([
    ['seedance-2.5', 'bytedance/seedance-2.5/reference-to-video'],
    ['kling-4.0', 'kling-video/v4.0/reference-to-video'],
    ['minimax-h3-highspeed', 'minimax/h3-highspeed/reference-to-video'],
    ['minimax-h3-lite', 'minimax/h3-lite/reference-to-video'],
  ])('uses the %s endpoint and stores the completed video', async (model, endpoint) => {
    const referenceUrl = 'https://cdn.example/reference.png'
    const outputUrl = 'https://cdn.example/result.mp4'
    upstream.mockImplementation(async (target) => {
      if (target === `${api}/files/generate-upload-url`) return Response.json({
        public_url: referenceUrl,
        upload_url: uploadUrl,
        upload_headers: { 'Content-Type': 'image/png' },
      })
      if (target === uploadUrl) return new Response(null, { status: 200 })
      if (target === `${api}/${endpoint}`) return Response.json({ request_id: 'hf-task', status: 'queued' })
      if (target === `${api}/requests/hf-task/status`) {
        return Response.json({ status: 'completed', video: { url: outputUrl } })
      }
      if (target === outputUrl) return new Response(new Uint8Array(video), { headers: { 'content-type': 'video/mp4' } })
      throw new Error('Unexpected upstream request')
    })
    const saved = await app.inject({
      method: 'PUT',
      url: settingsUrl,
      payload: { videoGen: { providers: { higgsfield: { added: true, apiKey: 'test-id:test-secret' } } } },
    })
    expect(saved.statusCode).toBe(200)
    const asset = await storeAsset(app, { dramaId, type: 'production_image', buffer: image, mimeType: 'image/png' })
    const created = await app.inject({
      method: 'POST',
      url: `${dramaUrl}/video-gen/jobs`,
      payload: {
        provider: 'higgsfield', model, mode: 'image_to_video', prompt: 'Seaside',
        durationSec: 5, referenceImageAssetIds: [asset.assetId],
      },
    })
    expect(created.json()).toMatchObject({ job: { status: 'running', model } })
    const jobId = created.json().job.id
    const submission = upstream.mock.calls[2]![1]
    expect(JSON.parse(String(submission?.body))).toMatchObject({ image_urls: [referenceUrl], duration: 5 })
    expect(new Headers(submission?.headers).get('idempotency-key')).toBe(jobId)
    const disabled = await app.inject({
      method: 'PUT', url: settingsUrl,
      payload: {
        videoGen: {
          providers: { higgsfield: { disabledModels: HIGGSFIELD_VIDEO_MODELS.map(({ id }) => id) } },
        },
      },
    })
    expect(disabled.statusCode).toBe(200)
    expect(app.videoGen.providers.has('higgsfield')).toBe(false)
    const result = (await app.inject(`${dramaUrl}/video-gen/jobs/${jobId}`)).json()
    expect(result).toMatchObject({ job: { status: 'succeeded', provider: 'higgsfield', model } })
    expect(await app.storage.get(result.job.assetIds[0])).toEqual(video)
    expect(new Headers(upstream.mock.calls[4]![1]?.headers).get('authorization')).toBeNull()
  })

  test.each<{ workflow: string; input: Partial<VideoGenRequest>; fields: Record<string, unknown> }>([
    {
      workflow: 'text-to-video',
      input: {},
      fields: { aspect_ratio: '21:9' },
    },
    {
      workflow: 'image-to-video',
      input: {
        mode: 'image_to_video',
        keyframeUrls: ['https://cdn.example/start.png', 'https://cdn.example/middle.png', 'https://cdn.example/end.png'],
      },
      fields: {
        image_url: 'https://cdn.example/start.png',
        image_urls: ['https://cdn.example/middle.png'],
        end_image_url: 'https://cdn.example/end.png',
      },
    },
    {
      workflow: 'reference-to-video',
      input: {
        referenceImageUrls: ['https://cdn.example/character.png'],
        referenceVideos: [{ role: 'feature', url: publicUrl }],
      },
      fields: {
        image_urls: ['https://cdn.example/character.png'],
        video_urls: [publicUrl],
        aspect_ratio: '21:9',
      },
    },
    {
      workflow: 'video-edit',
      input: {
        videoOperation: 'edit',
        referenceVideos: [
          { role: 'feature', url: publicUrl },
          { role: 'edit', url: 'https://cdn.example/source.mp4' },
        ],
      },
      fields: { video_url: 'https://cdn.example/source.mp4', video_urls: [publicUrl], aspect_ratio: '21:9' },
    },
  ])('sends the documented Kling 4.0 payload for $workflow', async ({ workflow, input, fields }) => {
    upstream.mockResolvedValueOnce(Response.json({ request_id: 'hf-kling', status: 'queued' }))
    const provider = createHiggsfieldVideoProvider(
      new HiggsfieldClient({ apiKey: 'test-id:test-secret' }),
      [],
    )
    await expect(provider!.generate({
      model: 'kling-4.0',
      mode: 'text_to_video',
      prompt: 'Seaside',
      aspectRatio: '21:9',
      durationSec: 30,
      resolution: '1080p',
      options: {},
      ...input,
    })).resolves.toEqual({ kind: 'pending', providerTaskId: 'hf-kling' })
    expect(upstream.mock.calls[0]![0]).toBe(`${api}/kling-video/v4.0/${workflow}`)
    expect(JSON.parse(String(upstream.mock.calls[0]![1]?.body))).toEqual({
      prompt: 'Seaside', duration: 30, resolution: '1080p', ...fields,
    })
  })

  test('uploads an image reference for Seedream and stores the completed image', async () => {
    const referenceUrl = 'https://cdn.example/reference.png'
    const outputUrl = 'https://cdn.example/result.png'
    upstream.mockImplementation(async (target) => {
      if (target === `${api}/files/generate-upload-url`) return Response.json({
        public_url: referenceUrl,
        upload_url: uploadUrl,
        upload_headers: { 'Content-Type': 'image/png' },
      })
      if (target === uploadUrl) return new Response(null, { status: 200 })
      if (target === `${api}/bytedance/seedream/v5.0/pro/edit`) {
        return Response.json({ request_id: 'hf-image', status: 'queued' })
      }
      if (target === `${api}/requests/hf-image/status`) {
        return Response.json({ status: 'completed', images: [{ url: outputUrl }] })
      }
      if (target === outputUrl) return new Response(new Uint8Array(image), { headers: { 'content-type': 'image/png' } })
      throw new Error('Unexpected upstream request')
    })
    const saved = await app.inject({
      method: 'PUT',
      url: settingsUrl,
      payload: { videoGen: { providers: { higgsfield: { added: true, apiKey: 'test-id:test-secret' } } } },
    })
    expect(saved.statusCode).toBe(200)
    const asset = await storeAsset(app, { dramaId, type: 'production_image', buffer: image, mimeType: 'image/png' })
    const created = await app.inject({
      method: 'POST',
      url: `${dramaUrl}/image-gen/jobs`,
      payload: {
        provider: 'higgsfield', mode: 'image_to_image', prompt: 'Seaside',
        targetAssetType: 'production_image', referenceAssetIds: [asset.assetId],
        size: { width: 1920, height: 1080 },
      },
    })
    expect(created.json()).toMatchObject({ job: { status: 'queued', model: 'seedream-5.0-pro' } })
    await new ImageGenService({ db: app.db, storage: app.storage, config: app.imageGen }).advanceRunningJobs()
    const submission = upstream.mock.calls[2]![1]
    expect(JSON.parse(String(submission?.body))).toMatchObject({
      image_urls: [referenceUrl], aspect_ratio: '16:9', resolution: '2k',
    })
    const result = (await app.inject(`${dramaUrl}/image-gen/jobs/${created.json().job.id}`)).json()
    expect(result).toMatchObject({ job: { status: 'succeeded', provider: 'higgsfield' } })
    expect(await app.storage.get(result.job.assetIds[0])).toEqual(image)
    expect(new Headers(upstream.mock.calls[4]![1]?.headers).get('authorization')).toBeNull()
  })
})
