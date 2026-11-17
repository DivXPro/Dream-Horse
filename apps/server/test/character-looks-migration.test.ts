import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { closeDb, createDb } from '../src/db/index.js'
import {
  characterLookAssets,
  characterLooks,
  characters,
} from '../src/db/schema.js'

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname

describe('0035 character looks migration', () => {
  let tmp: string

  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-look-migration-'))
  })

  afterAll(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  test('backfills a default look, styling note and look assets from legacy characters', async () => {
    const oldMigrations = join(tmp, 'old-migrations')
    cpSync(migrationsFolder, oldMigrations, { recursive: true })
    rmSync(join(oldMigrations, '0035_cloudy_shadow_king.sql'))
    rmSync(join(oldMigrations, 'meta', '0035_snapshot.json'))

    const oldJournalPath = join(oldMigrations, 'meta', '_journal.json')
    const journal = JSON.parse(readFileSync(oldJournalPath, 'utf8')) as {
      entries: { tag: string }[]
    }
    journal.entries = journal.entries.filter((entry) => entry.tag !== '0035_cloudy_shadow_king')
    writeFileSync(oldJournalPath, JSON.stringify(journal))

    const dbPath = join(tmp, 'app.db')
    const oldDb = createDb(dbPath, oldMigrations)
    await oldDb.insert(characters).values([
      {
        id: 'char_legacy_full',
        dramaId: 'drama_migration',
        name: '林晚',
        color: 'slate',
        stylingNote: '黑色风衣',
        stylingAssetId: 'asset_legacy_styling',
        stylingThreeViewAssetId: 'asset_legacy_three_view',
        createdAt: 11,
        updatedAt: 12,
      },
      {
        id: 'char_legacy_empty',
        dramaId: 'drama_migration',
        name: '周野',
        color: 'sand',
        createdAt: 13,
        updatedAt: 14,
      },
    ])
    closeDb(oldDb)

    const db = createDb(dbPath, migrationsFolder)
    const looks = await db.select().from(characterLooks)
    expect(looks).toHaveLength(2)
    expect(looks.find((look) => look.characterId === 'char_legacy_full')).toMatchObject({
      id: 'look_default_char_legacy_full',
      dramaId: 'drama_migration',
      name: '默认造型',
      stylingNote: '黑色风衣',
      isDefault: true,
      createdAt: 11,
      updatedAt: 12,
    })
    expect(looks.find((look) => look.characterId === 'char_legacy_empty')).toMatchObject({
      id: 'look_default_char_legacy_empty',
      stylingNote: null,
      isDefault: true,
    })

    const assets = await db.select().from(characterLookAssets)
    expect(assets).toHaveLength(2)
    expect(assets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'lookasset_ref_char_legacy_full',
          lookId: 'look_default_char_legacy_full',
          assetId: 'asset_legacy_styling',
          role: 'reference',
          sortOrder: 0,
        }),
        expect.objectContaining({
          id: 'lookasset_3v_char_legacy_full',
          lookId: 'look_default_char_legacy_full',
          assetId: 'asset_legacy_three_view',
          role: 'three_view',
          sortOrder: 1,
        }),
      ]),
    )
    closeDb(db)
  })
})
