import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { closeDb, createDb } from '../src/db/index.js'
import { assets, characters, entityImageVersions, props, sets } from '../src/db/schema.js'
import { syncDefaultLook } from '../src/entities/looks.js'
import { recordEntityImageVersions } from '../src/imagegen/history.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

let tmp: string
let app: FastifyInstance
const base = '/api/dramas/drama'
const history = '/image-gen/entity-image-history'

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'dreamloom-image-history-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(tmp) })
  await registerTestDramas(app, ['drama', 'other'])
})

afterEach(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

test('restores a saved slot, preserves its order and rejects other entities, slots and dramas', async () => {
  const row = { dramaId: 'drama', name: 'Atrium', createdAt: 1, updatedAt: 1 }
  await app.db.insert(sets).values([{ ...row, id: 'set', imageAssetId: 'new' }, { ...row, id: 'second' }])
  const image = { dramaId: 'drama', type: 'set_image' as const, mimeType: 'image/png' }
  await app.db.insert(assets).values([
    { ...image, id: 'old', createdAt: 1 }, { ...image, id: 'new', createdAt: 2 },
    { ...image, id: 'foreign', dramaId: 'other', createdAt: 3 },
    { ...image, id: 'audio', mimeType: 'audio/mpeg', createdAt: 4 },
  ])
  await app.storage.put('old', Buffer.from('retained bytes'), 'image/png')
  const command = { entityId: 'set', slot: 'set_scout', assetId: 'old' } as const
  const candidates = ['old', 'new', 'foreign', 'missing', 'audio', null].map((assetId) => ({ slot: command.slot, assetId }))
  await recordEntityImageVersions(app.db, 'drama', 'editor', 'set', candidates)
  await recordEntityImageVersions(app.db, 'drama', 'another-editor', 'set', candidates)
  expect((await app.db.select().from(entityImageVersions)).map((v) => v.userId)).toEqual(['editor', 'editor'])

  const get = () => app.inject(base + history + '?kind=set')
  const put = (payload: object, drama = 'drama') => app.inject({ method: 'PUT', url: '/api/dramas/' + drama + history, payload })
  const versions = [{ ...command, assetId: 'new' }, command]
  expect((await get()).json()).toEqual({ versions })
  expect((await app.inject(base + history + '?kind=set&entityId=set')).json()).toEqual({ versions })
  expect((await app.inject(base + history + '?kind=set&entityId=second')).json()).toEqual({ versions: [] })
  expect((await app.inject(base + history + '?kind=set&entityId=')).statusCode).toBe(400)
  expect((await app.inject(base + history + '?kind=character')).json()).toEqual({ versions: [] })
  expect((await app.inject('/api/dramas/other' + history + '?kind=set')).json()).toEqual({ versions: [] })
  expect((await app.inject(base + history + '?kind=bad')).statusCode).toBe(400)
  expect((await put({ ...command, slot: 'set_top_view' })).statusCode).toBe(404)
  expect((await put({ ...command, entityId: 'second' })).statusCode).toBe(404)
  expect((await put(command, 'other')).statusCode).toBe(404)
  expect((await put({ ...command, assetId: 'foreign' })).statusCode).toBe(404)
  expect((await app.inject({ method: 'DELETE', url: base + '/assets/old' })).statusCode).toBe(409)
  const restored = await put(command)
  expect(restored.statusCode, restored.body).toBe(200)
  expect(restored.json()).toEqual(command)
  expect((await app.db.select().from(sets).where(eq(sets.id, 'set')))[0]?.imageAssetId).toBe('old')
  expect((await get()).json()).toEqual({ versions })
  expect((await app.inject({ method: 'DELETE', url: base + '/sets/set' })).statusCode).toBe(204)
  expect((await get()).json()).toEqual({ versions: [] })
  expect(await app.storage.get('old')).toBeNull()
  expect(await app.db.select().from(assets).where(eq(assets.id, 'new'))).toHaveLength(0)
})

test('the first application sets slot order even when its upload predates another version', async () => {
  await app.db.insert(props).values({ dramaId: 'drama', id: 'prop', name: 'Clock', createdAt: 1, updatedAt: 1 })
  for (const [index, id] of ['older-upload', 'newer-upload'].entries()) {
    await app.db.insert(assets).values({ dramaId: 'drama', id, createdAt: index + 1, type: 'prop_image', mimeType: 'image/png' })
    await app.storage.put(id, Buffer.from(id), 'image/png')
  }
  const command = { entityId: 'prop', slot: 'prop' }
  const replace = (assetId: string, path = '/image-gen/entity-image') => app.inject({
    method: 'PUT', url: base + path, payload: { ...command, assetId },
  })
  const versions = async () => (await app.inject(base + history + '?kind=prop')).json().versions
  const ordered = [{ ...command, assetId: 'older-upload' }, { ...command, assetId: 'newer-upload' }]
  expect((await replace('newer-upload')).statusCode).toBe(200)
  expect((await replace('older-upload')).statusCode).toBe(200)
  expect(await versions()).toEqual(ordered)
  expect((await replace('newer-upload', history)).statusCode).toBe(200)
  expect(await versions()).toEqual(ordered)
})

test.each(['storyboard_shot', 'production_shot', 'production_image'] as const)(
  'deleting a card retains the document-owned %s in its history', async (type) => {
    await app.db.insert(props).values({ dramaId: 'drama', id: 'prop', name: 'Clock', createdAt: 1, updatedAt: 1 })
    const bytes = Buffer.from('document image')
    for (const [id, assetType] of [['document', type], ['current', 'prop_image']] as const) {
      await app.db.insert(assets).values({ id, dramaId: 'drama', type: assetType, createdAt: 1, mimeType: 'image/png' })
      await app.storage.put(id, bytes, 'image/png')
      const applied = await app.inject({
        method: 'PUT', url: base + '/image-gen/entity-image', payload: { entityId: 'prop', slot: 'prop', assetId: id },
      })
      expect(applied.statusCode).toBe(200)
    }
    expect((await app.inject({ method: 'DELETE', url: base + '/props/prop' })).statusCode).toBe(204)
    expect((await app.inject(base + history + '?kind=prop')).json()).toEqual({ versions: [] })
    expect((await app.inject(base + '/assets/document')).rawPayload).toEqual(bytes)
    expect((await app.inject({ method: 'DELETE', url: base + '/assets/document' })).statusCode).toBe(409)
    expect((await app.inject(base + '/assets/current')).statusCode).toBe(404)
  },
)

test('upgrading a database seeds the occupied image slots and skips invalid legacy references', async () => {
  const migrations = fileURLToPath(new URL('../drizzle', import.meta.url))
  const legacy = join(tmp, 'legacy')
  cpSync(migrations, legacy, { recursive: true })
  const journalPath = join(legacy, 'meta/_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { idx: number }[] }
  journal.entries = journal.entries.filter(({ idx }) => idx < 46)
  writeFileSync(journalPath, JSON.stringify(journal))
  const path = join(tmp, 'legacy.db')
  const legacyAssets = sqliteTable('assets', {
    id: text('id').notNull(),
    dramaId: text('dramaId').notNull(),
    type: text('type').notNull(),
    mimeType: text('mimeType').notNull(),
    createdAt: integer('createdAt').notNull(),
  })
  const legacySets = sqliteTable('sets', {
    id: text('id').notNull(), dramaId: text('dramaId').notNull(), name: text('name').notNull(),
    imageAssetId: text('imageAssetId'), topViewAssetId: text('topViewAssetId'), multiViewAssetId: text('multiViewAssetId'),
    createdAt: integer('createdAt').notNull(), updatedAt: integer('updatedAt').notNull(),
  })
  const db = createDb(path, legacy)
  try {
    const row = { dramaId: 'legacy', name: 'Test', createdAt: 1, updatedAt: 1 }
    const legacyDramas = sqliteTable('dramas', {
      id: text('id'), userId: text('userId'), name: text('name'), createdAt: integer('createdAt'),
    })
    await db.insert(legacyDramas).values({ id: 'legacy', userId: 'owner', name: 'Test', createdAt: 1 })
    await db.insert(legacyAssets).values(['avatar', 'look', 'three', 'scout', 'top', 'multi', 'prop', 'foreign'].map((id) => ({
      id, dramaId: id === 'foreign' ? 'other' : 'legacy', type: 'set_image', mimeType: 'image/png', createdAt: 1,
    })))
    await db.insert(characters).values({ ...row, id: 'c', avatarAssetId: 'avatar', color: 'slate' })
    await syncDefaultLook(db, { dramaId: 'legacy', characterId: 'c', stylingNote: null, referenceAssetId: 'look', threeViewAssetId: 'three', createdAt: 1 })
    await db.insert(legacySets).values([
      { ...row, id: 's', imageAssetId: 'scout', topViewAssetId: 'top', multiViewAssetId: 'multi' },
      { ...row, id: 'invalid', imageAssetId: 'missing', topViewAssetId: 'foreign' },
    ])
    await db.insert(props).values({ ...row, id: 'p', imageAssetId: 'prop' })
  } finally {
    closeDb(db)
  }
  const nextJournal = JSON.parse(readFileSync(join(migrations, 'meta/_journal.json'), 'utf8')) as typeof journal
  nextJournal.entries = nextJournal.entries.filter(({ idx }) => idx < 47)
  writeFileSync(journalPath, JSON.stringify(nextJournal))
  const version46 = createDb(path, legacy)
  try {
    await version46.insert(legacyAssets).values({ id: 'old-upload', dramaId: 'legacy', type: 'prop_image', mimeType: 'image/png', createdAt: 0 })
    const versions46 = sqliteTable('entity_image_versions', {
      dramaId: text('dramaId'), userId: text('userId'), entityId: text('entityId'), slot: text('slot'), assetId: text('assetId'),
    })
    await version46.insert(versions46).values({ dramaId: 'legacy', userId: 'owner', entityId: 'p', slot: 'prop', assetId: 'old-upload' })
  } finally {
    closeDb(version46)
  }
  const upgraded = createDb(path, migrations)
  try {
    const rows = await upgraded.select().from(entityImageVersions)
    expect(rows.map(({ slot, assetId }) => [slot, assetId]).sort()).toEqual([
      ['character_avatar', 'avatar'], ['character_styling', 'look'], ['character_three_view', 'three'],
      ['prop', 'old-upload'], ['prop', 'prop'], ['set_multi_view', 'multi'], ['set_scout', 'scout'], ['set_top_view', 'top'],
    ])
    const propVersions = rows.filter((v) => v.slot === 'prop').sort((a, b) => a.sequence - b.sequence)
    expect(propVersions.map((v) => v.assetId)).toEqual(['prop', 'old-upload'])
    expect(rows.every((v) => v.dramaId === 'legacy' && v.userId === 'owner')).toBe(true)
  } finally {
    closeDb(upgraded)
  }
})
