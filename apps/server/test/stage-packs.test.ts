import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, expect, test, vi } from 'vitest'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'
import { parseStagePackCatalog, unpackStagePackCategory } from '../src/stage/pack-manifest.js'
import { StagePackRegistry } from '../src/stage/packs.js'
import { storeStageBlob } from '../src/stage/blobs.js'
import { scene3dBlobRefs, scene3dCloneGroups, scene3dLibraryEntries, scene3dWriteOperations } from '../src/db/schema.js'
import { eq } from 'drizzle-orm'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

test('the last verified catalog remains available after an offline restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'stage-packs-cache-'))
  directories.push(directory)
  const storage = createLocalObjectStorage(directory)
  const catalog = { schemaVersion: 1, packs: [] }
  const online = new StagePackRegistry({ repository: 'test/stage', fetcher: async () => Response.json(catalog) }, storage)
  expect(await online.catalog()).toEqual(catalog)
  let offlineRequests = 0
  const offline = new StagePackRegistry({ repository: 'test/stage', fetcher: async () => {
    offlineRequests++
    throw new Error('offline')
  } }, storage)
  expect(await offline.catalogForInstalledEntries()).toEqual(catalog)
  expect(offlineRequests).toBe(0)
  expect(await offline.catalog()).toEqual(catalog)
})

test('rejects changed contents for a previously observed pack version', async () => {
  const category = { id: 'hands', name: 'Hands', asset: 'hands.json.gz', sha256: 'a'.repeat(64), size: 12, count: 1 }
  let catalog = { schemaVersion: 1, packs: [{
    id: 'general', version: '1.0.0', name: 'General', kind: 'pose', categories: [category],
  }] }
  const registry = new StagePackRegistry({ repository: 'test/stage', fetcher: async () => Response.json(catalog) })
  await registry.catalog()
  catalog = { ...catalog, packs: [{ ...catalog.packs[0]!, categories: [{ ...category, sha256: 'b'.repeat(64) }] }] }
  await expect(registry.catalog(true)).rejects.toThrow(/immutable/i)
  expect((await registry.catalog()).packs[0]?.categories[0]?.sha256).toBe('a'.repeat(64))
})

test('resolves preview images from the repository without installing a pack', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({
    schemaVersion: 1,
    packs: [{ id: 'general', version: '1.0.0', images: ['preview.webp'] }],
  }))
  const registry = new StagePackRegistry({ repository: 'test/stage', fetcher })
  expect(await registry.previews()).toEqual([{
    id: 'general',
    version: '1.0.0',
    previewUrls: ['https://raw.githubusercontent.com/test/stage/main/previews/general-v1.0.0/preview.webp'],
  }])
  expect(fetcher).toHaveBeenCalledWith(
    'https://raw.githubusercontent.com/test/stage/main/previews.json',
    expect.anything(),
  )
})

test('installs selected category atomically and retains it offline', async () => {
  const payload = gzipSync(JSON.stringify({
    schemaVersion: 1,
    entries: [{ id: 'wave', name: 'Wave', kind: 'pose', rig: 'rig', bones: { hand: { rotation: [0, 0, 0, 1] } }, coordinateSystem: { version: 1, space: 'legacy-y-bot' } }],
    files: {},
  }))
  const catalog = {
    schemaVersion: 1,
    packs: [{ id: 'general', version: '1.0.0', name: 'General', kind: 'pose', categories: [
      { id: 'hands', name: 'Hands', asset: 'hands.json.gz', sha256: createHash('sha256').update(payload).digest('hex'), size: payload.length, count: 1 },
    ] }],
  }
  let online = true
  const requests: string[] = []
  const fetcher: typeof fetch = async (input) => {
    const url = String(input)
    requests.push(url)
    if (!online) throw new Error('offline')
    return url.includes('catalog.json')
      ? Response.json(catalog)
      : new Response(new Uint8Array(payload))
  }
  const directory = mkdtempSync(join(tmpdir(), 'stage-packs-'))
  directories.push(directory)
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(directory),
    stagePackRegistry: { repository: 'test/stage', fetcher },
  })
  try {
    const root = '/api/stage-packs'
    const listed = await app.inject({ method: 'GET', url: root })
    expect(listed.statusCode).toBe(200)
    expect(listed.json().packs[0].categories[0].installed).toBe(false)
    const installed = await app.inject({ method: 'POST', url: `${root}/general/1.0.0/hands` })
    expect(installed.statusCode).toBe(204)
    await registerTestDramas(app, ['pack-drama', 'other-drama'])
    const repeated = await app.inject({
      method: 'POST', url: '/api/dramas/other-drama/stage-packs/general/1.0.0/hands',
    })
    expect(repeated.statusCode).toBe(204)
    expect(requests.filter((url) => url.includes('releases/download'))).toHaveLength(1)
    online = false
    const entries = await app.inject({ method: 'GET', url: '/api/dramas/pack-drama/stage-library/entries?kind=pose' })
    expect(entries.json().entries).toHaveLength(1)
    expect(entries.json().entries[0]).toMatchObject({
      name: 'Wave', rig: 'rig', kind: 'pose',
      coordinateSystem: { version: 1, space: 'legacy-y-bot' },
      pack: {
        id: 'general', version: '1.0.0', name: 'General',
        category: { id: 'hands', name: 'Hands' },
      },
    })
    const entry = entries.json().entries[0]
    const { pack: _pack, ...legacyEntry } = entry
    await app.db.update(scene3dLibraryEntries).set({ entryJson: legacyEntry }).where(eq(scene3dLibraryEntries.id, entry.id))
    const legacyEntries = await app.inject({ method: 'GET', url: '/api/dramas/pack-drama/stage-library/entries?kind=pose' })
    expect(legacyEntries.json().entries[0].pack).toEqual(entry.pack)
    const deleted = await app.inject({ method: 'DELETE', url: `/api/dramas/pack-drama/stage-library/entries/${entry.id}` })
    expect(deleted.statusCode).toBe(409)
    const changed = await app.inject({
      method: 'PUT', url: `/api/dramas/pack-drama/stage-library/entries/${entry.id}`,
      payload: { entry: { ...entry, name: 'Changed' }, blobRefs: [] },
    })
    expect(changed.statusCode).toBe(409)
    const other = await app.inject({ method: 'GET', url: '/api/dramas/other-drama/stage-library/entries?kind=pose' })
    expect(other.json().entries).toHaveLength(1)
    expect(other.json().entries[0].name).toBe('Wave')
    const globalList = await app.inject({ method: 'GET', url: '/api/stage-packs' })
    expect(globalList.json().packs[0].categories[0].installed).toBe(true)
    const cached = await app.inject({ method: 'GET', url: '/api/dramas/pack-drama/stage-packs' })
    expect(cached.json().packs[0].categories[0].installed).toBe(true)
  } finally {
    await app.close()
  }
})

test('rejects a category with a corrupt digest without installing entries', async () => {
  const payload = gzipSync('{}')
  const catalog = { schemaVersion: 1, packs: [{
    id: 'general', version: '1.0.0', name: 'General', kind: 'pose',
    categories: [{ id: 'hands', name: 'Hands', asset: 'hands.json.gz', sha256: 'a'.repeat(64), size: payload.length, count: 1 }],
  }] }
  const directory = mkdtempSync(join(tmpdir(), 'stage-packs-'))
  directories.push(directory)
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(directory),
    stagePackRegistry: { repository: 'test/stage', fetcher: async (input) =>
      String(input).includes('catalog.json') ? Response.json(catalog) : new Response(new Uint8Array(payload)) },
  })
  try {
    await registerTestDramas(app, ['pack-drama'])
    const response = await app.inject({ method: 'POST', url: '/api/dramas/pack-drama/stage-packs/general/1.0.0/hands' })
    expect(response.statusCode).toBe(502)
    const entries = await app.inject({ method: 'GET', url: '/api/dramas/pack-drama/stage-library/entries?kind=pose' })
    expect(entries.json().entries).toEqual([])
  } finally {
    await app.close()
  }
})

test('adopts stage packs installed by older versions into the global library', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'stage-packs-legacy-'))
  directories.push(directory)
  const storage = createLocalObjectStorage(join(directory, 'objects'))
  const category = { id: 'hands', name: 'Hands', asset: 'hands.json.gz', sha256: 'a'.repeat(64), size: 12, count: 1 }
  const pack = { id: 'general', version: '1.0.0', name: 'General', kind: 'pose' as const, categories: [category] }
  const catalog = { schemaVersion: 1, packs: [pack] }
  const registryOptions = { repository: 'test/stage', fetcher: async () => Response.json(catalog) }
  const registry = new StagePackRegistry(registryOptions, storage)
  await registry.catalog()
  const options = { dbPath: join(directory, 'app.db'), assetStorage: storage, stagePackRegistry: registryOptions }
  const app = await buildServer(options)
  try {
    await registerTestDramas(app, ['legacy-drama', 'second-install', 'another-drama'])
    const now = Date.now()
    for (const dramaId of ['legacy-drama', 'second-install']) {
      const id = `wave-${dramaId}`
      const groupId = registry.groupId(dramaId, pack, category)
      const operationId = `write-${dramaId}`
      const { blobId } = await storeStageBlob({ db: app.db, storage }, {
        dramaId, buffer: Buffer.from('legacy thumbnail'), mimeType: 'image/png',
      })
      await app.db.insert(scene3dCloneGroups).values({
        id: groupId, dramaId, state: 'committed', createdAt: now, committedAt: now,
      })
      await app.db.insert(scene3dWriteOperations).values({
        id: operationId, dramaId, ownerType: 'library_entry', ownerId: id,
        state: 'committed', cloneGroupId: groupId, createdAt: now,
      })
      await app.db.insert(scene3dLibraryEntries).values({
        id, dramaId, kind: 'pose', name: 'Legacy wave', scope: 'drama',
        entryJson: { id, kind: 'pose', name: 'Legacy wave', rig: 'rig', bones: {}, thumbnailId: blobId },
        blobRefsJson: [{ blobId, role: 'thumbnail' }], referenceOperationId: operationId,
        cloneGroupId: groupId, createdAt: now, updatedAt: now,
      })
      await app.db.insert(scene3dBlobRefs).values({
        blobId, role: 'thumbnail', dramaId, ownerType: 'library_entry', ownerId: id,
        operationId, cacheState: 'committed', createdAt: now,
      })
    }
  } finally {
    await app.close()
  }

  const offlineFetch = vi.fn<typeof fetch>(async () => { throw new Error('offline') })
  const upgraded = await buildServer({
    ...options, stagePackRegistry: { ...registryOptions, fetcher: offlineFetch },
  })
  try {
    const root = '/api/dramas/another-drama/stage-library'
    const after = await upgraded.inject({ method: 'GET', url: `${root}/entries?kind=pose` })
    expect(after.json().entries).toHaveLength(1)
    expect(after.json().entries[0].pack.category.id).toBe('hands')
    const installed = await upgraded.inject({ method: 'GET', url: '/api/stage-packs' })
    expect(installed.json().packs[0].categories[0].installed).toBe(true)
    expect((await upgraded.inject({
      method: 'POST', url: '/api/stage-packs/general/1.0.0/hands',
    })).statusCode).toBe(204)
    expect(offlineFetch.mock.calls.every(([url]) => String(url).endsWith('/catalog.json'))).toBe(true)

    const removed = await upgraded.inject({ method: 'DELETE', url: '/api/dramas/legacy-drama' })
    expect(removed.statusCode).toBe(204)
    for (const dramaId of ['legacy-drama', 'second-install']) {
      const entry = await upgraded.inject({ method: 'GET', url: `${root}/entries/wave-${dramaId}` })
      expect(entry.statusCode).toBe(200)
      const thumbnail = await upgraded.inject({ method: 'GET', url: `${root}/blobs/${entry.json().entry.thumbnailId}` })
      expect(thumbnail.body).toBe('legacy thumbnail')
    }
  } finally {
    await upgraded.close()
  }
})

test('a failed storage write leaves no visible category and can be retried', async () => {
  const payload = gzipSync(JSON.stringify({
    schemaVersion: 1,
    entries: [{ id: 'wave', name: 'Wave', kind: 'pose', rig: 'rig', bones: {}, thumbnail: 'wave.png' }],
    files: { 'wave.png': Buffer.from('preview').toString('base64') },
  }))
  const catalog = { schemaVersion: 1, packs: [{
    id: 'general', version: '1.0.0', name: 'General', kind: 'pose',
    categories: [{ id: 'hands', name: 'Hands', asset: 'hands.json.gz',
      sha256: createHash('sha256').update(payload).digest('hex'), size: payload.length, count: 1 }],
  }] }
  const directory = mkdtempSync(join(tmpdir(), 'stage-packs-retry-'))
  directories.push(directory)
  const baseStorage = createLocalObjectStorage(directory)
  let fail = true
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: {
      ...baseStorage,
      async put(...args) {
        if (fail) throw new Error('Storage unavailable')
        return baseStorage.put(...args)
      },
    },
    stagePackRegistry: { repository: 'test/stage', fetcher: async (input) =>
      String(input).includes('catalog.json') ? Response.json(catalog) : new Response(new Uint8Array(payload)) },
  })
  try {
    await registerTestDramas(app, ['pack-drama'])
    const url = '/api/dramas/pack-drama/stage-packs/general/1.0.0/hands'
    expect((await app.inject({ method: 'POST', url })).statusCode).toBe(502)
    const entries = await app.inject({ method: 'GET', url: '/api/dramas/pack-drama/stage-library/entries?kind=pose' })
    expect(entries.json().entries).toEqual([])
    fail = false
    expect((await app.inject({ method: 'POST', url })).statusCode).toBe(204)
  } finally {
    await app.close()
  }
})

test('installs generated model, Mixamo motion and general pose categories', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'stage-packs-generated-'))
  directories.push(directory)
  const output = join(directory, 'published')
  execFileSync(process.execPath, [resolve('../../scripts/prepare-stage-asset-packs.mjs'), '--out', output])
  const catalog = parseStagePackCatalog(JSON.parse(readFileSync(join(output, 'catalog.json'), 'utf8')))
  for (const pack of catalog.packs) {
    for (const category of pack.categories) {
      const bytes = readFileSync(join(output, 'releases', `${pack.id}-v${pack.version}`, category.asset))
      expect(unpackStagePackCategory(bytes, category, pack.kind).entries).toHaveLength(category.count)
    }
  }
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/catalog.json')) return Response.json(catalog)
    const parts = url.pathname.split('/')
    const tag = parts.at(-2)!
    const asset = parts.at(-1)!
    return new Response(new Uint8Array(readFileSync(join(output, 'releases', tag, asset))))
  }
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(join(directory, 'objects')),
    stagePackRegistry: { repository: 'test/stage', fetcher },
  })
  try {
    await registerTestDramas(app, ['pack-drama'])
    const installedIds: string[] = []
    for (const pack of catalog.packs) {
      const category = pack.categories[0]!
      const response = await app.inject({
        method: 'POST', url: `/api/dramas/pack-drama/stage-packs/${pack.id}/${pack.version}/${category.id}`,
      })
      expect(response.statusCode, response.body).toBe(204)
      const entries = await app.inject({
        method: 'GET', url: `/api/dramas/pack-drama/stage-library/entries?kind=${pack.kind}`,
      })
      expect(entries.json().entries).toHaveLength(category.count)
      const entry = entries.json().entries[0]
      installedIds.push(entry.id)
      if (pack.kind === 'model') {
        expect(entry).toMatchObject({ kind: 'model', pack: { id: pack.id }, vertexCount: expect.any(Number), boneCount: expect.any(Number) })
        const global = await app.inject({ method: 'GET', url: '/api/dramas/global/stage-library/entries?kind=model' })
        expect(global.json().entries).toContainEqual(entry)
      }
      if (entry.kind === 'animation' || entry.kind === 'model') {
        const blob = await app.inject({ method: 'GET', url: `/api/dramas/pack-drama/stage-library/blobs/${entry.blobId}` })
        expect(blob.statusCode).toBe(200)
        expect(blob.rawPayload.subarray(0, 4).toString()).toBe('glTF')
      }
    }
    const created = await app.inject({ method: 'POST', url: '/api/dramas/pack-drama/scenes3d', payload: { name: 'Scene' } })
    const scene = created.json().scene
    const saved = await app.inject({
      method: 'PUT',
      url: `/api/dramas/pack-drama/scenes3d/${scene.id}`,
      payload: { name: scene.name, state: { motion: installedIds[0], pose: installedIds[1], model: installedIds[2] }, expectedRevision: scene.revision },
    })
    expect(saved.statusCode).toBe(200)
    expect(saved.json().scene.libraryEntryIds.sort()).toEqual(installedIds.sort())
    const published = await app.inject({ method: 'POST', url: `/api/dramas/pack-drama/scenes3d/${scene.id}/publish` })
    expect(published.statusCode, published.body).toBe(201)
    expect(published.json().scene.libraryEntryIds).toHaveLength(3)
    const posePack = catalog.packs.find((pack) => pack.kind === 'pose')!
    const handCategory = posePack.categories.find((category) => category.name.startsWith('Hands '))!
    const hands = await app.inject({
      method: 'POST', url: `/api/dramas/pack-drama/stage-packs/${posePack.id}/${posePack.version}/${handCategory.id}`,
    })
    expect(hands.statusCode, hands.body).toBe(204)
    const poses = await app.inject({ method: 'GET', url: '/api/dramas/pack-drama/stage-library/entries?kind=pose' })
    const hand = poses.json().entries.find((entry: { thumbnailId?: string }) => entry.thumbnailId)
    expect(hand).toBeDefined()
    const thumbnail = await app.inject({ method: 'GET', url: `/api/dramas/pack-drama/stage-library/blobs/${hand.thumbnailId}` })
    expect(thumbnail.statusCode).toBe(200)
  } finally {
    await app.close()
  }
}, 120_000)

test('installs DreamHorse Pose and DreamHorse Hand with the original pose channels', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dreamhorse-pose-install-'))
  directories.push(directory)
  const script = resolve('../../scripts/prepare-stage-asset-packs.mjs')
  const original = join(directory, 'original')
  const converted = join(directory, 'converted')
  execFileSync(process.execPath, [script, '--out', original])
  execFileSync(process.execPath, [script, '--out', converted, '--poses', 'all'])
  function readCatalog(root: string) {
    return parseStagePackCatalog(JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8')))
  }
  function readCategory(root: string, tag: string, asset: string) {
    return readFileSync(join(root, 'releases', tag, asset))
  }
  const legacy = readCatalog(original).packs.find((pack) => pack.kind === 'pose')!
  const originals = new Map(legacy.categories.flatMap((category) =>
    unpackStagePackCategory(
      readCategory(original, `${legacy.id}-v${legacy.version}`, category.asset), category, 'pose',
    ).entries.flatMap((entry) => entry.kind === 'pose' ? [[entry.id, entry]] as const : []),
  ))
  const relaxedId = `entry-${createHash('sha256').update('stand-relaxed').digest('hex').slice(0, 24)}`
  const relaxed = originals.get(relaxedId)!
  expect(relaxed).toBeDefined()
  for (const side of ['Left', 'Right']) {
    const id = `entry-${createHash('sha256').update(`foundation-relaxed-${side.toLowerCase()}`).digest('hex').slice(0, 24)}`
    const bones = Object.fromEntries(Object.entries(relaxed.bones).filter(([name]) =>
      new RegExp(`^mixamorig${side}Hand(?:Thumb|Index|Middle|Ring|Pinky)[123]$`).test(name)))
    expect(Object.keys(bones)).toHaveLength(15)
    originals.set(id, { ...relaxed, id, bones })
  }
  const catalog = readCatalog(converted)
  expect(catalog.packs.map((pack) => pack.name)).toEqual(['DreamHorse Pose', 'DreamHorse Hand'])
  const expected = new Map<string, unknown>()
  const fetcher: typeof fetch = async (input) => {
    const path = new URL(String(input)).pathname
    if (path.endsWith('/catalog.json')) return Response.json(catalog)
    const [, tag, asset] = /\/([^/]+)\/([^/]+)$/.exec(path)!
    return new Response(new Uint8Array(readCategory(converted, tag!, asset!)))
  }
  const registry = new StagePackRegistry({ repository: 'test/poses', fetcher })
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(join(directory, 'objects')),
    stagePackRegistry: { repository: 'test/poses', fetcher },
  })
  try {
    const drama = 'pose-drama'
    await registerTestDramas(app, [drama, 'other-pose-drama'])
    const legacyUrl = `/api/dramas/${drama}/stage-library/entries/seed-pose-stand-relaxed`
    expect((await app.inject({ method: 'GET', url: legacyUrl })).statusCode).toBe(404)
    for (const pack of catalog.packs) {
      for (const category of pack.categories) {
        const response = await app.inject({
          method: 'POST',
          url: `/api/dramas/${drama}/stage-packs/${pack.id}/${pack.version}/${category.id}`,
        })
        expect(response.statusCode, response.body).toBe(204)
        const groupId = registry.groupId('global', pack, category)
        for (const source of (await registry.category(pack, category)).entries) {
          const old = originals.get(source.id)!
          const id = `stageasset_${createHash('sha256').update(`${groupId}:${old.id}`).digest('hex')}`
          const { rig, bones, coordinateSystem } = old
          expected.set(id, { name: source.name, nameI18n: source.nameI18n, rig, bones, coordinateSystem })
        }
      }
    }
    const legacyResult = await app.inject({ method: 'GET', url: legacyUrl })
    const old = originals.get(relaxedId)!
    expect(legacyResult.statusCode).toBe(200)
    expect(legacyResult.json().entry).toMatchObject({ id: 'seed-pose-stand-relaxed', bones: old.bones })
    expect((await app.inject({ method: 'GET', url: '/api/dramas/other-pose-drama/stage-library/entries/seed-pose-stand-relaxed' })).statusCode).toBe(200)
    const result = await app.inject({ method: 'GET', url: `/api/dramas/${drama}/stage-library/entries?kind=pose` })
    const entries = result.json().entries
    expect(entries).toHaveLength(182)
    expect(entries.some((entry: { id: string }) => entry.id === legacyResult.json().entry.canonicalId)).toBe(true)
    expect(expected.size).toBe(originals.size)
    for (const { id, name, nameI18n, rig, bones, coordinateSystem } of entries)
      expect({ name, nameI18n, rig, bones, coordinateSystem }).toEqual(expected.get(id))
  } finally {
    await app.close()
  }
}, 120_000)
