import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { VideoGenCapabilities, VideoGenProvider, VideoGenSubjectInput, VideoGenVoiceInput } from '../src/videogen/types.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const DRAMAS = ['w-res', 'w-other']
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
  voiceSampleMaxBytes: 3 * 1024 * 1024,
}

function resourceProvider(id = 'kres') {
  const subjects: VideoGenSubjectInput[] = []
  const voices: VideoGenVoiceInput[] = []
  const deleted: { kind: string; externalId: string }[] = []
  let downloads = 0
  let voiceSeq = 0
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
      async listPresetVoices({ pageNum, pageSize }) {
        expect({ pageNum, pageSize }).toEqual({ pageNum: 2, pageSize: 20 })
        return { voices: [{ id: 'preset_1', name: '清亮女声', previewUrl: 'https://cdn.klingai.com/voice.mp3' }], total: 1 }
      },
      async downloadPresetVoice(previewUrl) {
        downloads += 1
        expect(previewUrl).toBe('https://cdn.klingai.com/voice.mp3')
        return { data: Buffer.from('ID3'), mimeType: 'audio/mpeg' }
      },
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
        voiceSeq += 1
        return { status: 'succeeded', externalId: `voice_${voiceSeq}` }
      },
      async deleteResource(kind, externalId) {
        deleted.push({ kind, externalId })
      },
    },
  }
  return { provider, subjects, voices, deleted, get downloads() { return downloads } }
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

async function upload(app: FastifyInstance, dramaId: string, type: string, bytes: Buffer, mime: string, name: string) {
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
    url: `/api/dramas/${dramaId}/assets?type=${type}`,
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
    await registerTestDramas(app, DRAMAS)
  await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-res/characters/character_1',
    payload: { id: 'character_1', name: '林萧', color: '#fff', createdAt: Date.now() },
  })
  })

  afterAll(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('providers advertise resource support', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/dramas/w-res/video-gen/providers' })
    const providers = res.json().providers as { id: string; resources: boolean }[]
    expect(providers.find((p) => p.id === 'kres')?.resources).toBe(true)
    expect(providers.find((p) => p.id === 'nores')?.resources).toBe(false)
  })

  test('create subject from two images, then lazy-poll to succeeded', async () => {
    const frontal = await upload(app, 'w-res', 'character_avatar', TINY_PNG, 'image/png', 'f.png')
    const refer = await upload(app, 'w-res', 'character_styling', TINY_PNG, 'image/png', 'r.png')
    const created = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-res/video-gen/resources/subjects',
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
        frontal: `https://my.host/api/dramas/w-res/assets/${frontal}`,
        refer: [`https://my.host/api/dramas/w-res/assets/${refer}`],
      },
    })

    const listed = await app.inject({
      method: 'GET',
      url: '/api/dramas/w-res/video-gen/resources?kind=subject&characterId=character_1',
    })
    expect(listed.statusCode).toBe(200)
    expect(listed.json().resources[0]).toMatchObject({ status: 'succeeded', externalId: 'element_1' })
  })

  test('create voice from an uploaded audio asset', async () => {
    const audio = await upload(app, 'w-res', 'reference_audio', Buffer.from('ID3'), 'audio/mpeg', 'v.mp3')
    const created = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-res/video-gen/resources/voices',
      payload: {
        name: '林萧音色',
        description: '低沉克制，适合成熟角色',
        characterId: 'character_1',
        audioAssetId: audio,
      },
    })
    expect(created.statusCode, JSON.stringify(created.json())).toBe(201)
    expect(created.json().resource).toMatchObject({
      kind: 'voice',
      status: 'processing',
      description: '低沉克制，适合成熟角色',
    })
    expect(recorder.voices[0]).toEqual({
      name: '林萧音色',
      audioUrl: `https://my.host/api/dramas/w-res/assets/${audio}`,
    })

    const listed = await app.inject({
      method: 'GET',
      url: '/api/dramas/w-res/video-gen/resources?kind=voice&characterId=character_1',
    })
    expect(listed.json().resources[0]).toMatchObject({ status: 'succeeded', externalId: 'voice_1' })
    const resourceId = listed.json().resources[0].id as string
    expect(listed.json().resources[0].isDefault).toBe(true)

    const unbound = await app.inject({
      method: 'DELETE',
      url: `/api/dramas/w-res/video-gen/resources/${resourceId}/bind?characterId=character_1`,
    })
    expect(unbound.statusCode).toBe(204)
    const afterUnbind = await app.inject({
      method: 'GET',
      url: '/api/dramas/w-res/video-gen/resources?kind=voice&characterId=character_1',
    })
    expect(afterUnbind.json().resources[0].isDefault).toBe(false)

    const afterAnotherRead = await app.inject({
      method: 'GET',
      url: '/api/dramas/w-res/video-gen/resources?kind=voice&characterId=character_1',
    })
    expect(afterAnotherRead.json().resources[0].isDefault).toBe(false)
  })

  test('voice resources are shared across characters with one default each', async () => {
    const charA = 'character_shared_a'
    const charB = 'character_shared_b'
    for (const [id, name] of [[charA, '林萧'], [charB, '顾里']] as const) {
      const res = await app.inject({
        method: 'PUT',
        url: `/api/dramas/w-res/characters/${id}`,
        payload: { id, name, color: '#fff', createdAt: Date.now() },
      })
      expect(res.statusCode).toBe(204)
    }

    const audio = await upload(app, 'w-res', 'reference_audio', Buffer.from('ID3'), 'audio/mpeg', 'shared.mp3')
    const created = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-res/video-gen/resources/voices',
      payload: { name: '共享音色', description: '两个角色共用', characterId: charA, audioAssetId: audio },
    })
    expect(created.statusCode).toBe(201)
    const voiceId = created.json().resource.id as string

    const listA = await app.inject({
      method: 'GET',
      url: `/api/dramas/w-res/video-gen/resources?kind=voice&characterId=${charA}`,
    })
    expect(listA.json().resources.find((row: { id: string }) => row.id === voiceId)).toMatchObject({
      status: 'succeeded',
      isDefault: true,
    })

    // B sees the same drama-level voice and can bind it without taking it
    // away from A.
    const listB = await app.inject({
      method: 'GET',
      url: `/api/dramas/w-res/video-gen/resources?kind=voice&characterId=${charB}`,
    })
    expect(listB.json().resources.find((row: { id: string }) => row.id === voiceId)).toMatchObject({
      isDefault: false,
    })
    const bound = await app.inject({
      method: 'POST',
      url: `/api/dramas/w-res/video-gen/resources/${voiceId}/bind`,
      payload: { characterId: charB },
    })
    expect(bound.statusCode).toBe(200)
    expect(bound.json().resource.isDefault).toBe(true)

    const listAAfterBind = await app.inject({
      method: 'GET',
      url: `/api/dramas/w-res/video-gen/resources?kind=voice&characterId=${charA}`,
    })
    expect(listAAfterBind.json().resources.find((row: { id: string }) => row.id === voiceId)?.isDefault).toBe(true)

    // A later custom voice must not silently replace an existing default.
    const audioB = await upload(app, 'w-res', 'reference_audio', Buffer.from('ID3'), 'audio/mpeg', 'b.mp3')
    const createdB = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-res/video-gen/resources/voices',
      payload: { name: '顾里音色', description: '新录', characterId: charB, audioAssetId: audioB },
    })
    const voiceBId = createdB.json().resource.id as string
    const listBAfterCreate = await app.inject({
      method: 'GET',
      url: `/api/dramas/w-res/video-gen/resources?kind=voice&characterId=${charB}`,
    })
    expect(listBAfterCreate.json().resources.find((row: { id: string }) => row.id === voiceBId)?.isDefault).toBe(false)
    expect(listBAfterCreate.json().resources.find((row: { id: string }) => row.id === voiceId)?.isDefault).toBe(true)

    // Unbinding B keeps A's default intact.
    const unbound = await app.inject({
      method: 'DELETE',
      url: `/api/dramas/w-res/video-gen/resources/${voiceId}/bind?characterId=${charB}`,
    })
    expect(unbound.statusCode).toBe(204)
    const listAStill = await app.inject({
      method: 'GET',
      url: `/api/dramas/w-res/video-gen/resources?kind=voice&characterId=${charA}`,
    })
    expect(listAStill.json().resources.find((row: { id: string }) => row.id === voiceId)?.isDefault).toBe(true)

    // Deleting a shared voice clears every character reference.
    const deleted = await app.inject({ method: 'DELETE', url: `/api/dramas/w-res/video-gen/resources/${voiceId}` })
    expect(deleted.statusCode).toBe(204)
    for (const id of [charA, charB]) {
      const listed = await app.inject({
        method: 'GET',
        url: `/api/dramas/w-res/video-gen/resources?kind=voice&characterId=${id}`,
      })
      expect(listed.json().resources.some((row: { id: string; isDefault: boolean }) => row.id === voiceId && row.isDefault))
        .toBe(false)
    }
  })

  test('rejects a voice sample above the provider limit', async () => {
    const audio = await upload(
      app,
      'w-res',
      'reference_audio',
      Buffer.alloc(3 * 1024 * 1024 + 1),
      'audio/mpeg',
      'oversize.mp3',
    )
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-res/video-gen/resources/voices',
      payload: { name: '过大音色', description: '超过上限', audioAssetId: audio },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('must not exceed 3 MB')
  })

  test('delete removes the row and calls the provider', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/dramas/w-res/video-gen/resources?kind=subject' })
    const id = list.json().resources[0].id as string
    const del = await app.inject({ method: 'DELETE', url: `/api/dramas/w-res/video-gen/resources/${id}` })
    expect(del.statusCode).toBe(204)
    expect(recorder.deleted).toContainEqual({ kind: 'subject', externalId: 'element_1' })
    const after = await app.inject({ method: 'GET', url: `/api/dramas/w-res/video-gen/resources/${id}` })
    expect(after.statusCode).toBe(404)
  })

  test('selects, caches and reuses a preset voice as the character default', async () => {
    const characterId = 'character_preset'
    const character = {
      id: characterId,
      name: '林萧',
      color: '#fff',
      createdAt: Date.now(),
    }
    const createdCharacter = await app.inject({ method: 'PUT', url: `/api/dramas/w-res/characters/${characterId}`, payload: character })
    expect(createdCharacter.statusCode).toBe(204)
    const payload = {
      voiceId: 'preset_1',
      name: '清亮女声',
      previewUrl: 'https://cdn.klingai.com/voice.mp3',
      characterId,
    }
    const created = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-res/video-gen/providers/kres/preset-voices/select',
      payload,
    })
    expect(created.statusCode).toBe(201)
    expect(created.json().resource).toMatchObject({
      kind: 'voice', origin: 'provider_preset', status: 'succeeded', externalId: 'preset_1', isDefault: true,
    })
    const sampleAssetId = created.json().resource.sampleAssetId as string
    expect(sampleAssetId).toBeTruthy()
    const asset = await app.inject({ method: 'GET', url: `/api/dramas/w-res/assets/${sampleAssetId}` })
    expect(asset.statusCode).toBe(200)
    expect(asset.rawPayload.toString()).toBe('ID3')

    const again = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-res/video-gen/providers/kres/preset-voices/select',
      payload,
    })
    expect(again.json().resource.id).toBe(created.json().resource.id)
    expect(recorder.downloads).toBe(1)

    const savedCharacter = await app.inject({ method: 'PUT', url: `/api/dramas/w-res/characters/${characterId}`, payload: { ...character, bio: 'updated' } })
    expect(savedCharacter.statusCode).toBe(204)
    const listed = await app.inject({ method: 'GET', url: `/api/dramas/w-res/video-gen/resources?kind=voice&characterId=${characterId}` })
    expect(listed.json().resources[0].isDefault).toBe(true)
  })

  test('a preset without a preview is still selectable for Kling', async () => {
    const characterId = 'character_preset_no_preview'
    await app.inject({
      method: 'PUT',
      url: `/api/dramas/w-res/characters/${characterId}`,
      payload: { id: characterId, name: '顾里', color: '#fff', createdAt: Date.now() },
    })
    const downloadsBefore = recorder.downloads
    const created = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-res/video-gen/providers/kres/preset-voices/select',
      payload: { voiceId: 'preset_no_preview', name: '无试听官方音色', characterId },
    })
    expect(created.statusCode).toBe(201)
    expect(created.json().resource).toMatchObject({
      origin: 'provider_preset',
      externalId: 'preset_no_preview',
      sampleAssetId: null,
      isDefault: true,
    })
    expect(recorder.downloads).toBe(downloadsBefore)
  })

  test('cross-drama assets are rejected', async () => {
    const foreign = await upload(app, 'w-other', 'character_avatar', TINY_PNG, 'image/png', 'x.png')
    const foreign2 = await upload(app, 'w-other', 'character_styling', TINY_PNG, 'image/png', 'x2.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-res/video-gen/resources/subjects',
      payload: { name: 'x', description: 'y', imageAssetIds: [foreign, foreign2] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('asset not found')
  })

  test('a provider without resource support is rejected', async () => {
    const img = await upload(app, 'w-res', 'character_avatar', TINY_PNG, 'image/png', 'z.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-res/video-gen/resources/subjects',
      payload: { provider: 'nores', name: 'x', description: 'y', imageAssetIds: [img, img] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('does not support subject/voice resources')
  })

  test('voice requires an audio asset', async () => {
    const img = await upload(app, 'w-other', 'character_avatar', TINY_PNG, 'image/png', 'a.png')
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/w-other/video-gen/resources/voices',
      payload: { name: 'x', description: 'y', audioAssetId: img },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('not an audio')
  })
})
