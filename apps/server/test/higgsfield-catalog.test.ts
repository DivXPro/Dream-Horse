import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { HiggsfieldClient } from '../src/higgsfield/client.js'
import { createHiggsfieldImageProvider } from '../src/imagegen/providers/higgsfield.js'
import { createHiggsfieldVideoProvider } from '../src/videogen/providers/higgsfield.js'
import type { VideoGenRequest } from '../src/videogen/types.js'

describe('Higgsfield model requests', () => {
  const receiver = Fastify()
  const submissions = new Map<string, { path: string; body: unknown }>()
  let client: HiggsfieldClient
  beforeAll(async () => {
    receiver.post('/*', (request, reply) => {
      const key = request.headers['idempotency-key']
      if (typeof key !== 'string' || request.headers.authorization !== 'Key local:integration') {
        return reply.code(400).send()
      }
      submissions.set(key, { path: request.url, body: request.body })
      return reply.send({ request_id: key, status: 'queued' })
    })
    const baseUrl = await receiver.listen({ host: '127.0.0.1', port: 0 })
    client = new HiggsfieldClient({ apiKey: 'local:integration', baseUrl })
  })
  afterAll(async () => { await receiver.close() })

  test.each([
    ['kling-image-4.0', '/kling-image/v4.0/text-to-image/series', 3, { resolution: '4k', aspect_ratio: '16:9', series_amount: 3 }],
    ['soul-2', '/higgsfield-ai/soul/v2/standard', 4, { resolution: '1080p', aspect_ratio: '16:9', batch_size: 4, seed: 17 }],
    ['qwen-image-3', '/alibaba/qwen-image-3/text-to-image', 1, { resolution: '2k', aspect_ratio: '16:9', seed: 17, negative_prompt: 'blur' }],
    ['recraft-4.1-pro', '/recraft/v4.1/pro/text-to-image', 1, { resolution: '2k', aspect_ratio: '16:9' }],
    ['ideogram-4.0', '/ideogram/v4.0', 1, { aspect_ratio: '16:9' }],
  ] satisfies [string, string, number, Record<string, unknown>][])('submits %s image options', async (model, path, n, fields) => {
    const provider = createHiggsfieldImageProvider(client, [], model)!
    await provider.generate({
      prompt: 'Seaside', mode: 'text_to_image', references: [], options: {}, size: { width: 3840, height: 2160 },
      seed: 17, negativePrompt: 'blur', n, idempotencyKey: model,
    })
    expect(submissions.get(model)).toEqual({ path, body: { prompt: 'Seaside', ...fields } })
  })

  const first = 'https://assets.example/start.png'
  const last = 'https://assets.example/end.png'
  const source = 'https://assets.example/source.mp4'
  const audio = 'https://assets.example/sound.wav'
  const frames = { mode: 'image_to_video' as const, frameUrls: { first, last } }
  const video = { referenceVideos: [{ url: source, role: 'edit' as const }] }
  const common = { prompt: 'Seaside', resolution: '720p', duration: 6 }
  test.each([
    ['kling-4.0-flash', '/kling-video/v4.0-flash/image-to-video', { frameUrls: { first } }, { ...common, image_url: first }],
    ['ltx-2.5-fast', '/lightricks/ltx-2.5/image-to-video/fast', frames, {
      ...common, aspect_ratio: '16:9', image_url: first, end_image_url: last, generate_audio: false,
    }],
    ['wan-3.0-prime', '/alibaba/wan-3.0-prime/reference-to-video', {
      ...video, referenceImageUrls: [first], referenceAudios: [{ url: audio }],
    }, { ...common, aspect_ratio: '16:9', image_urls: [first], video_urls: [source], audio_urls: [audio], generate_audio: false }],
    ['kling-3.0', '/kling-video/v3.0/pro/image-to-video', { ...frames, resolution: '1080p' }, {
      prompt: 'Seaside', duration: 6, sound: 'off', image_url: first, last_image_url: last,
    }],
    ['seedance-2.5', '/bytedance/seedance-2.5/video-edit', { ...video, videoOperation: 'edit' }, {
      prompt: 'Seaside', resolution: '720p', video_url: source, generate_audio: false,
    }],
    ['happy-wan', '/alibaba/happy-wan/video-extend', { ...video, videoOperation: 'extend' }, {
      ...common, video_url: source, generate_audio: false,
    }],
    ['kling-o3', '/kling-video/o3/image-reference', { referenceImageUrls: [first] }, {
      prompt: 'Seaside', duration: 6, mode: 'std', aspect_ratio: '16:9', image_urls: [first], multi_shots: false, sound: 'off',
    }],
    ['genjutsu', '/higgsfield/genjutsu/motion-transfer/v1.0', { ...video, referenceImageUrls: [first] }, {
      prompt: 'Seaside', resolution: '720p', image_urls: [first], video_url: source,
    }],
  ] satisfies [string, string, Partial<VideoGenRequest>, Record<string, unknown>][])('submits %s video options', async (model, path, input, body) => {
    const provider = createHiggsfieldVideoProvider(client, [], model)!
    await provider.generate({
      prompt: 'Seaside', mode: 'image_to_video', aspectRatio: '16:9', resolution: '720p', durationSec: 6,
      options: { audio: false }, idempotencyKey: model, ...input,
    })
    expect(submissions.get(model)).toEqual({ path, body })
  })
})
