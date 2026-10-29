import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { VideoGenCapabilities, VideoGenProvider, VideoGenSubjectInput, VideoGenVoiceInput } from '../src/videogen/types.js'
import { registerTestWorkspaces } from './fixtures/register-workspaces.js'

const WORKSPACES = ['w-res', 'w-other']
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9'],
  durationRange: [3, 10],
  resolutions: ['720p'],
  maxFrames: 0,
  frameInput: 'url',
  supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: false, keyframes: false },
  execution: 'async',
}

function resourceProvider(id = 'kres') {
  const subjects: VideoGenSubjectInput[] = []
  const voices: VideoGenVoiceInput[] = []
  const deleted: { kind: string; externalId: string }[] = []
  const provider: VideoGenProvider = {
    id,
    capabilities: CAPABILITIES,
    async generate() {
      return { kind: 'pending', providerTaskId: 'x' }
    },
    async checkTask(taskId) {
      return { kind: 'pending', providerTaskId: taskId }
    },
    resources: {
      async createSubject(input) {
        subjects.push(input)
        return { providerTaskId: 'task_el' }
      },
      async checkSubject() {
        return { status: 'succeeded', externalId: 'element_1' }
      },
      async createVoice(input) {
        voices.push(input)
        return { providerTaskId: 'task_voice' }
      },
      async checkVoice() {
        return { status: 'succeeded', externalId: 'voice_1' }
      },
      async deleteResource(kind, externalId) {
        deleted.push({ kind, externalId })
      },
    },
  }
  return { provider, subjects, voices, deleted }
}

function noResourceProvider(): VideoGenProvider {
  return {
    id: 'nores',
    capabilities: CAPABILITIES,
    async generate() {
      return { kind: 'pending', providerTaskId: 'x' }
    },
    async checkTask(taskId) {
      return { kind: 'pending', providerTaskId: taskId }
    },
  }
}

async function upload(app: FastifyInstance, workspaceId: string, type: string, bytes: Buffer, mime: string, name: string) {
  const boundary = '----dreamloom-res-boundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${mime}\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const res = await app.inject({
    method: 'POST',
    url: `/api/workspaces/${workspaceId}/assets?type=${type}`,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  })
  expect(res.statusCode).toBe(201)
  return res.json().assetId as string
}

describe('video-gen resources routes', () => {
  let app: FastifyInstance
  let dir: string
  const recorder = resourceProvider()

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dreamloom-video-resources-'))
    app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(dir),
      videoGen: {
        providers: new Map([
          [recorder.provider.id, recorder.provider],
          ['nores', noResourceProvider()],
        ]),
        defaultProvider: recorder.provider.id,
        publicBaseUrl: 'https://my.host',
        frameExtractor: async () => null,
      },
    })
    await registerTestWorkspaces(app, WORKSPACES)
  })

  afterAll(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('providers advertise resource support', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/workspaces/w-res/video-gen/providers' })
    const providers = res.json().providers as { id: string; resources: boolean }[]
    expect(providers.find((p) => p.id === 'kres')?.resources).toBe(true)
    expect(providers.find((p) => p.id === 'nores')?.resources).toBe(false)
  })

  test('create subject from two images, then lazy-poll to succeeded', async () => {
    const frontal = await upload(app, 'w-res', 'character_avatar', TINY_PNG, 'image/png', 'f.png')
    const refer = await upload(app, 'w-res', 'character_styling', TINY_PNG, 'image/png', 'r.png')
    const created = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w-res/video-gen/resources/subjects',
      payload: {
        name: '林萧',
        description: '短发，黑色西装',
        characterId: 'character_1',
        imageAssetIds: [frontal, refer],
      },
    })
    expect(created.statusCode).toBe(201)
    const resource = created.json().resource
    expect(resource).toMatchObject({
      provider: 'kres',
      kind: 'subject',
      name: '林萧',
      status: 'processing',
      characterId: 'character_1',
    })
    expect(recorder.subjects[0]).toEqual({
      name: '林萧',
      description: '短发，黑色西装',
      imageUrls: {
        frontal: `https://my.host/api/workspaces/w-res/assets/${frontal}`,
        refer: [`https://my.host/api/workspaces/w-res/assets/${refer}`],
      },
    })

    const listed = await app.inject({
      method: 'GET',
      url: '/api/workspaces/w-res/video-gen/resources?kind=subject&characterId=character_1',
    })
    expect(listed.statusCode).toBe(200)
    expect(listed.json().resources[0]).toMatchObject({ status: 'succeeded', externalId: 'element_1' })
  })

  test('create voice from an uploaded audio asset', async () => {
    const audio = await upload(app, 'w-res', 'reference_audio', Buffer.from('ID3'), 'audio/mpeg', 'v.mp3')
    const created = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w-res/video-gen/resources/voices',
      payload: { name: '林萧音色', characterId: 'character_1', audioAssetId: audio },
    })
    expect(created.statusCode).toBe(201)
    expect(created.json().resource).toMatchObject({ kind: 'voice', status: 'processing' })
    expect(recorder.voices[0]).toEqual({
      name: '林萧音色',
      audioUrl: `https://my.host/api/workspaces/w-res/assets/${audio}`,
    })

    const listed = await app.inject({
      method: 'GET',
      url: '/api/workspaces/w-res/video-gen/resources?kind=voice&characterId=character_1',
    })
    expect(listed.json().resources[0]).toMatchObject({ status: 'succeeded', externalId: 'voice_1' })
  })

  test('delete removes the row and calls the provider', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/workspaces/w-res/video-gen/resources?kind=subject' })
    const id = list.json().resources[0].id as string
    const del = await app.inject({ method: 'DELETE', url: `/api/workspaces/w-res/video-gen/resources/${id}` })
    expect(del.statusCode).toBe(204)
    expect(recorder.deleted).toEqual([{ kind: 'subject', externalId: 'element_1' }])
    const after = await app.inject({ method: 'GET', url: `/api/workspaces/w-res/video-gen/resources/${id}` })
    expect(after.statusCode).toBe(404)
  })

  test('cross-workspace assets are rejected', async () => {
    const foreign = await upload(app, 'w-other', 'character_avatar', TINY_PNG, 'image/png', 'x.png')
    const foreign2 = await upload(app, 'w-other', 'character_styling', TINY_PNG, 'image/png', 'x2.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w-res/video-gen/resources/subjects',
      payload: { name: 'x', description: 'y', imageAssetIds: [foreign, foreign2] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('asset not found')
  })

  test('a provider without resource support is rejected', async () => {
    const img = await upload(app, 'w-res', 'character_avatar', TINY_PNG, 'image/png', 'z.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w-res/video-gen/resources/subjects',
      payload: { provider: 'nores', name: 'x', description: 'y', imageAssetIds: [img, img] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('does not support subject/voice resources')
  })

  test('voice requires an audio asset', async () => {
    const img = await upload(app, 'w-other', 'character_avatar', TINY_PNG, 'image/png', 'a.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w-other/video-gen/resources/voices',
      payload: { name: 'x', audioAssetId: img },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('not an audio')
  })
})
