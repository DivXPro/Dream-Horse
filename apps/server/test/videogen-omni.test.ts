import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { MockLanguageModelV4 } from 'ai/test'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { assets, characters, props, videoProviderResources } from '../src/db/schema.js'
import type { VideoGenCapabilities, VideoGenProvider, VideoGenRequest } from '../src/videogen/types.js'
import { createSeedanceVideoProvider } from '../src/videogen/providers/seedance.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const DRAMA_IDS = ['w-kf', 'w-ref', 'w-omni', 'w-meta', 'w-limit', 'w-other']
const TINY_MP4 = Buffer.from('00000018667479706d703432', 'hex')
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['21:9', '16:9', '9:16', '1:1'],
  durationRange: [3, 30],
  resolutions: ['720p', '1080p'],
  maxFrames: 2,
  frameInput: 'url',
  supports: {
    seed: false,
    negativePrompt: false,
    watermark: false,
    audio: true,
    cameraFixed: false,
    lastFrame: true,
    keyframes: true,
    videoEdit: true,
    mixedReferences: true,
  },
  execution: 'async',
  maxKeyframes: 10,
  maxReferenceImages: 10,
  maxReferenceVideos: 5,
  maxReferenceAudios: 10,
  maxSubjects: 7,
  maxVoices: 3,
  maxTotalImages: 10,
  maxTotalReferences: 15,
}

function recordingProvider() {
  const requests: VideoGenRequest[] = []
  const provider: VideoGenProvider = {
    id: 'kprobe',
    capabilities: CAPABILITIES,
    async generate(request) {
      requests.push(request)
      return { kind: 'pending', providerTaskId: 'task_probe' }
    },
    async checkTask(taskId) {
      return { kind: 'pending', providerTaskId: taskId }
    },
  }
  return { provider, requests }
}

const compactRequests: VideoGenRequest[] = []
const compactProvider: VideoGenProvider = {
  id: 'kcompact',
  capabilities: { ...CAPABILITIES, maxReferenceImages: 2, maxTotalImages: 2 },
  async generate(request) {
    compactRequests.push(request)
    return { kind: 'pending', providerTaskId: 'compact_task' }
  },
  async checkTask(taskId) {
    return { kind: 'pending', providerTaskId: taskId }
  },
}

const byteVideoRequests: VideoGenRequest[] = []
const byteVideoProvider: VideoGenProvider = {
  id: 'kbytes',
  capabilities: { ...CAPABILITIES, referenceVideoInput: 'bytes' },
  async generate(request) {
    byteVideoRequests.push(request)
    return { kind: 'pending', providerTaskId: 'bytes_task' }
  },
  async checkTask(taskId) {
    return { kind: 'pending', providerTaskId: taskId }
  },
}

async function uploadAsset(
  app: FastifyInstance,
  dramaId: string,
  type: string,
  bytes: Buffer,
  mimeType: string,
  filename: string,
): Promise<string> {
  const boundary = '----dreamloom-omni-boundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const res = await app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/assets?type=${type}`,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  })
  expect(res.statusCode).toBe(201)
  return res.json().assetId as string
}

const jobBody = {
  prompt: '码头夜戏',
  durationSec: 5,
  resolution: '720p',
}

describe('video-gen advanced inputs (keyframes / omni refs)', () => {
  let app: FastifyInstance
  let dir: string
  let agentPropIds: string[]
  const recorder = recordingProvider()
  const seedanceRequests: { content: { type: string; text?: string; image_url?: { url: string }; role?: string }[] }[] = []
  const seedance = createSeedanceVideoProvider({
    apiKey: 'test',
    fetchFn: async (_url, init) => {
      seedanceRequests.push(JSON.parse(String(init?.body)))
      return Response.json({ id: 'style-task' })
    },
  })
  const mixedProvider: VideoGenProvider = {
    id: 'kmixed',
    capabilities: {
      ...CAPABILITIES,
      supports: { ...CAPABILITIES.supports, mixedReferences: false, videoEdit: false, videoExtend: false },
    },
    async generate() {
      return { kind: 'pending', providerTaskId: 'mixed_task' }
    },
    async checkTask(taskId) {
      return { kind: 'pending', providerTaskId: taskId }
    },
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dreamloom-videogen-omni-'))
    app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(dir),
      videoGen: {
        providers: new Map([
          [recorder.provider.id, recorder.provider],
          [mixedProvider.id, mixedProvider],
          [compactProvider.id, compactProvider],
          [byteVideoProvider.id, byteVideoProvider],
          [seedance.id, seedance],
        ]),
        defaultProvider: recorder.provider.id,
        publicBaseUrl: 'https://my.host',
        frameExtractor: async () => null,
      },
      agentLlm: {
        providers: new Map([['mock', {
          id: 'mock',
          capabilities: { models: ['mock'], toolCalling: true },
          model: () => {
            const usage = {
              inputTokens: { total: 0, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 0, text: undefined, reasoning: undefined },
            }
            return new MockLanguageModelV4({
              doGenerate: [
                {
                  content: [{
                    type: 'tool-call', toolName: 'submit_video_job', toolCallId: 'submit',
                    input: JSON.stringify({ propIds: agentPropIds, note: 'Mock Agent selected references' }),
                  }],
                  finishReason: { unified: 'tool-calls', raw: undefined },
                  usage,
                  warnings: [],
                },
                {
                  content: [{ type: 'text', text: 'OK' }],
                  finishReason: { unified: 'stop', raw: undefined },
                  usage,
                  warnings: [],
                },
              ],
            })
          },
        }]]),
        defaultProvider: 'mock',
      },
    })
    await registerTestDramas(app, DRAMA_IDS)
  })

  beforeEach(() => {
    recorder.requests.length = 0
    compactRequests.length = 0
    byteVideoRequests.length = 0
    agentPropIds = []
  })

  test('roll storyboard panels occupy one reference slot on the Agent path', async () => {
    const panel = createCanvas(640, 360).toBuffer('image/png')
    const first = await uploadAsset(app, 'w-omni', 'production_shot', panel, 'image/png', 'first.png')
    const third = await uploadAsset(app, 'w-omni', 'production_shot', panel, 'image/png', 'third.png')
    const appearance = await uploadAsset(app, 'w-omni', 'set_image', panel, 'image/png', 'set.png')
    const extra = await uploadAsset(app, 'w-omni', 'prop_image', panel, 'image/png', 'prop.png')
    const payload = {
      ...jobBody,
      provider: compactProvider.id,
      mode: 'image_to_video',
      contentLanguage: 'en',
      storyboardAssetIds: [first, null, third],
      referenceImageAssetIds: [appearance, third, extra],
      timeline: [
        { text: 'Opening' },
        { text: 'Cutaway, hold for about one second' },
        { text: 'Ending' },
      ],
    }
    const preflight = await app.inject({
      method: 'POST', url: '/api/dramas/w-omni/video-gen/preflight', payload,
    })
    expect(preflight.statusCode, preflight.body).toBe(200)
    expect(compactRequests).toHaveLength(0)
    const response = await app.inject({
      method: 'POST', url: '/api/dramas/w-omni/video-gen/agent-jobs', payload,
    })
    expect(response.statusCode, response.body).toBe(200)
    const job = response.json().job
    const [storyboard, setImage] = job.request.referenceImageAssetIds
    expect(storyboard).not.toBe(first)
    expect(setImage).toBe(appearance)
    expect(job.request.referenceImageAssetIds).toHaveLength(2)
    expect(job.request.storyboardAssetIds).toEqual([first, null, third])
    expect(compactRequests[0]?.keyframeUrls).toBeUndefined()
    expect(compactRequests[0]?.firstFrame).toBeUndefined()
    expect(compactRequests[0]?.referenceImageLabels?.[0]).toContain('Storyboard reference')
    expect(compactRequests[0]?.prompt).toContain('Use each panel only for framing and action')
    expect(compactRequests[0]?.prompt).not.toContain('selected visual style')
    expect(compactRequests[0]?.prompt).toContain('Panels correspond to shots 01, 03. Follow the written description for shot 02.')
    expect(compactRequests[0]?.prompt).toContain('2. Cutaway, hold for about one second')
    const image = await app.inject({ method: 'GET', url: `/api/dramas/w-omni/assets/${storyboard}` })
    expect(image.headers['content-type']).toBe('image/jpeg')
  })

  test('preflight catches a missing storyboard image before any provider submission', async () => {
    const payload = {
      ...jobBody,
      mode: 'image_to_video',
      storyboardAssetIds: [null, 'asset_missing_panel'],
      timeline: [{ text: 'Opening', durationSec: 2 }, { text: 'Ending', durationSec: 3 }],
    }
    const response = await app.inject({
      method: 'POST', url: '/api/dramas/w-omni/video-gen/preflight', payload,
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain('The image for shot 2')
    expect(recorder.requests).toHaveLength(0)
  })

  test('Agent excludes ordered storyboard frames before budgeting explicit and collected appearance references', async () => {
    const dramaId = 'w-omni'
    const panel = createCanvas(640, 360).toBuffer('image/png')
    const opening = await uploadAsset(app, dramaId, 'production_shot', panel, 'image/png', 'opening.png')
    const closing = await uploadAsset(app, dramaId, 'production_shot', panel, 'image/png', 'closing.png')
    const appearance = await uploadAsset(app, dramaId, 'prop_image', panel, 'image/png', 'lamp.png')
    const now = Date.now()
    agentPropIds = ['prop_duplicate_panel', 'prop_lamp']
    await app.db.insert(props).values([
      { id: 'prop_duplicate_panel', dramaId, name: '钟', imageAssetId: closing, createdAt: now, updatedAt: now },
      { id: 'prop_lamp', dramaId, name: '灯', imageAssetId: appearance, createdAt: now, updatedAt: now },
    ])
    const payload = {
      ...jobBody,
      provider: compactProvider.id,
      mode: 'image_to_video',
      storyboardAssetIds: [[opening, closing]],
      referenceImageAssetIds: [opening],
      timeline: [{ text: '钟声响起，灯亮了' }],
    }
    const response = await app.inject({
      method: 'POST', url: `/api/dramas/${dramaId}/video-gen/agent-jobs`, payload,
    })
    expect(response.statusCode, response.body).toBe(200)
    const { request } = response.json().job
    expect(request.brief.note).toBe('Mock Agent selected references')
    expect(request.referenceImageAssetIds).toEqual([request.storyboardReferenceAssetId, appearance])
    expect(compactRequests[0]?.referenceImageLabels).toEqual(['分镜参考图', '道具「灯」设定图'])
  })

  test('Seedance 单独标注分镜拼图的用途，并保留所选画风和风格图用途', async () => {
    const dramaId = 'w-omni'
    const canvas = createCanvas(640, 360)
    const context = canvas.getContext('2d')
    context.fillStyle = '#0000ff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    const closing = await uploadAsset(app, dramaId, 'production_shot', canvas.toBuffer('image/png'), 'image/png', 'closing.png')
    context.fillStyle = '#ff0000'
    context.fillRect(0, 0, canvas.width, canvas.height)
    const opening = await uploadAsset(app, dramaId, 'production_shot', canvas.toBuffer('image/png'), 'image/png', 'opening.png')
    const third = await uploadAsset(app, dramaId, 'production_shot', canvas.toBuffer('image/png'), 'image/png', 'third.png')
    const style = await uploadAsset(app, dramaId, 'production_style_reference', canvas.toBuffer('image/webp'), 'image/webp', 'style.webp')
    const description = '风格参考图，仅参考色彩、光线和质感，构图遵循分镜'
    const storyboardAssetIds = [[opening, closing], null, third]
    const response = await app.inject({
      method: 'POST',
      url: `/api/dramas/${dramaId}/video-gen/jobs`,
      payload: {
        ...jobBody,
        provider: seedance.id,
        mode: 'image_to_video',
        normalizedPrompt: '海边灯塔亮起。',
        storyboardAssetIds,
        referenceImageAssetIds: [closing, style, opening],
        timeline: [
          { text: '海边灯塔亮起', durationSec: 2 },
          { text: '海浪拍岸', durationSec: 1 },
          { text: '船只驶过', durationSec: 2 },
        ],
        brief: {
          artStyle: '复古胶片', shotDescription: '海边灯塔亮起', camera: {}, characters: [], set: null,
          references: ['分镜收尾', description, '分镜开头'],
        },
      },
    })
    expect(response.statusCode, response.body).toBe(200)
    const { request } = response.json().job
    expect(request.storyboardAssetIds).toEqual(storyboardAssetIds)
    expect(request.firstFrameAssetId).toBeUndefined()
    const [storyboard, styleReference] = request.referenceImageAssetIds
    expect(styleReference).toBe(style)
    const content = seedanceRequests.at(-1)?.content
    expect(content?.[0]?.text).toContain('各画格仅用于参考构图和动作')
    expect(content?.[0]?.text).toContain('01.1、01.2')
    expect(content?.[0]?.text).toContain('同一镜头')
    expect(content?.[0]?.text).toContain('画格对应镜头 01、03，镜头 02 按文字描述拍摄')
    expect(content?.[0]?.text).toContain('全片统一采用所选画风「复古胶片」')
    expect(content?.[0]?.text).toContain('分镜参考图：@图片1 仅参考对应分镜的构图和动作')
    expect(content?.[0]?.text).not.toContain('其他参考素材：@图片1')
    expect(content?.[0]?.text).toContain(`画面风格：@图片2 ${description}`)
    expect(content?.slice(1)).toEqual([
      { type: 'image_url', role: 'reference_image', image_url: { url: `https://my.host/api/dramas/${dramaId}/assets/${storyboard}` } },
      { type: 'image_url', role: 'reference_image', image_url: { url: `https://my.host/api/dramas/${dramaId}/assets/${style}` } },
    ])
    const image = await app.inject({ method: 'GET', url: `/api/dramas/${dramaId}/assets/${storyboard}` })
    const collage = await loadImage(image.rawPayload)
    const preview = createCanvas(collage.width, collage.height).getContext('2d')
    preview.drawImage(collage, 0, 0)
    const openingPixel = preview.getImageData(collage.width / 4, collage.height / 4, 1, 1).data
    const closingPixel = preview.getImageData(collage.width * 3 / 4, collage.height / 4, 1, 1).data
    expect(openingPixel[0]).toBeGreaterThan(240)
    expect(openingPixel[2]).toBeLessThan(15)
    expect(closingPixel[0]).toBeLessThan(15)
    expect(closingPixel[2]).toBeGreaterThan(240)
  })

  test.each([
    [],
    ['only-one'],
    Array.from({ length: 10 }, (_, index) => `asset_${index}`),
    ['valid', null],
    ['valid', ['deeper']],
    ['valid', ''],
    ['valid', 'x'.repeat(101)],
  ].map((frames) => [frames]))('preflight rejects malformed ordered frame groups %j', async (frames) => {
    const response = await app.inject({
      method: 'POST', url: '/api/dramas/w-omni/video-gen/preflight',
      payload: {
        ...jobBody, mode: 'image_to_video', storyboardAssetIds: [frames], timeline: [{ text: 'Opening' }],
      },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain('2..9')
    expect(recorder.requests).toHaveLength(0)
  })

  test('preflight identifies the suffix of a frame outside the production', async () => {
    const panel = createCanvas(640, 360).toBuffer('image/png')
    const opening = await uploadAsset(app, 'w-omni', 'production_shot', panel, 'image/png', 'opening.png')
    const closing = await uploadAsset(app, 'w-other', 'production_shot', panel, 'image/png', 'other.png')
    const response = await app.inject({
      method: 'POST', url: '/api/dramas/w-omni/video-gen/preflight',
      payload: {
        ...jobBody, mode: 'image_to_video', storyboardAssetIds: [[opening, closing]], timeline: [{ text: 'Opening' }],
      },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain('The image for shot 01.2 is missing or unreadable')
    expect(recorder.requests).toHaveLength(0)
  })

  test('preflight accepts 24 shots with nine frames each within Seedance collage limits', async () => {
    const dramaId = 'w-omni'
    const panel = createCanvas(320, 320).toBuffer('image/png')
    const assetId = await uploadAsset(app, dramaId, 'production_shot', panel, 'image/png', 'frame.png')
    const payload = {
      ...jobBody,
      provider: seedance.id,
      mode: 'image_to_video',
      storyboardAssetIds: Array.from({ length: 24 }, () => Array<string>(9).fill(assetId)),
      timeline: Array.from({ length: 24 }, (_, index) => ({ text: `Shot ${index + 1}` })),
    }
    const preflight = await app.inject({
      method: 'POST', url: `/api/dramas/${dramaId}/video-gen/preflight`, payload,
    })
    expect(preflight.statusCode, preflight.body).toBe(200)
    const response = await app.inject({
      method: 'POST', url: `/api/dramas/${dramaId}/video-gen/jobs`, payload,
    })
    expect(response.statusCode, response.body).toBe(200)
    const { storyboardReferenceAssetId } = response.json().job.request
    const image = await app.inject({ method: 'GET', url: `/api/dramas/${dramaId}/assets/${storyboardReferenceAssetId}` })
    const collage = await loadImage(image.rawPayload)
    expect(Math.max(collage.width, collage.height)).toBeLessThanOrEqual(1920)
  })

  test.each([
    [{ durationSec: 31 }, 'accepts 3–30s'],
    [{ durationSec: 7.5 }, 'accepts 3–30s'],
    [{ resolution: '8k' }, 'Unsupported video resolution'],
    [{ timeline: [{ text: 'Opening', durationSec: 5 }] }, 'Shot image references must match the timeline shots'],
  ])('preflight validates model settings and panel alignment for %j', async (overrides, message) => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-omni/video-gen/preflight',
      payload: {
        ...jobBody,
        mode: 'image_to_video',
        storyboardAssetIds: [null, 'asset_missing_panel'],
        timeline: [{ text: 'Opening', durationSec: 2 }, { text: 'Ending', durationSec: 3 }],
        ...overrides,
      },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.message).toContain(message)
    expect(recorder.requests).toHaveLength(0)
  })

  afterAll(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('timeline keyframes become ordered keyframe URLs', async () => {
    const k1 = await uploadAsset(app, 'w-kf', 'storyboard_shot', TINY_PNG, 'image/png', 'k1.png')
    const k2 = await uploadAsset(app, 'w-kf', 'storyboard_shot', TINY_PNG, 'image/png', 'k2.png')
    const k3 = await uploadAsset(app, 'w-kf', 'storyboard_shot', TINY_PNG, 'image/png', 'k3.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-kf/video-gen/jobs',
      payload: {
        ...jobBody,
        mode: 'image_to_video',
        timeline: [
          { text: '开场', durationSec: 2, keyframeAssetId: k1 },
          { text: '中段', durationSec: 2, keyframeAssetId: k2 },
          { text: '收尾', durationSec: 1, keyframeAssetId: k3 },
        ],
      },
    })
    expect(res.statusCode).toBe(200)
    expect(recorder.requests[0]!.keyframeUrls).toEqual([
      `https://my.host/api/dramas/w-kf/assets/${k1}`,
      `https://my.host/api/dramas/w-kf/assets/${k2}`,
      `https://my.host/api/dramas/w-kf/assets/${k3}`,
    ])
    expect(res.json().job.request.keyframeAssetIds).toEqual([k1, k2, k3])
    expect(res.json().job.request.keyframesTruncated).toBeUndefined()
    expect(res.json().job.request.keyframesKept).toBeUndefined()
  })

  test('keyframes above the provider cap keep the first N-1 plus the last', async () => {
    const k = await uploadAsset(app, 'w-limit', 'storyboard_shot', TINY_PNG, 'image/png', 'k.png')
    const timeline = Array.from({ length: 13 }, (_, index) => ({
      text: `段 ${index + 1}`,
      durationSec: 1,
      keyframeAssetId: k,
    }))
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-limit/video-gen/jobs',
      payload: { ...jobBody, mode: 'image_to_video', timeline },
    })
    expect(res.statusCode).toBe(200)
    expect(recorder.requests[0]!.keyframeUrls).toHaveLength(10)
    expect(res.json().job.request.keyframeAssetIds).toHaveLength(10)
    expect(res.json().job.request.keyframesTruncated).toBe(true)
    expect(res.json().job.request.keyframesKept).toBe(10)
  })

  test('auto references use brief materials, label them and skip keyframes', async () => {
    const setImage = await uploadAsset(app, 'w-ref', 'set_image', TINY_PNG, 'image/png', 'loc.png')
    const avatar = await uploadAsset(app, 'w-ref', 'character_avatar', TINY_PNG, 'image/png', 'avatar.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-ref/video-gen/jobs',
      payload: {
        ...jobBody,
        mode: 'image_to_video',
        keyframeAssetIds: [avatar],
        brief: {
          shotDescription: '码头',
          camera: {},
          characters: [{ name: '林萧', avatarAssetId: avatar }],
          set: { name: '旧货码头', imageAssetId: setImage },
        },
      },
    })
    expect(res.statusCode).toBe(200)
    const request = recorder.requests[0]!
    expect(request.referenceImageUrls).toEqual([`https://my.host/api/dramas/w-ref/assets/${setImage}`])
    expect(request.referenceImageLabels).toEqual(['布景「旧货码头」堪景图'])
    expect(res.json().job.request.referenceImageAssetIds).toEqual([setImage])
  })

  test('auto references leave room for keyframes under the total image cap', async () => {
    const setImage = await uploadAsset(app, 'w-ref', 'set_image', TINY_PNG, 'image/png', 'loc2.png')
    const k = await uploadAsset(app, 'w-ref', 'storyboard_shot', TINY_PNG, 'image/png', 'k10.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-ref/video-gen/jobs',
      payload: {
        ...jobBody,
        mode: 'image_to_video',
        keyframeAssetIds: Array.from({ length: 10 }, () => k),
        brief: {
          shotDescription: '码头',
          camera: {},
          characters: [],
          set: { name: '旧货码头', imageAssetId: setImage },
        },
      },
    })
    expect(res.statusCode).toBe(200)
    expect(recorder.requests[0]!.referenceImageUrls).toBeUndefined()
    expect(res.json().job.request.referenceImageAssetIds).toBeUndefined()
  })

  test('explicit reference images override auto assembly', async () => {
    const setImage = await uploadAsset(app, 'w-omni', 'set_image', TINY_PNG, 'image/png', 'loc.png')
    const explicit = await uploadAsset(app, 'w-omni', 'storyboard_shot', TINY_PNG, 'image/png', 'ref.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-omni/video-gen/jobs',
      payload: {
        ...jobBody,
        prompt: '夜戏',
        referenceImageAssetIds: [explicit],
        brief: {
          shotDescription: '码头',
          camera: {},
          characters: [],
          set: { name: '旧货码头', imageAssetId: setImage },
        },
      },
    })
    expect(res.statusCode).toBe(200)
    expect(recorder.requests[0]!.referenceImageUrls).toEqual([
      `https://my.host/api/dramas/w-omni/assets/${explicit}`,
    ])
    expect(recorder.requests[0]!.referenceImageLabels).toEqual(['参考图 1'])
  })

  test('look references are composited by default, with byte-based reuse by character look', async () => {
    const avatar = await uploadAsset(app, 'w-omni', 'character_avatar', TINY_PNG, 'image/png', 'look-avatar.png')
    const styling = await uploadAsset(app, 'w-omni', 'character_styling', TINY_PNG, 'image/png', 'look-styling.png')
    const threeView = await uploadAsset(app, 'w-omni', 'character_styling', TINY_PNG, 'image/png', 'look-three-view.png')
    await app.inject({
      method: 'PUT',
      url: '/api/dramas/w-omni/characters/character_composite',
      payload: {
        id: 'character_composite', name: '林萧', color: 'slate', createdAt: 1, avatarAssetId: avatar,
        look: {
          id: 'look_default_character_composite', name: '默认造型', isDefault: true,
          assets: [
            { assetId: styling, role: 'reference', sortOrder: 0 },
            { assetId: threeView, role: 'three_view', sortOrder: 1 },
          ],
        },
      },
    })
    const body = {
      ...jobBody,
      provider: 'kcompact',
      brief: {
        shotDescription: '码头', camera: {}, set: null,
        characters: [{ characterId: 'character_composite', name: '林萧' }],
      },
    }
    const first = await app.inject({ method: 'POST', url: '/api/dramas/w-omni/video-gen/jobs', payload: body })
    expect(first.statusCode).toBe(200)
    const compositeIds = first.json().job.request.referenceImageAssetIds as string[]
    expect(compositeIds).toHaveLength(1)
    expect(compositeIds[0]).not.toBe(avatar)
    const composite = (await app.db.select().from(assets).where(eq(assets.id, compositeIds[0]!)))[0]!
    expect(composite).toMatchObject({
      type: 'character_look_composite',
      width: 1536,
      height: 1288,
    })
    expect(compactRequests[0]!.referenceImageLabels).toEqual(['角色「林萧」形象与造型参考'])
    expect(compactRequests[0]!.referenceImageUrls?.[0]).toContain(compositeIds[0])
    const second = await app.inject({ method: 'POST', url: '/api/dramas/w-omni/video-gen/jobs', payload: body })
    expect(second.json().job.request.referenceImageAssetIds).toEqual(compositeIds)
    const changedCanvas = createCanvas(2, 2)
    changedCanvas.getContext('2d').fillStyle = '#123456'
    changedCanvas.getContext('2d').fillRect(0, 0, 2, 2)
    const changedThreeView = await uploadAsset(
      app, 'w-omni', 'character_styling', changedCanvas.toBuffer('image/png'), 'image/png', 'changed-three-view.png',
    )
    await app.inject({
      method: 'PUT', url: '/api/dramas/w-omni/characters/character_composite',
      payload: {
        id: 'character_composite', name: '林萧', color: 'slate', createdAt: 1, avatarAssetId: avatar,
        look: {
          id: 'look_default_character_composite', name: '默认造型', isDefault: true,
          assets: [
            { assetId: styling, role: 'reference', sortOrder: 0 },
            { assetId: changedThreeView, role: 'three_view', sortOrder: 1 },
          ],
        },
      },
    })
    const changed = await app.inject({ method: 'POST', url: '/api/dramas/w-omni/video-gen/jobs', payload: body })
    expect(changed.json().job.request.referenceImageAssetIds[0]).not.toBe(compositeIds[0])

    const underLimit = await app.inject({
      method: 'POST', url: '/api/dramas/w-omni/video-gen/jobs',
      payload: {
        ...body,
        brief: { ...body.brief, characters: [{ characterId: 'character_composite', name: '林萧' }] },
        referenceImageAssetIds: [avatar, styling],
      },
    })
    expect(underLimit.json().job.request.referenceImageAssetIds).toHaveLength(1)
    expect(underLimit.json().job.request.referenceImageAssetIds[0]).not.toBe(avatar)
    expect(underLimit.json().job.request.referenceImageAssetIds[0]).not.toBe(styling)
  })

  test('reference videos and base video keep their roles', async () => {
    const feature = await uploadAsset(app, 'w-meta', 'shot_video', TINY_MP4, 'video/mp4', 'f.mp4')
    const base = await uploadAsset(app, 'w-meta', 'shot_video', TINY_MP4, 'video/mp4', 'b.mp4')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-meta/video-gen/jobs',
      payload: {
        ...jobBody,
        referenceVideoAssetIds: [feature],
        baseVideoAssetId: base,
      },
    })
    expect(res.statusCode).toBe(200)
    const request = recorder.requests[0]!
    expect(request.referenceVideos?.map((video) => video.role)).toEqual(['feature', 'edit'])
    expect(request.referenceVideos?.[0]?.url).toBe(`https://my.host/api/dramas/w-meta/assets/${feature}`)
    expect(res.json().job.request.referenceVideoAssetIds).toEqual([feature])
    expect(res.json().job.request.baseVideoAssetId).toBe(base)
  })

  test('inline-video providers receive bytes even when a public base URL exists', async () => {
    const feature = await uploadAsset(app, 'w-meta', 'shot_video', TINY_MP4, 'video/mp4', 'inline.mp4')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-meta/video-gen/jobs',
      payload: {
        ...jobBody,
        provider: byteVideoProvider.id,
        referenceVideoAssetIds: [feature],
      },
    })
    expect(res.statusCode).toBe(200)
    expect(byteVideoRequests[0]!.referenceVideos?.[0]).toMatchObject({
      mimeType: 'video/mp4',
      role: 'feature',
      data: expect.any(Buffer),
    })
    expect(byteVideoRequests[0]!.referenceVideos?.[0]?.url).toBe(`https://my.host/api/dramas/w-meta/assets/${feature}`)
  })

  test('subjects and voices pass through as provider-managed ids', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-meta/video-gen/jobs',
      payload: { ...jobBody, subjectIds: ['element_1'], voiceIds: ['voice_1'] },
    })
    expect(res.statusCode).toBe(200)
    expect(recorder.requests[0]!.subjects).toEqual([{ id: 'element_1', label: '主体 1' }])
    expect(recorder.requests[0]!.voices).toEqual([{ id: 'voice_1', label: '音色 1' }])
  })

  test('a video asset used as a reference image is rejected', async () => {
    const video = await uploadAsset(app, 'w-other', 'shot_video', TINY_MP4, 'video/mp4', 'x.mp4')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-other/video-gen/jobs',
      payload: { ...jobBody, referenceImageAssetIds: [video] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('not an image')
  })

  test('an asset from another drama is rejected', async () => {
    const foreign = await uploadAsset(app, 'w-other', 'storyboard_shot', TINY_PNG, 'image/png', 'foreign.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-meta/video-gen/jobs',
      payload: { ...jobBody, referenceImageAssetIds: [foreign] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('asset not found')
  })

  test('reference audio assets become referenceAudios', async () => {
    const audio = await uploadAsset(app, 'w-meta', 'reference_audio', Buffer.from('ID3'), 'audio/mpeg', 'v.mp3')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-meta/video-gen/jobs',
      payload: { ...jobBody, referenceAudioAssetIds: [audio] },
    })
    expect(res.statusCode).toBe(200)
    expect(recorder.requests[0]!.referenceAudios).toEqual([
      { assetId: audio, url: `https://my.host/api/dramas/w-meta/assets/${audio}`, label: '参考音频 1' },
    ])
    expect(res.json().job.request.referenceAudioAssetIds).toEqual([audio])
  })

  test('a shared character voice is uploaded once and keeps every owner in the label', async () => {
    const charA = 'character_shared_a'
    const charB = 'character_shared_b'
    for (const [id, name] of [[charA, '林萧'], [charB, '顾里']] as const) {
      const res = await app.inject({
        method: 'PUT',
        url: `/api/dramas/w-meta/characters/${id}`,
        payload: { id, name, color: '#fff', createdAt: Date.now() },
      })
      expect(res.statusCode).toBe(204)
    }
    const audio = await uploadAsset(app, 'w-meta', 'reference_audio', Buffer.from('ID3'), 'audio/mpeg', 'shared.mp3')
    const now = Date.now()
    await app.db.insert(videoProviderResources).values({
      id: 'vres_shared_voice',
      dramaId: 'w-meta',
      provider: 'kprobe',
      kind: 'voice',
      name: '共享音色',
      status: 'succeeded',
      sampleAssetId: audio,
      characterId: charA,
      createdAt: now,
      updatedAt: now,
    })
    await app.db.update(characters).set({ voiceResourceId: 'vres_shared_voice' }).where(eq(characters.id, charA))
    await app.db.update(characters).set({ voiceResourceId: 'vres_shared_voice' }).where(eq(characters.id, charB))

    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-meta/video-gen/jobs',
      payload: {
        ...jobBody,
        brief: {
          shotDescription: '码头',
          camera: {},
          characters: [
            { characterId: charA, name: '林萧' },
            { characterId: charB, name: '顾里' },
          ],
          set: null,
        },
      },
    })
    expect(res.statusCode).toBe(200)
    const audios = recorder.requests[0]!.referenceAudios ?? []
    expect(audios).toHaveLength(1)
    expect(audios[0]).toMatchObject({
      assetId: audio,
      url: `https://my.host/api/dramas/w-meta/assets/${audio}`,
    })
    expect(audios[0]!.label).toContain('角色「林萧」')
    expect(audios[0]!.label).toContain('角色「顾里」')
  })

  test('base video infers videoOperation=edit', async () => {
    const base = await uploadAsset(app, 'w-meta', 'shot_video', TINY_MP4, 'video/mp4', 'edit.mp4')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-meta/video-gen/jobs',
      payload: { ...jobBody, baseVideoAssetId: base },
    })
    expect(res.statusCode).toBe(200)
    expect(recorder.requests[0]!.videoOperation).toBe('edit')
    expect(res.json().job.request.videoOperation).toBe('edit')
  })

  test('an explicit videoOperation is validated against provider capabilities', async () => {
    const base = await uploadAsset(app, 'w-limit', 'shot_video', TINY_MP4, 'video/mp4', 'edit2.mp4')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-limit/video-gen/jobs',
      payload: { ...jobBody, provider: 'kmixed', baseVideoAssetId: base },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('does not support video editing')
  })

  test('frames and references are rejected when the provider forbids mixing', async () => {
    const k = await uploadAsset(app, 'w-limit', 'storyboard_shot', TINY_PNG, 'image/png', 'mixk.png')
    const ref = await uploadAsset(app, 'w-limit', 'storyboard_shot', TINY_PNG, 'image/png', 'mixr.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-limit/video-gen/jobs',
      payload: {
        ...jobBody,
        provider: 'kmixed',
        mode: 'image_to_video',
        keyframeAssetIds: [k],
        referenceImageAssetIds: [ref],
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('together with reference materials')
  })

  test('a non-audio asset cannot be a reference audio', async () => {
    const video = await uploadAsset(app, 'w-other', 'shot_video', TINY_MP4, 'video/mp4', 'notaudio.mp4')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-other/video-gen/jobs',
      payload: { ...jobBody, referenceAudioAssetIds: [video] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('not an audio')
  })

  test('reference audios are capped by the provider', async () => {
    const audios = await Promise.all(
      Array.from({ length: 11 }, (_, index) =>
        uploadAsset(app, 'w-limit', 'reference_audio', Buffer.from(`ID3${index}`), 'audio/mpeg', `cap-${index}.mp3`),
      ),
    )
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-limit/video-gen/jobs',
      payload: { ...jobBody, referenceAudioAssetIds: audios },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('at most 10 reference audios')
  })

  test('legacy succeeded subject without a fingerprint is stale: voices still bind, avatar stays a reference', async () => {
    const avatar = await uploadAsset(app, 'w-ref', 'character_avatar', TINY_PNG, 'image/png', 'auto-avatar.png')
    const set = await uploadAsset(app, 'w-ref', 'set_image', TINY_PNG, 'image/png', 'auto-loc.png')
    const now = Date.now()
    await app.db.insert(videoProviderResources).values([
      {
        id: 'vres_subject_1',
        dramaId: 'w-ref',
        provider: 'kprobe',
        kind: 'subject',
        name: '林萧',
        status: 'succeeded',
        externalId: 'element_auto',
        characterId: 'character_1',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'vres_voice_1',
        dramaId: 'w-ref',
        provider: 'kprobe',
        kind: 'voice',
        name: '林萧音色',
        status: 'succeeded',
        externalId: 'voice_auto',
        characterId: 'character_1',
        createdAt: now,
        updatedAt: now,
      },
    ])
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-ref/video-gen/jobs',
      payload: {
        ...jobBody,
        prompt: '夜戏',
        brief: {
          shotDescription: '码头',
          camera: {},
          characters: [{ characterId: 'character_1', name: '林萧', avatarAssetId: avatar }],
          set: { name: '旧货码头', imageAssetId: set },
        },
      },
    })
    expect(res.statusCode).toBe(200)
    const request = recorder.requests[0]!
    expect(request.subjects).toBeUndefined()
    expect(request.voices).toEqual([{ id: 'voice_auto', label: '音色「林萧」' }])
    expect(request.referenceImageUrls).toEqual([
      `https://my.host/api/dramas/w-ref/assets/${set}`,
      `https://my.host/api/dramas/w-ref/assets/${avatar}`,
    ])
  })

  test('too many explicit keyframes are rejected', async () => {
    const k = await uploadAsset(app, 'w-limit', 'storyboard_shot', TINY_PNG, 'image/png', 'k2.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-limit/video-gen/jobs',
      payload: { ...jobBody, mode: 'image_to_video', keyframeAssetIds: Array.from({ length: 11 }, () => k) },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('at most 10 keyframes')
  })
})
