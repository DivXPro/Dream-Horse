import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { videoProviderResources } from '../src/db/schema.js'
import type {
  VideoGenCapabilities,
  VideoGenRequest,
  VideoGenResourceCheck,
  VideoGenSubjectInput,
  VideoGenVoiceInput,
} from '../src/videogen/types.js'
import { registerTestDramas } from './fixtures/register-dramas.js'
import { createCanvas } from '@napi-rs/canvas'

const DRAMA = 'w-subj'
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)
const COMPOSITE_PNG = (() => {
  const canvas = createCanvas(2, 2)
  canvas.getContext('2d').fillStyle = '#345678'
  canvas.getContext('2d').fillRect(0, 0, 2, 2)
  return canvas.toBuffer('image/png')
})()

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '9:16'],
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
    mixedReferences: true,
  },
  execution: 'async',
  maxReferenceImages: 10,
  maxSubjects: 7,
  maxVoices: 3,
  maxTotalImages: 10,
  maxTotalReferences: 15,
}

function subjectProvider() {
  const created: VideoGenSubjectInput[] = []
  const requests: VideoGenRequest[] = []
  const checks: VideoGenResourceCheck[] = []
  let configHash = 'config-a'
  const provider = {
    id: 'kprobe',
    get configHash() {
      return configHash
    },
    capabilities: CAPABILITIES,
    resources: {
      async createSubject(input: VideoGenSubjectInput) {
        created.push(input)
        return { providerTaskId: `subject_task_${created.length}` }
      },
      async checkSubject() {
        return checks.shift() ?? { status: 'succeeded' as const, externalId: `element_${created.length}` }
      },
      async createVoice(_input: VideoGenVoiceInput) {
        return { providerTaskId: 'voice_task' }
      },
      async checkVoice() {
        return { status: 'succeeded' as const, externalId: 'voice_1' }
      },
    },
    async generate(request: VideoGenRequest) {
      requests.push(request)
      return { kind: 'pending' as const, providerTaskId: `video_task_${requests.length}` }
    },
    async checkTask(taskId: string) {
      return { kind: 'pending' as const, providerTaskId: taskId }
    },
  }
  return {
    provider,
    created,
    requests,
    checks,
    changeConfig: () => {
      configHash = 'config-b'
    },
  }
}

async function uploadAsset(app: FastifyInstance, type: string, filename: string, bytes: Buffer = TINY_PNG): Promise<string> {
  const boundary = '----dreamloom-subject-boundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const res = await app.inject({
    method: 'POST',
    url: `/api/dramas/${DRAMA}/assets?type=${type}`,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  })
  expect(res.statusCode).toBe(201)
  return res.json().assetId as string
}

async function putCharacter(app: FastifyInstance, input: {
  id: string
  avatarAssetId?: string
  referenceAssetId?: string
  threeViewAssetId?: string
  stylingNote?: string
}): Promise<LightMyRequestResponse> {
  const lookAssets = [
    ...(input.referenceAssetId
      ? [{ assetId: input.referenceAssetId, role: 'reference' as const, sortOrder: 0 }]
      : []),
    ...(input.threeViewAssetId
      ? [{ assetId: input.threeViewAssetId, role: 'three_view' as const, sortOrder: input.referenceAssetId ? 1 : 0 }]
      : []),
  ]
  return (await app.inject({
    method: 'PUT',
    url: `/api/dramas/${DRAMA}/characters/${input.id}`,
    payload: {
      id: input.id,
      name: '林萧',
      color: 'slate',
      createdAt: 1,
      ...(input.avatarAssetId ? { avatarAssetId: input.avatarAssetId } : {}),
      ...(lookAssets.length > 0 || input.stylingNote ? {
        look: {
          id: `look_default_${input.id}`, name: '默认造型', isDefault: true,
          ...(input.stylingNote ? { stylingNote: input.stylingNote } : {}),
          assets: lookAssets,
        },
      } : {}),
    },
  })) as LightMyRequestResponse
}

function jobBody(characterId: string, avatarAssetId: string) {
  return {
    prompt: '夜戏',
    durationSec: 5,
    resolution: '720p',
    brief: {
      shotDescription: '码头',
      camera: {},
      characters: [{ characterId, name: '林萧', avatarAssetId }],
      set: null,
    },
  }
}

async function postJob(app: FastifyInstance, body: unknown): Promise<LightMyRequestResponse> {
  return (await app.inject({
    method: 'POST',
    url: `/api/dramas/${DRAMA}/video-gen/jobs`,
    payload: body as Record<string, unknown>,
  })) as LightMyRequestResponse
}

async function getJob(app: FastifyInstance, id: string): Promise<LightMyRequestResponse> {
  return (await app.inject({
    method: 'GET',
    url: `/api/dramas/${DRAMA}/video-gen/jobs/${id}`,
  })) as LightMyRequestResponse
}

describe('on-demand Kling subject registration', () => {
  let app: FastifyInstance
  let dir: string
  const fake = subjectProvider()

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dreamloom-subject-'))
    app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(join(dir, 'assets')),
      videoGen: {
        providers: new Map([['kprobe', fake.provider]]),
        defaultProvider: 'kprobe',
        publicBaseUrl: 'https://my.host',
      },
    })
    await registerTestDramas(app, [DRAMA])
  })

  afterAll(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })

  beforeEach(() => {
    fake.created.length = 0
    fake.requests.length = 0
    fake.checks.length = 0
  })

  test('saving characters/looks never registers; first shoot enqueues, reuses, and history is stable', async () => {
    const avatar = await uploadAsset(app, 'character_avatar', 'avatar.png')
    const styling = await uploadAsset(app, 'character_styling', 'styling.png')
    const threeView = await uploadAsset(app, 'character_styling', 'three-view.png')
    expect((await putCharacter(app, {
      id: 'character_1',
      avatarAssetId: avatar,
      referenceAssetId: styling,
      threeViewAssetId: threeView,
      stylingNote: '黑色风衣',
    })).statusCode).toBe(204)
    // Saving must not touch the provider.
    expect(fake.created).toHaveLength(0)
    expect(await app.db.select().from(videoProviderResources)).toHaveLength(0)
    const status = await app.inject({
      method: 'GET',
      url: `/api/dramas/${DRAMA}/video-gen/subjects/status?characterId=character_1`,
    })
    expect(status.statusCode).toBe(200)
    expect(status.json().status).toMatchObject({
      state: 'not_registered',
      lookId: 'look_default_character_1',
      sourceRevision: expect.any(String),
    })

    const first = await postJob(app, jobBody('character_1', avatar))
    expect(first.statusCode).toBe(200)
    expect(first.json().job.status).toBe('preparing_subject')
    // Enqueue only; no provider call until the job is advanced.
    expect(fake.created).toHaveLength(0)
    const rows = await app.db.select().from(videoProviderResources)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.status).toBe('queued')
    expect(rows[0]!.lookId).toBe('look_default_character_1')
    expect(rows[0]!.sourceRevision).toBeTruthy()
    expect(rows[0]!.providerConfigHash).toBe('config-a')

    // Polling the job drives submission; subject task is still processing.
    const progressed = await getJob(app, first.json().job.id)
    expect(progressed.json().job.status).toBe('preparing_subject')
    expect(fake.created).toHaveLength(1)
    expect(fake.created[0]!.imageUrls?.frontal).toContain(avatar)
    expect(fake.created[0]!.imageUrls?.refer).toEqual([
      expect.stringContaining(threeView),
    ])
    expect(JSON.stringify(fake.created[0]!.imageUrls)).not.toContain(styling)

    // Registering succeeds → job submits the video with the subject binding.
    fake.checks.push({ status: 'succeeded', externalId: 'element_1' })
    const submitted = await getJob(app, first.json().job.id)
    expect(submitted.json().job.status).toBe('running')
    expect(fake.requests).toHaveLength(1)
    expect(fake.requests[0]!.subjects).toEqual([{ id: 'element_1', label: '主体「林萧」' }])
    const readyStatus = await app.inject({
      method: 'GET',
      url: `/api/dramas/${DRAMA}/video-gen/subjects/status?characterId=character_1`,
    })
    expect(readyStatus.json().status).toMatchObject({
      state: 'ready',
      externalId: 'element_1',
    })

    // Second shoot with unchanged images reuses the version with zero calls.
    const second = await postJob(app, jobBody('character_1', avatar))
    expect(second.json().job.status).toBe('running')
    expect(fake.created).toHaveLength(1)
    expect(fake.requests).toHaveLength(2)
    expect(fake.requests[1]!.subjects).toEqual([{ id: 'element_1', label: '主体「林萧」' }])

    // Changing the default look creates a new version; the old job snapshot stays.
    const threeView2 = await uploadAsset(app, 'character_styling', 'three-view2.png')
    await putCharacter(app, {
      id: 'character_1',
      avatarAssetId: avatar,
      referenceAssetId: styling,
      threeViewAssetId: threeView2,
      stylingNote: '红色礼服',
    })
    const third = await postJob(app, jobBody('character_1', avatar))
    expect(third.json().job.status).toBe('preparing_subject')
    const jobs = (await app.inject({
      method: 'GET',
      url: `/api/dramas/${DRAMA}/video-gen/jobs`,
    })) as LightMyRequestResponse
    const firstSnapshot = jobs.json().jobs.find((job: { id: string }) => job.id === first.json().job.id)
    expect(firstSnapshot.request.subjectBindings[0].externalId).toBe('element_1')
  })

  test('two concurrent jobs for one version create a single registration', async () => {
    const avatar = await uploadAsset(app, 'character_avatar', 'avatar-c.png')
    const threeView = await uploadAsset(app, 'character_styling', 'three-view-c.png')
    await putCharacter(app, { id: 'character_c', avatarAssetId: avatar, threeViewAssetId: threeView })
    const [a, b] = await Promise.all([
      postJob(app, jobBody('character_c', avatar)),
      postJob(app, jobBody('character_c', avatar)),
    ])
    expect(a.json().job.status).toBe('preparing_subject')
    expect(b.json().job.status).toBe('preparing_subject')
    const rows = (await app.db.select().from(videoProviderResources)).filter(
      (row) => row.characterId === 'character_c',
    )
    expect(rows).toHaveLength(1)
    await getJob(app, a.json().job.id)
    expect(fake.created.filter((input) => input.name === '林萧')).toHaveLength(1)
  })

  test('resolves the current avatar/look from the database and avoids duplicate ordinary refs', async () => {
    const avatar = await uploadAsset(app, 'character_avatar', 'avatar-db.png')
    const styling = await uploadAsset(app, 'character_styling', 'styling-db.png')
    const threeView = await uploadAsset(app, 'character_styling', 'three-view-db.png')
    await putCharacter(app, {
      id: 'character_db',
      avatarAssetId: avatar,
      referenceAssetId: styling,
      threeViewAssetId: threeView,
    })
    const res = await postJob(app, {
      ...jobBody('character_db', avatar),
      brief: {
        shotDescription: '码头',
        camera: {},
        characters: [{ characterId: 'character_db', name: '林萧' }],
        set: null,
        references: ['角色形象', '定妆照'],
        materialUsages: [{ characterId: 'character_db', purpose: '身份与服装', scope: '全片' }],
      },
      referenceImageAssetIds: [avatar, styling, threeView],
    })
    expect(res.json().job.status).toBe('preparing_subject')
    await getJob(app, res.json().job.id)
    expect(fake.created.at(-1)!.imageUrls?.frontal).toContain(avatar)
    expect(fake.created.at(-1)!.imageUrls?.refer).toEqual([expect.stringContaining(threeView)])

    fake.checks.push({ status: 'succeeded', externalId: 'element_db' })
    const submitted = await getJob(app, res.json().job.id)
    expect(submitted.json().job.status).toBe('running')
    const request = fake.requests.at(-1)!
    expect(request.subjects).toEqual([
      {
        id: 'element_db',
        label: '主体「林萧」',
        purpose: '身份与服装',
        scope: '全片',
      },
    ])
    expect(request.referenceImageUrls).toBeUndefined()
  })

  test('a provider config change invalidates the old subject and registers a new one', async () => {
    const avatar = await uploadAsset(app, 'character_avatar', 'avatar-k.png')
    const threeView = await uploadAsset(app, 'character_styling', 'three-view-k.png')
    await putCharacter(app, { id: 'character_k', avatarAssetId: avatar, threeViewAssetId: threeView })
    const first = await postJob(app, jobBody('character_k', avatar))
    await getJob(app, first.json().job.id)
    fake.checks.push({ status: 'succeeded', externalId: 'element_k' })
    await getJob(app, first.json().job.id)
    expect(fake.created).toHaveLength(1)

    fake.changeConfig()
    const next = await postJob(app, jobBody('character_k', avatar))
    expect(next.json().job.status).toBe('preparing_subject')
    const rows = (await app.db.select().from(videoProviderResources)).filter(
      (row) => row.characterId === 'character_k',
    )
    expect(rows.map((row) => row.providerConfigHash).sort()).toEqual(['config-a', 'config-b'])
  })

  test('insufficient images degrade to ordinary references without a resource row', async () => {
    const avatar = await uploadAsset(app, 'character_avatar', 'avatar-d.png')
    await putCharacter(app, { id: 'character_d', avatarAssetId: avatar })
    const res = await postJob(app, jobBody('character_d', avatar))
    expect(res.statusCode).toBe(200)
    expect(res.json().job.status).toBe('running')
    const rows = (await app.db.select().from(videoProviderResources)).filter(
      (row) => row.characterId === 'character_d',
    )
    expect(rows).toHaveLength(0)
    const request = fake.requests.at(-1)!
    expect(request.subjects).toBeUndefined()
    expect(request.referenceImageUrls?.some((url) => url.includes(avatar))).toBe(true)
    expect(request.prompt).toContain('降级')
  })

  test('failed registration degrades the job; manual retry re-enqueues', async () => {
    const avatar = await uploadAsset(app, 'character_avatar', 'avatar-f.png', COMPOSITE_PNG)
    const threeView = await uploadAsset(app, 'character_styling', 'three-view-f.png', COMPOSITE_PNG)
    await putCharacter(app, { id: 'character_f', avatarAssetId: avatar, threeViewAssetId: threeView })
    const res = await postJob(app, jobBody('character_f', avatar))
    await getJob(app, res.json().job.id)
    fake.checks.push({ status: 'failed', message: 'bad images' })
    const degraded = await getJob(app, res.json().job.id)
    expect(degraded.json().job.status).toBe('running')
    const compositeId = degraded.json().job.request.referenceImageAssetIds[0] as string
    expect(compositeId).toMatch(/^asset_look_/)
    expect(compositeId).not.toBe(avatar)
    expect(compositeId).not.toBe(threeView)
    expect(fake.requests.at(-1)!.referenceImageUrls).toHaveLength(1)
    expect(fake.requests.at(-1)!.referenceImageUrls?.[0]).toContain(compositeId)
    const row = (await app.db.select().from(videoProviderResources)).find(
      (item) => item.characterId === 'character_f',
    )!
    expect(row.status).toBe('failed')
    expect(row.nextAttemptAt).toBeGreaterThan(Date.now())

    const retried = (await app.inject({
      method: 'POST',
      url: `/api/dramas/${DRAMA}/video-gen/resources/${row.id}/retry`,
    })) as LightMyRequestResponse
    expect(retried.statusCode).toBe(200)
    expect(retried.json().resource.status).toBe('processing')
    expect(fake.created).toHaveLength(2)
  })

  test('a failed registration is retried by the next generation after cooldown', async () => {
    const avatar = await uploadAsset(app, 'character_avatar', 'avatar-r.png', COMPOSITE_PNG)
    const threeView = await uploadAsset(app, 'character_styling', 'three-view-r.png', COMPOSITE_PNG)
    await putCharacter(app, { id: 'character_r', avatarAssetId: avatar, threeViewAssetId: threeView })
    const first = await postJob(app, jobBody('character_r', avatar))
    await getJob(app, first.json().job.id)
    fake.checks.push({ status: 'failed', message: 'temporary failure' })
    const degraded = await getJob(app, first.json().job.id)
    expect(degraded.json().job.status).toBe('running')
    const row = (await app.db.select().from(videoProviderResources)).find(
      (item) => item.characterId === 'character_r',
    )!
    expect(fake.created).toHaveLength(1)

    // During cooldown the next generation degrades instead of re-calling.
    const cooling = await postJob(app, jobBody('character_r', avatar))
    expect(cooling.json().job.status).toBe('running')
    expect(fake.created).toHaveLength(1)

    await app.db
      .update(videoProviderResources)
      .set({ nextAttemptAt: Date.now() - 1 })
      .where(eq(videoProviderResources.id, row.id))
    const next = await postJob(app, jobBody('character_r', avatar))
    expect(next.json().job.status).toBe('preparing_subject')
    expect(fake.created).toHaveLength(1)
    expect(
      (await app.db.select().from(videoProviderResources).where(eq(videoProviderResources.id, row.id)))[0]!.status,
    ).toBe('queued')

    await getJob(app, next.json().job.id)
    expect(fake.created).toHaveLength(2)
  })
})
