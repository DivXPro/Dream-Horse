import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { closeDb, createDb } from '../src/db/index.js'
import { setRelations, sets } from '../src/db/schema.js'

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url))

describe('set migration', () => {
  let tmp: string
  beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'dreamloom-set-migration-')) })
  afterEach(() => { rmSync(tmp, { recursive: true, force: true }) })

  test('renames legacy tables and relation fields without changing entity ids', async () => {
    const legacyFolder = join(tmp, 'legacy')
    cpSync(migrationsFolder, legacyFolder, { recursive: true })
    const journalPath = join(legacyFolder, 'meta', '_journal.json')
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
      entries: { tag: string }[]
    }
    const pendingTags = journal.entries
      .map((entry) => entry.tag)
      .filter((tag) => tag >= '0039_')
    journal.entries = journal.entries.filter((entry) => !pendingTags.includes(entry.tag))
    writeFileSync(journalPath, JSON.stringify(journal, null, 2))
    for (const tag of pendingTags) {
      rmSync(join(legacyFolder, `${tag}.sql`))
      rmSync(join(legacyFolder, 'meta', `${tag.slice(0, 4)}_snapshot.json`), { force: true })
    }

    const dbPath = join(tmp, 'app.db')
    const oldDb = createDb(dbPath, legacyFolder)
    closeDb(oldDb)
    const legacyDb = new Database(dbPath, process.env.BETTER_SQLITE3_BINDING
      ? { nativeBinding: process.env.BETTER_SQLITE3_BINDING }
      : {})
    legacyDb.prepare("INSERT INTO dramas (id, userId, name, medium, createdAt) VALUES ('d1', 'user_local', '剧目', 'series', 1)").run()
    legacyDb.prepare("INSERT INTO locations (id, dramaId, name, createdAt, updatedAt) VALUES ('location_legacy', 'd1', '旧码头', 2, 3)").run()
    legacyDb.prepare("INSERT INTO location_relations (id, dramaId, fromLocationId, toLocationId, label, createdAt) VALUES ('rel_1', 'd1', 'location_legacy', 'location_legacy', '相连', 4)").run()
    legacyDb.close()

    const db = createDb(dbPath, migrationsFolder)
    expect(await db.select().from(sets).where(eq(sets.id, 'location_legacy'))).toMatchObject([{ id: 'location_legacy', name: '旧码头' }])
    expect(await db.select().from(setRelations)).toMatchObject([{ fromSetId: 'location_legacy', toSetId: 'location_legacy' }])
    closeDb(db)
  })
})
