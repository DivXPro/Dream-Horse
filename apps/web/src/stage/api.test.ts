import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { LibraryError as CameraStudioLibraryError } from '@dreamerbird/workbench/library-source'
import { buildServer } from '../../../server/src/server.js'
import { createLocalObjectStorage } from '../../../server/src/storage/local.js'
import { registerDrama } from '../../../server/src/tenancy.js'
import {
  createStageScene,
  LibraryError,
  deleteStageScene,
  getStageScene,
  getStageSceneMetadata,
  importStageLibraryEntry,
  importStageScene,
  listStageScenes,
  publishStageLibraryEntry,
  publishStageScene,
  updateStageScene,
} from './api.js'

let app: Awaited<ReturnType<typeof buildServer>>
let assetsDir: string
let options: { baseUrl: string; dramaId: string; fetchFn: typeof fetch }

beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-stage-api-'))
  app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(assetsDir),
    migrationsFolder: resolve(process.cwd(), '../server/drizzle'),
  })
  await registerDrama(app.db, 'w1')
  const fetchFn: typeof fetch = async (input, init) => {
    const response = (await app.inject({
      method: init?.method ?? 'GET',
      url: String(input),
      headers: init?.headers,
      payload: init?.body,
    } as never)) as unknown as {
      statusCode: number
      rawPayload: Buffer
      headers: Record<string, string>
    }
    return new Response(response.statusCode === 204 ? null : new Uint8Array(response.rawPayload), {
      status: response.statusCode,
      headers: response.headers as Record<string, string>,
    })
  }
  options = { baseUrl: '', dramaId: 'w1', fetchFn }
})

afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

test('scene CRUD and metadata use typed documents and summaries', async () => {
  const created = await createStageScene(options, '  码头夜景  ')
  expect(created).toMatchObject({
    dramaId: 'w1',
    name: '码头夜景',
    scope: 'drama',
    revision: 1,
    state: null,
    stateVersion: 1,
    libraryEntryIds: [],
  })
  expect(await listStageScenes(options)).toEqual([
    expect.objectContaining({ id: created.id, name: '码头夜景', revision: 1 }),
  ])
  expect(await getStageScene(options, created.id)).toEqual(created)
  expect(await getStageSceneMetadata(options, created.id)).toEqual(
    expect.objectContaining({ id: created.id, dramaId: 'w1', revision: 1 }),
  )

  const updated = await updateStageScene(options, created.id, {
    name: '雨夜',
    state: { sheets: {} },
    expectedRevision: 1,
  })
  expect(updated).toMatchObject({ revision: 2, state: { sheets: {} }, name: '雨夜' })
  await deleteStageScene(options, created.id)
  await expect(getStageScene(options, created.id)).rejects.toMatchObject({
    code: 'not-found',
    message: 'scene not found',
  })
})

test('publish and import return complete scene snapshots', async () => {
  const original = await createStageScene(options, 'Original')
  const published = await publishStageScene(options, original.id)
  expect(published).toMatchObject({
    sourceSceneId: original.id,
    scope: 'global',
    dramaId: 'global',
    revision: 1,
  })
  const imported = await importStageScene(options, published.id)
  const reopened = await app.inject({ method: 'GET', url: `/api/dramas/w1/scenes3d/${imported.id}` })
  expect(reopened.json()).toMatchObject({ protocol: 4, collaboration: true, canEdit: true })
  expect(imported).toMatchObject({
    sourceSceneId: published.id,
    scope: 'drama',
    dramaId: 'w1',
    name: 'Original',
  })
})

test('library publish and import return typed entries', async () => {
  const put = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w1/stage-library/entries/model-1',
    payload: {
      entry: { id: 'model-1', kind: 'model', name: 'Model', rig: 'static' },
      blobRefs: [],
    },
  })
  expect(put.statusCode).toBe(204)
  const published = await publishStageLibraryEntry(options, 'model-1')
  expect(published).toMatchObject({ kind: 'model', name: 'Model' })
  expect(published.id).not.toBe('model-1')
  const imported = await importStageLibraryEntry(options, published.id)
  expect(imported).toMatchObject({ kind: 'model', name: 'Model' })
  expect(imported.id).not.toBe(published.id)
})

test('JSON error envelopes preserve structured causes and map conflicts', async () => {
  const scene = await createStageScene(options, 'Revision')
  const error = await updateStageScene(options, scene.id, {
    name: 'Stale',
    state: {},
    expectedRevision: 0,
  }).catch((value: unknown) => value)
  expect(error).toBeInstanceOf(CameraStudioLibraryError)
  expect(error).toMatchObject({
    code: 'conflict',
    message: 'scene was modified elsewhere',
    cause: {
      status: 409,
      code: 'REVISION_CONFLICT',
      message: 'scene was modified elsewhere',
    },
  })
})

test.each([
  [401, 'auth'],
  [403, 'auth'],
  [404, 'not-found'],
  [409, 'conflict'],
  [413, 'quota'],
  [422, 'unknown'],
] as const)('maps HTTP %i to %s', async (status, code) => {
  const failingOptions = {
    ...options,
    fetchFn: (async () => new Response(JSON.stringify({
      error: { code: 'SERVER_CODE', message: 'structured failure' },
    }), { status, headers: { 'content-type': 'application/json' } })) as typeof fetch,
  }
  await expect(listStageScenes(failingOptions)).rejects.toMatchObject({
    code,
    message: 'structured failure',
    cause: { status, code: 'SERVER_CODE', message: 'structured failure' },
  })
})

test('network failures map to network LibraryError', async () => {
  const cause = new TypeError('offline')
  const failingOptions = {
    ...options,
    fetchFn: (async () => { throw cause }) as typeof fetch,
  }
  await expect(listStageScenes(failingOptions)).rejects.toMatchObject({
    name: 'LibraryError',
    code: 'network',
    cause,
  })
})
