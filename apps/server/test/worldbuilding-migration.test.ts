import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { closeDb, createDb } from '../src/db/index.js'
import { worldbuildingSettings } from '../src/db/schema.js'

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url))

let tmp: string
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'dreamloom-worldbuilding-migration-')) })
afterEach(() => { rmSync(tmp, { recursive: true, force: true }) })

test('renames worldbuilding settings storage without losing existing entries', async () => {
  const legacyFolder = join(tmp, 'legacy')
  cpSync(migrationsFolder, legacyFolder, { recursive: true })
  const journalPath = join(legacyFolder, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
    entries: { tag: string }[]
  }
  const cutoff = journal.entries.findIndex((entry) => entry.tag.startsWith('0040_'))
  expect(cutoff).toBeGreaterThanOrEqual(0)
  journal.entries = journal.entries.slice(0, cutoff)
  writeFileSync(journalPath, JSON.stringify(journal, null, 2))
  rmSync(join(legacyFolder, '0040_worldbuilding_settings.sql'))
  rmSync(join(legacyFolder, 'meta', '0040_snapshot.json'))

  const dbPath = join(tmp, 'app.db')
  closeDb(createDb(dbPath, legacyFolder))
  const legacyDb = new Database(dbPath, process.env.BETTER_SQLITE3_BINDING
    ? { nativeBinding: process.env.BETTER_SQLITE3_BINDING }
    : {})
  legacyDb.prepare("INSERT INTO dramas (id, userId, name, medium, createdAt) VALUES ('d1', 'user_local', '剧目', 'series', 1)").run()
  legacyDb.prepare("INSERT INTO world_settings (id, dramaId, name, content, sortOrder, createdAt, updatedAt) VALUES ('world_1', 'd1', '力量体系', '共鸣术', 2, 3, 4)").run()
  legacyDb.close()

  const db = createDb(dbPath, migrationsFolder)
  expect(await db.select().from(worldbuildingSettings).where(eq(worldbuildingSettings.id, 'world_1')))
    .toMatchObject([{ id: 'world_1', dramaId: 'd1', name: '力量体系', content: '共鸣术', sortOrder: 2 }])
  closeDb(db)
})
