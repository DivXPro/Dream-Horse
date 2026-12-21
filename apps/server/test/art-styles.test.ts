import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { sets } from '../src/db/schema.js'
import type { ImageGenProvider } from '../src/imagegen/types.js'
import type { VideoGenProvider } from '../src/videogen/types.js'
import { LOCAL_USER_ID } from '../src/identity.js'

const imageProvider: ImageGenProvider = {
  id: 'style-image',
  capabilities: {
    modes: ['text_to_image'], maxReferences: 0, sizeHandling: 'arbitrary', execution: 'async',
    supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
  },
  async generate() { return { kind: 'pending', providerTaskId: 'image-task' } },
}

const videoProvider: VideoGenProvider = {
  id: 'style-video',
  capabilities: {
    modes: ['text_to_video'], aspectRatios: ['16:9'], durationRange: [4, 15],
    resolutions: ['720p'], maxFrames: 0, frameInput: 'bytes', execution: 'async',
    supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: false, keyframes: false },
  },
  async generate() { return { kind: 'pending', providerTaskId: 'video-task' } },
  async checkTask(providerTaskId) { return { kind: 'pending', providerTaskId } },
}

let app: FastifyInstance
let directory: string

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'dreamloom-style-library-'))
  app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(directory),
    imageGen: { providers: new Map([[imageProvider.id, imageProvider]]), defaultProvider: imageProvider.id },
    videoGen: { providers: new Map([[videoProvider.id, videoProvider]]), defaultProvider: videoProvider.id },
    principalProvider: {
      resolve: async (request) => ({
        userId: request.headers['x-other-style-user'] ? 'other-style-user' : LOCAL_USER_ID,
        actorType: 'user',
        scopes: ['drama:read', 'drama:write'],
      }),
    },
  })
})

afterAll(async () => {
  await app.close()
  rmSync(directory, { recursive: true, force: true })
})

async function createDrama(artStyle: string) {
  const response = await app.inject({
    method: 'POST', url: '/api/dramas', payload: { name: 'Style test', primaryLanguage: 'en', artStyle },
  })
  expect(response.statusCode, response.body).toBe(201)
  return response.json().id as string
}

async function scout(dramaId: string) {
  const response = await app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/image-gen/entity-image-jobs`,
    payload: { entityId: 'test-set', kind: 'scout', contentLanguage: 'en' },
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json().job
}

async function shoot(dramaId: string, options: Record<string, unknown> = {}) {
  const response = await app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/video-gen/jobs`,
    payload: {
      prompt: 'A door opens.', contentLanguage: 'en', mode: 'text_to_video',
      durationSec: 5, aspectRatio: '16:9', resolution: '720p', ...options,
    },
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json().job.request
}

test('preserves the original presets and lets each user maintain their own library', async () => {
  const initial = await app.inject('/api/art-styles')
  expect(initial.statusCode, initial.body).toBe(200)
  expect(initial.json().styles.map((style: { id: string }) => style.id)).toEqual([
    'realist', 'fresh', 'retro', 'medieval', 'candlelight', 'symmetry', 'hongkong', 'noir',
    'coldthriller', 'cyberpunk', 'mingperiod', 'wasteland', 'anime2d', 'semirealistic', 'uscomic', 'tang3d',
  ])
  expect(initial.json().styles[0]).toMatchObject({
    name: '写实电影', referenceImage: 'production/styles/realist.webp', archived: false,
    imagePrompt: expect.any(String), videoPrompt: expect.any(String),
  })
  expect(initial.json().styles).toContainEqual(expect.objectContaining({
    id: 'semirealistic', name: '半写实厚涂', referenceImage: 'production/styles/semirealistic.webp', archived: false,
  }))
  const edited = await app.inject({
    method: 'PATCH', url: '/api/art-styles/realist', payload: { name: 'Location realism' },
  })
  expect(edited.statusCode, edited.body).toBe(200)
  expect(edited.json().style.name).toBe('Location realism')
  const other = await app.inject({ url: '/api/art-styles', headers: { 'x-other-style-user': 'yes' } })
  expect(other.json().styles[0].name).toBe('写实电影')
})

test('uses updated medium-specific prompts on new jobs and keeps archived references usable', async () => {
  const created = await app.inject({
    method: 'POST', url: '/api/art-styles',
    payload: { name: 'Ink wash', imagePrompt: 'Ink on mulberry paper.', videoPrompt: 'Ink flows between frames.' },
  })
  expect(created.statusCode, created.body).toBe(201)
  const { id: styleId } = created.json().style
  const dramaId = await createDrama(styleId)
  await app.db.insert(sets).values({ id: 'test-set', dramaId, name: 'Station', createdAt: 1, updatedAt: 1 })

  const first = await scout(dramaId)
  expect(first.request.composedPrompt).toContain('Ink on mulberry paper.')
  expect(first.request.composedPrompt).not.toContain('Ink flows between frames.')
  expect((await shoot(dramaId, { normalizedPrompt: 'The door opens slowly.' })).composedPrompt)
    .toContain('Ink flows between frames.')
  expect((await shoot(dramaId, { artStyle: '' })).composedPrompt ?? '').not.toContain('Ink flows')

  const edited = await app.inject({
    method: 'PATCH', url: `/api/art-styles/${styleId}`,
    payload: { imagePrompt: 'Dry brush on linen.', archived: true },
  })
  expect(edited.statusCode, edited.body).toBe(200)
  const available = await app.inject('/api/art-styles')
  expect(available.json().styles.map((style: { id: string }) => style.id)).not.toContain(styleId)
  const project = await app.inject(`/api/dramas/${dramaId}/art-styles?includeArchived=1`)
  expect(project.json().styles).toContainEqual(expect.objectContaining({ id: styleId, archived: true }))
  expect((await scout(dramaId)).request.composedPrompt).toContain('Dry brush on linen.')
  const before = await app.inject(`/api/dramas/${dramaId}/image-gen/jobs/${first.id}`)
  expect(before.json().job.request.composedPrompt).toBe(first.request.composedPrompt)
})

test('expands old translated names and preserves unmatched legacy labels', async () => {
  const localized = await createDrama('Réalisme cinématographique')
  const known = await shoot(localized)
  expect(known.composedPrompt).toContain('Natural')
  const retired = await createDrama('赛璐珞动画')
  expect((await shoot(retired)).composedPrompt).toContain('赛璐珞动画')
  const summary = await app.inject(`/api/dramas/${retired}`)
  expect(summary.json().artStyle).toBe('赛璐珞动画')
})
