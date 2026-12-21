import { createCanvas } from '@napi-rs/canvas'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { StageBlobRef, StageLibraryEntry, StageSceneDocument } from '@dreamloom/script-core'
import { buildServer } from '../src/server.js'
import {
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
} from '../src/db/schema.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { ObjectStorage } from '../src/storage/types.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

let app: FastifyInstance
let storage: ObjectStorage
let assetsDir: string

beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-stage-publishing-'))
  storage = createLocalObjectStorage(assetsDir)
  app = await buildServer({ dbPath: ':memory:', assetStorage: storage })
  await registerTestDramas(app, ['w-scene', 'w-import', 'w-model', 'w-model-import', 'w-errors', 'w-other', 'w-copy'])
})

afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

function multipartPayload(data: Buffer) {
  const boundary = '----dreamloom-stage-publishing-test-boundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="file"; filename="stage.bin"\r\n' +
        'Content-Type: application/octet-stream\r\n\r\n',
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return { body, contentType: `multipart/form-data; boundary=${boundary}` }
}

async function upload(dramaId: string, data: Buffer) {
  const { body, contentType } = multipartPayload(data)
  const response = await app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/stage-library/blobs`,
    headers: { 'content-type': contentType },
    payload: body,
  })
  expect(response.statusCode).toBe(200)
  return response.json().blobId as string
}

function entry(id: string, kind: StageLibraryEntry['kind'], blobId: string): StageLibraryEntry {
  return {
    id,
    kind,
    name: `Original ${id}`,
    blobId,
    metadata: { owner: id, nested: { immutable: true } },
  }
}

async function putEntry(
  dramaId: string,
  value: StageLibraryEntry,
  blobRefs: StageBlobRef[],
) {
  const response = await app.inject({
    method: 'PUT',
    url: `/api/dramas/${dramaId}/stage-library/entries/${value.id}`,
    payload: { entry: value, blobRefs },
  })
  expect(response.statusCode).toBe(204)
}

async function createScene(dramaId: string, name: string): Promise<StageSceneDocument> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/scenes3d`,
    payload: { name },
  })
  expect(response.statusCode).toBe(201)
  return response.json().scene
}

async function saveScene(scene: StageSceneDocument, state: unknown) {
  const response = await app.inject({
    method: 'PUT',
    url: `/api/dramas/${scene.dramaId}/scenes3d/${scene.id}`,
    payload: { name: scene.name, state, expectedRevision: scene.revision },
  })
  expect(response.statusCode).toBe(200)
  return response.json().scene as StageSceneDocument
}

async function sceneRow(id: string) {
  return (await app.db.select().from(scene3dScenes).where(eq(scene3dScenes.id, id)))[0]
}

async function entryRow(id: string) {
  return (await app.db.select().from(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.id, id)))[0]
}

test('duplicates a saved scene using independent state and the same drama assets', async () => {
  const modelBlob = await upload('w-copy', Buffer.from('duplicate-model'))
  const texture = Buffer.from('duplicate-texture')
  const textureBlob = await upload('w-copy', texture)
  const model = entry('duplicate-model', 'model', modelBlob)
  await putEntry('w-copy', model, [{ blobId: modelBlob, role: 'model' }])
  const state = { placements: JSON.stringify([{ libraryEntryId: model.id }]), texture: textureBlob }
  const source = await saveScene(await createScene('w-copy', '码头'), state)
  const root = '/api/dramas/w-copy/scenes3d'
  const copyResponse = await app.inject({
    method: 'POST', url: `${root}/${source.id}/duplicate`, payload: { name: '  雨夜码头  ' },
  })
  expect(copyResponse.statusCode).toBe(201)
  const copy = copyResponse.json().scene as StageSceneDocument
  expect(copy).toMatchObject({
    dramaId: 'w-copy', scope: 'drama', name: '雨夜码头', sourceSceneId: source.id,
    revision: 1, libraryEntryIds: [model.id], state,
  })
  expect(copy.id).not.toBe(source.id)
  expect((await app.inject({ method: 'GET', url: root })).json().scenes.map(
    (scene: StageSceneDocument) => scene.id,
  )).toEqual([source.id, copy.id])
  const refs = await app.db.select().from(scene3dBlobRefs).where(eq(scene3dBlobRefs.ownerId, copy.id))
  expect(refs).toEqual([expect.objectContaining({ blobId: textureBlob, cacheState: 'committed' })])
  const dependencies = await app.db.select().from(scene3dSceneLibraryEntries).where(eq(scene3dSceneLibraryEntries.sceneId, copy.id))
  expect(dependencies).toEqual([expect.objectContaining({ entryId: model.id, cacheState: 'committed' })])

  await saveScene(source, { ...state, lighting: 'day' })
  expect((await app.inject({ method: 'GET', url: `${root}/${copy.id}` })).json().scene).toEqual(copy)
  expect((await app.inject({ method: 'DELETE', url: `${root}/${source.id}` })).statusCode).toBe(204)

  const blob = await app.inject({ method: 'GET', url: `/api/dramas/w-copy/stage-library/blobs/${textureBlob}` })
  expect(blob.statusCode).toBe(200)
  expect(blob.rawPayload).toEqual(texture)
  const modelDeletion = await app.inject({ method: 'DELETE', url: `/api/dramas/w-copy/stage-library/entries/${model.id}` })
  expect(modelDeletion.statusCode).toBe(409)
  expect(modelDeletion.json().error.code).toBe('ASSET_IN_USE')
})

test('duplicates empty scenes, validating the name and restricting copies to the source drama', async () => {
  const source = await createScene('w-copy', '空摄影棚')
  const duplicate = (dramaId: string, name: string) => app.inject({
    method: 'POST', url: `/api/dramas/${dramaId}/scenes3d/${source.id}/duplicate`, payload: { name },
  })
  expect((await duplicate('w-other', '外部副本')).statusCode).toBe(404)
  expect((await duplicate('w-copy', '  ')).statusCode).toBe(400)
  const copied = await duplicate('w-copy', '空摄影棚副本')
  expect(copied.statusCode).toBe(201)
  expect(copied.json().scene).toMatchObject({ revision: 1, state: null, libraryEntryIds: [] })
})

test('scene covers respect revisions, locks, project scope and published snapshots', async () => {
  const scene = await createScene('w-scene', 'Cover test')
  const path = `/api/dramas/w-scene/scenes3d/${scene.id}`
  const url = path + '/cover'
  const image = createCanvas(640, 360).toBuffer('image/jpeg', 80)
  const payload = { jpeg: image.toString('base64'), expectedRevision: 1, locked: false, previousLock: null }
  const put = (changes = {}) => app.inject({ method: 'PUT', url, payload: { ...payload, ...changes } })
  expect((await app.inject({ method: 'GET', url })).statusCode).toBe(204)
  expect((await put({ jpeg: 'AAAA' })).statusCode).toBe(400)
  expect((await put({ expectedRevision: 2 })).statusCode).toBe(409)
  expect((await put()).statusCode).toBe(200)
  const pinned = await put({ locked: true })
  expect(pinned.statusCode).toBe(200)
  const { coverVersion } = pinned.json()
  expect((await put()).statusCode).toBe(409)
  expect((await put({ previousLock: 'stale' })).statusCode).toBe(409)
  expect((await app.inject({ method: 'GET', url: url.replace('/w-scene/', '/w-import/') })).statusCode).toBe(404)
  const current = (await app.inject({ method: 'GET', url: path })).json().scene
  expect(current).toMatchObject({ revision: 1, coverVersion, coverLocked: true })
  expect(current).not.toHaveProperty('coverJpeg')
  const published = await app.inject({ method: 'POST', url: path + '/publish' })
  const globalPath = '/api/dramas/global/scenes3d/' + published.json().scene.id
  expect((await put({ previousLock: coverVersion })).statusCode).toBe(200)
  expect((await put()).statusCode).toBe(200)
  const snapshot = await app.inject({ method: 'GET', url: globalPath + '/cover' })
  expect(snapshot.headers.etag).toBe(`"${coverVersion}"`)
  expect(snapshot.rawPayload).toEqual(image)
  const imported = await app.inject({
    method: 'POST', url: '/api/dramas/w-import/scenes3d/import', payload: { sourceSceneId: published.json().scene.id },
  })
  expect(imported.json().scene).toMatchObject({ coverVersion, coverLocked: true })
})

test('scene publishing and import clone independent remapped snapshots with shared blobs', async () => {
  const modelBlob = await upload('w-scene', Buffer.from('publish-scene-model'))
  const animationBlob = await upload('w-scene', Buffer.from('publish-scene-animation'))
  const textureBlob = await upload('w-scene', Buffer.from('publish-scene-texture'))
  const model = entry('scene-model', 'model', modelBlob)
  const animation = entry('scene-animation', 'animation', animationBlob)
  await putEntry('w-scene', model, [{ blobId: modelBlob, role: 'model' }])
  await putEntry('w-scene', animation, [{ blobId: animationBlob, role: 'animation' }])
  const original = await createScene('w-scene', 'Snapshot scene')
  const state = {
    nested: { model: model.id, animation: animation.id },
    placements: JSON.stringify([{ libraryEntryId: model.id, motion: animation.id }]),
    texture: textureBlob,
  }
  const saved = await saveScene(original, state)
  expect(saved.libraryEntryIds.sort()).toEqual([animation.id, model.id].sort())

  const publishedResponse = await app.inject({
    method: 'POST',
    url: `/api/dramas/w-scene/scenes3d/${saved.id}/publish`,
  })
  expect(publishedResponse.statusCode).toBe(201)
  const published = publishedResponse.json().scene as StageSceneDocument
  expect(published).toMatchObject({
    dramaId: 'global',
    scope: 'global',
    sourceSceneId: saved.id,
    revision: 1,
    name: saved.name,
  })
  expect(published.id).not.toBe(saved.id)
  expect(published.libraryEntryIds).toHaveLength(2)
  expect(published.libraryEntryIds).not.toContain(model.id)
  expect(published.libraryEntryIds).not.toContain(animation.id)
  expect((await sceneRow(saved.id))?.revision).toBe(2)

  const publishedEntries = await app.db.select().from(scene3dLibraryEntries).where(and(
    eq(scene3dLibraryEntries.scope, 'global'),
    eq(scene3dLibraryEntries.dramaId, 'global'),
  ))
  const publishedModel = publishedEntries.find((row) => row.sourceEntryId === model.id)
  const publishedAnimation = publishedEntries.find((row) => row.sourceEntryId === animation.id)
  expect(publishedModel).toBeDefined()
  expect(publishedAnimation).toBeDefined()
  if (!publishedModel || !publishedAnimation) return
  expect(published.libraryEntryIds.sort()).toEqual([publishedModel.id, publishedAnimation.id].sort())
  expect(published.state).toEqual({
    nested: { model: publishedModel.id, animation: publishedAnimation.id },
    placements: JSON.stringify([{ libraryEntryId: publishedModel.id, motion: publishedAnimation.id }]),
    texture: textureBlob,
  })
  expect(publishedModel.entryJson).toEqual({ ...model, id: publishedModel.id })
  expect(publishedAnimation.entryJson).toEqual({ ...animation, id: publishedAnimation.id })
  expect(publishedModel.blobRefsJson).toEqual([{ blobId: modelBlob, role: 'model' }])
  expect(publishedAnimation.blobRefsJson).toEqual([{ blobId: animationBlob, role: 'animation' }])
  expect((await sceneRow(published.id))?.blobRefsJson).toEqual([{ blobId: textureBlob, role: 'texture' }])

  const globalDependencies = await app.db.select().from(scene3dSceneLibraryEntries).where(
    eq(scene3dSceneLibraryEntries.sceneId, published.id),
  )
  expect(globalDependencies.map((row) => row.entryId).sort())
    .toEqual([publishedModel.id, publishedAnimation.id].sort())
  expect(globalDependencies.every((row) => row.cacheState === 'committed')).toBe(true)
  const globalRefRows = await app.db.select().from(scene3dBlobRefs).where(and(
    eq(scene3dBlobRefs.ownerType, 'scene'),
    eq(scene3dBlobRefs.ownerId, published.id),
  ))
  expect(globalRefRows).toHaveLength(1)
  expect(globalRefRows[0]).toMatchObject({ blobId: textureBlob, cacheState: 'committed' })
  const globalOperations = await app.db.select().from(scene3dWriteOperations).where(
    eq(scene3dWriteOperations.ownerId, published.id),
  )
  expect(globalOperations).toHaveLength(1)
  expect(globalOperations[0]?.state).toBe('committed')

  const importedResponse = await app.inject({
    method: 'POST',
    url: '/api/dramas/w-import/scenes3d/import',
    payload: { sourceSceneId: published.id },
  })
  expect(importedResponse.statusCode).toBe(201)
  const imported = importedResponse.json().scene as StageSceneDocument
  expect(imported).toMatchObject({
    dramaId: 'w-import',
    scope: 'drama',
    sourceSceneId: published.id,
    revision: 1,
  })
  expect(imported.id).not.toBe(published.id)
  expect(imported.id).not.toBe(saved.id)
  const importedEntries = await app.db.select().from(scene3dLibraryEntries).where(
    eq(scene3dLibraryEntries.dramaId, 'w-import'),
  )
  const importedModel = importedEntries.find((row) => row.sourceEntryId === publishedModel.id)
  const importedAnimation = importedEntries.find((row) => row.sourceEntryId === publishedAnimation.id)
  expect(importedModel).toBeDefined()
  expect(importedAnimation).toBeDefined()
  if (!importedModel || !importedAnimation) return
  expect(imported.libraryEntryIds.sort()).toEqual([importedModel.id, importedAnimation.id].sort())
  expect(imported.state).toEqual({
    nested: { model: importedModel.id, animation: importedAnimation.id },
    placements: JSON.stringify([{ libraryEntryId: importedModel.id, motion: importedAnimation.id }]),
    texture: textureBlob,
  })
  expect(new Set([model.id, publishedModel.id, importedModel.id]).size).toBe(3)
  expect(new Set([animation.id, publishedAnimation.id, importedAnimation.id]).size).toBe(3)

  const renamedSource = { ...model, name: 'Changed source', metadata: { changed: true } }
  await putEntry('w-scene', renamedSource, [{ blobId: modelBlob, role: 'model' }])
  const changedSource = await app.inject({
    method: 'PUT',
    url: `/api/dramas/w-scene/scenes3d/${saved.id}`,
    payload: { name: 'Changed source scene', state: null, expectedRevision: 2 },
  })
  expect(changedSource.statusCode).toBe(200)
  await app.db.update(scene3dLibraryEntries).set({
    name: 'Changed global only',
    entryJson: { ...publishedModel.entryJson as Record<string, unknown>, name: 'Changed global only' },
  }).where(eq(scene3dLibraryEntries.id, publishedModel.id))

  expect((await sceneRow(saved.id))?.stateJson).toBeNull()
  expect((await sceneRow(published.id))?.stateJson).toEqual(published.state)
  expect((await sceneRow(imported.id))?.stateJson).toEqual(imported.state)
  expect((await entryRow(model.id))?.entryJson).toEqual(renamedSource)
  expect((await entryRow(importedModel.id))?.entryJson).toEqual({ ...model, id: importedModel.id })
  expect(await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, textureBlob))).toHaveLength(1)
  expect((await storage.get(`stage/${textureBlob}`))?.equals(Buffer.from('publish-scene-texture'))).toBe(true)
})

test('scene publishing rejects missing dependencies without creating a partial global snapshot', async () => {
  const corrupt = await createScene('w-scene', 'Corrupt dependencies')
  await app.db.update(scene3dScenes).set({
    stateJson: { placement: 'missing_entry' },
    libraryEntryIdsJson: ['missing_entry'],
  }).where(eq(scene3dScenes.id, corrupt.id))

  const response = await app.inject({
    method: 'POST',
    url: `/api/dramas/w-scene/scenes3d/${corrupt.id}/publish`,
  })
  expect(response.statusCode).toBe(422)
  expect(response.json().error).toMatchObject({
    code: 'STAGE_DEPENDENCY_MISSING',
    missing: ['missing_entry'],
  })
  expect(await app.db.select().from(scene3dScenes).where(
    eq(scene3dScenes.sourceSceneId, corrupt.id),
  )).toHaveLength(0)
  expect(await app.db.select().from(scene3dLibraryEntries).where(
    eq(scene3dLibraryEntries.sourceEntryId, 'missing_entry'),
  )).toHaveLength(0)
})

test('single model publishing and import preserve refs and share immutable content', async () => {
  const bytes = Buffer.from('single-model-publish-import')
  const blobId = await upload('w-model', bytes)
  const original = entry('single-model', 'model', blobId)
  const refs: StageBlobRef[] = [{ blobId, role: 'model' }]
  await putEntry('w-model', original, refs)

  const publishedResponse = await app.inject({
    method: 'POST',
    url: `/api/dramas/w-model/stage-library/entries/${original.id}/publish`,
  })
  expect(publishedResponse.statusCode).toBe(201)
  const published = publishedResponse.json().entry as StageLibraryEntry
  expect(published.id).not.toBe(original.id)
  expect(published).toEqual({ ...original, id: published.id })
  const publishedRow = await entryRow(published.id)
  expect(publishedRow).toMatchObject({
    dramaId: 'global',
    scope: 'global',
    sourceEntryId: original.id,
    blobRefsJson: refs,
  })

  const importedResponse = await app.inject({
    method: 'POST',
    url: '/api/dramas/w-model-import/stage-library/import',
    payload: { sourceEntryId: published.id },
  })
  expect(importedResponse.statusCode).toBe(201)
  const imported = importedResponse.json().entry as StageLibraryEntry
  expect(imported).toEqual({ ...original, id: imported.id })
  expect(new Set([original.id, published.id, imported.id]).size).toBe(3)
  const importedRow = await entryRow(imported.id)
  expect(importedRow).toMatchObject({
    dramaId: 'w-model-import',
    scope: 'drama',
    sourceEntryId: published.id,
    blobRefsJson: refs,
  })
  const importedRefs = await app.db.select().from(scene3dBlobRefs).where(and(
    eq(scene3dBlobRefs.ownerType, 'library_entry'),
    eq(scene3dBlobRefs.ownerId, imported.id),
  ))
  expect(importedRefs).toHaveLength(1)
  expect(importedRefs[0]).toMatchObject({ dramaId: 'w-model-import', blobId, cacheState: 'committed' })
  expect(await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, blobId))).toHaveLength(1)
  expect((await storage.get(`stage/${blobId}`))?.equals(bytes)).toBe(true)
  const read = await app.inject({
    method: 'GET',
    url: `/api/dramas/w-model-import/stage-library/blobs/${blobId}`,
  })
  expect(read.statusCode).toBe(200)
  expect(read.rawPayload.equals(bytes)).toBe(true)
})

test('publishing and imports enforce source existence, tenancy and scope', async () => {
  const blobId = await upload('w-errors', Buffer.from('scope-source-model'))
  const originalEntry = entry('scope-source-entry', 'model', blobId)
  await putEntry('w-errors', originalEntry, [{ blobId, role: 'model' }])
  const originalScene = await createScene('w-errors', 'Scope source')

  const crossDrama = await app.inject({
    method: 'POST',
    url: `/api/dramas/w-other/scenes3d/${originalScene.id}/publish`,
  })
  expect(crossDrama.statusCode).toBe(404)

  const publishedSceneResponse = await app.inject({
    method: 'POST',
    url: `/api/dramas/w-errors/scenes3d/${originalScene.id}/publish`,
  })
  expect(publishedSceneResponse.statusCode).toBe(201)
  const publishedScene = publishedSceneResponse.json().scene as StageSceneDocument
  const republishedScene = await app.inject({
    method: 'POST',
    url: `/api/dramas/w-errors/scenes3d/${publishedScene.id}/publish`,
  })
  expect(republishedScene.statusCode).toBe(409)
  const dramaSceneImport = await app.inject({
    method: 'POST',
    url: '/api/dramas/w-other/scenes3d/import',
    payload: { sourceSceneId: originalScene.id },
  })
  expect(dramaSceneImport.statusCode).toBe(409)
  const unknownScene = await app.inject({
    method: 'POST',
    url: '/api/dramas/w-other/scenes3d/import',
    payload: { sourceSceneId: 'missing-scene' },
  })
  expect(unknownScene.statusCode).toBe(404)

  const publishedEntryResponse = await app.inject({
    method: 'POST',
    url: `/api/dramas/w-errors/stage-library/entries/${originalEntry.id}/publish`,
  })
  expect(publishedEntryResponse.statusCode).toBe(201)
  const publishedEntry = publishedEntryResponse.json().entry as StageLibraryEntry
  const republishedEntry = await app.inject({
    method: 'POST',
    url: `/api/dramas/w-errors/stage-library/entries/${publishedEntry.id}/publish`,
  })
  expect(republishedEntry.statusCode).toBe(409)
  const dramaEntryImport = await app.inject({
    method: 'POST',
    url: '/api/dramas/w-other/stage-library/import',
    payload: { sourceEntryId: originalEntry.id },
  })
  expect(dramaEntryImport.statusCode).toBe(409)
  const unknownEntry = await app.inject({
    method: 'POST',
    url: '/api/dramas/w-other/stage-library/import',
    payload: { sourceEntryId: 'missing-entry' },
  })
  expect(unknownEntry.statusCode).toBe(404)
})

test('single-entry publishing rejects missing blob refs before creating rows', async () => {
  const blobId = await upload('w-model', Buffer.from('missing-model-blob-source'))
  const original = entry('missing-model-blob-entry', 'model', blobId)
  await putEntry('w-model', original, [{ blobId, role: 'model' }])
  await app.db.update(scene3dLibraryEntries).set({
    blobRefsJson: [{ blobId: 'missing-model-blob', role: 'model' }],
  }).where(eq(scene3dLibraryEntries.id, original.id))

  const response = await app.inject({
    method: 'POST',
    url: `/api/dramas/w-model/stage-library/entries/${original.id}/publish`,
  })
  expect(response.statusCode).toBe(422)
  expect(response.json().error).toMatchObject({
    code: 'STAGE_DEPENDENCY_MISSING',
    missing: ['missing-model-blob'],
  })
  expect(await app.db.select().from(scene3dLibraryEntries).where(
    eq(scene3dLibraryEntries.sourceEntryId, original.id),
  )).toHaveLength(0)
})

test('scene publishing rejects missing scene and dependency-entry blobs before creating rows', async () => {
  const modelBlob = await upload('w-scene', Buffer.from('missing-dependency-blob-model'))
  const textureBlob = await upload('w-scene', Buffer.from('missing-dependency-blob-texture'))
  const model = entry('missing-dependency-blob-entry', 'model', modelBlob)
  await putEntry('w-scene', model, [{ blobId: modelBlob, role: 'model' }])
  const scene = await createScene('w-scene', 'Missing blob dependencies')
  await saveScene(scene, { placement: model.id, texture: textureBlob })
  await app.db.update(scene3dLibraryEntries).set({
    blobRefsJson: [{ blobId: 'missing-scene-model-blob', role: 'model' }],
  }).where(eq(scene3dLibraryEntries.id, model.id))
  await app.db.update(scene3dScenes).set({
    blobRefsJson: [{ blobId: 'missing-scene-texture-blob', role: 'texture' }],
  }).where(eq(scene3dScenes.id, scene.id))

  const response = await app.inject({
    method: 'POST',
    url: `/api/dramas/w-scene/scenes3d/${scene.id}/publish`,
  })
  expect(response.statusCode).toBe(422)
  expect(response.json().error).toMatchObject({
    code: 'STAGE_DEPENDENCY_MISSING',
    missing: ['missing-scene-texture-blob', 'missing-scene-model-blob'],
  })
  expect(await app.db.select().from(scene3dScenes).where(
    eq(scene3dScenes.sourceSceneId, scene.id),
  )).toHaveLength(0)
  expect(await app.db.select().from(scene3dLibraryEntries).where(
    eq(scene3dLibraryEntries.sourceEntryId, model.id),
  )).toHaveLength(0)
})
