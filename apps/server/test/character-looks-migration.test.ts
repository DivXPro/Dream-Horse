import Database from 'better-sqlite3'
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { closeDb, createDb } from '../src/db/index.js'
import { characterLookAssets, characterLooks } from '../src/db/schema.js'

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url))

type Journal = {
  entries: { tag: string; [key: string]: unknown }[]
}

function migrationsBefore(root: string, name: string, firstKeptTag: string): string {
  const folder = join(root, name)
  cpSync(migrationsFolder, folder, { recursive: true })
  const journalPath = join(folder, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as Journal
  const cutoff = journal.entries.findIndex((entry) => entry.tag.startsWith(firstKeptTag))
  if (cutoff < 0) throw new Error(`migration ${firstKeptTag} not found`)
  for (const entry of journal.entries.slice(cutoff)) {
    const index = entry.tag.split('_')[0]
    rmSync(join(folder, `${entry.tag}.sql`), { force: true })
    rmSync(join(folder, 'meta', `${index}_snapshot.json`), { force: true })
  }
  journal.entries = journal.entries.slice(0, cutoff)
  writeFileSync(journalPath, JSON.stringify(journal))
  return folder
}

describe('character looks migrations', () => {
  let tmp: string

  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'dreamloom-look-migration-'))
  })

  afterAll(() => {
    rmSync(tmp, { recursive: true, force: true })
  })

  test('0036 backfills a default look, styling note and look assets from legacy characters', async () => {
    const oldMigrations = migrationsBefore(tmp, 'through-0035', '0036_')
    const dbPath = join(tmp, 'app-0036.db')
    const oldDb = createDb(dbPath, oldMigrations)
    closeDb(oldDb)

    const legacy = new Database(dbPath)
    const insertCharacter = legacy.prepare(`
      INSERT INTO characters (
        id, dramaId, name, color, stylingNote, stylingAssetId,
        stylingThreeViewAssetId, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    insertCharacter.run(
      'char_legacy_full',
      'drama_migration',
      '林晚',
      'slate',
      '黑色风衣',
      'asset_legacy_styling',
      'asset_legacy_three_view',
      11,
      12,
    )
    insertCharacter.run('char_legacy_empty', 'drama_migration', '周野', 'sand', null, null, null, 13, 14)
    legacy.close()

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

  test('0038 reconciles missing default-look assets, preserves newer values, then drops legacy columns', async () => {
    const oldMigrations = migrationsBefore(tmp, 'through-0037', '0038_')
    const dbPath = join(tmp, 'app-0038.db')
    const oldDb = createDb(dbPath, oldMigrations)
    closeDb(oldDb)

    const legacy = new Database(dbPath)
    const insertCharacter = legacy.prepare(`
      INSERT INTO characters (
        id, dramaId, name, color, stylingNote, stylingAssetId,
        stylingThreeViewAssetId, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    insertCharacter.run(
      'character_song',
      'drama_migration',
      '宋卫东',
      'slate',
      '旧服化道备注',
      'asset_legacy_ref',
      null,
      21,
      22,
    )
    insertCharacter.run(
      'character_keep',
      'drama_migration',
      '保留新图',
      'slate',
      '旧备注不应覆盖',
      'asset_legacy_ref_should_not_win',
      'asset_legacy_three_view',
      23,
      24,
    )
    insertCharacter.run(
      'character_no_look',
      'drama_migration',
      '缺默认造型',
      'slate',
      '补建造型备注',
      'asset_no_look_ref',
      null,
      25,
      26,
    )
    const insertLook = legacy.prepare(`
      INSERT INTO character_looks (
        id, dramaId, characterId, name, stylingNote, isDefault, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `)
    insertLook.run(
      'look_default_character_song',
      'drama_migration',
      'character_song',
      '默认造型',
      null,
      21,
      22,
    )
    insertLook.run(
      'look_keep',
      'drama_migration',
      'character_keep',
      '默认造型',
      '用户后来选择的造型',
      23,
      24,
    )
    legacy.prepare(`
      INSERT INTO character_look_assets (
        id, dramaId, lookId, assetId, role, sortOrder, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      'lookasset_ref_character_keep_custom',
      'drama_migration',
      'look_keep',
      'asset_new_ref',
      'reference',
      0,
      23,
    )
    legacy.prepare(`
      INSERT INTO video_provider_resources (
        id, dramaId, provider, kind, name, status, supersededById, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'resource_legacy',
      'drama_migration',
      'kling',
      'subject',
      '旧主体',
      'succeeded',
      'resource_newer',
      27,
      28,
    )
    legacy.close()

    const db = createDb(dbPath, migrationsFolder)
    const looks = await db.select().from(characterLooks)
    const assets = await db.select().from(characterLookAssets)

    expect(looks.find((look) => look.characterId === 'character_song')).toMatchObject({
      id: 'look_default_character_song',
      stylingNote: '旧服化道备注',
      isDefault: true,
    })
    expect(assets.find((asset) => asset.lookId === 'look_default_character_song')).toMatchObject({
      id: 'lookasset_ref_character_song',
      assetId: 'asset_legacy_ref',
      role: 'reference',
    })

    expect(looks.find((look) => look.characterId === 'character_keep')).toMatchObject({
      id: 'look_keep',
      stylingNote: '用户后来选择的造型',
      isDefault: true,
    })
    const keepAssets = assets.filter((asset) => asset.lookId === 'look_keep')
    expect(keepAssets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ assetId: 'asset_new_ref', role: 'reference' }),
        expect.objectContaining({ assetId: 'asset_legacy_three_view', role: 'three_view' }),
      ]),
    )
    expect(keepAssets.filter((asset) => asset.role === 'reference')).toHaveLength(1)

    expect(looks.find((look) => look.characterId === 'character_no_look')).toMatchObject({
      id: 'look_default_character_no_look',
      stylingNote: '补建造型备注',
      isDefault: true,
    })
    expect(assets.find((asset) => asset.lookId === 'look_default_character_no_look')).toMatchObject({
      id: 'lookasset_ref_character_no_look',
      assetId: 'asset_no_look_ref',
      role: 'reference',
    })
    closeDb(db)

    const inspect = new Database(dbPath, { readonly: true })
    const characterColumns = inspect
      .prepare("PRAGMA table_info('characters')")
      .all()
      .map((column) => (column as { name: string }).name)
    const resourceColumns = inspect
      .prepare("PRAGMA table_info('video_provider_resources')")
      .all()
      .map((column) => (column as { name: string }).name)
    expect(characterColumns).not.toEqual(
      expect.arrayContaining(['stylingNote', 'stylingAssetId', 'stylingThreeViewAssetId']),
    )
    expect(resourceColumns).not.toContain('supersededById')
    expect(
      inspect.prepare('SELECT id FROM video_provider_resources WHERE id = ?').get('resource_legacy'),
    ).toEqual({ id: 'resource_legacy' })
    inspect.close()
  })
})
