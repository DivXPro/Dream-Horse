import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { closeDb, createDb } from '../src/db/index.js'
import { dramaMembers, dramas } from '../src/db/schema.js'

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url))
let tmp: string

beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'dreamloom-drama-members-migration-')) })
afterEach(() => { rmSync(tmp, { recursive: true, force: true }) })

test('existing drama creators are backfilled as owners', async () => {
  const legacyFolder = join(tmp, 'legacy')
  cpSync(migrationsFolder, legacyFolder, { recursive: true })
  const journalPath = join(legacyFolder, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
  const cutoff = journal.entries.findIndex((entry) => entry.tag.startsWith('0041_'))
  expect(cutoff).toBeGreaterThan(0)
  journal.entries = journal.entries.slice(0, cutoff)
  writeFileSync(journalPath, JSON.stringify(journal, null, 2))

  const dbPath = join(tmp, 'app.db')
  closeDb(createDb(dbPath, legacyFolder))
  const legacyDb = new Database(dbPath, process.env.BETTER_SQLITE3_BINDING
    ? { nativeBinding: process.env.BETTER_SQLITE3_BINDING }
    : {})
  legacyDb.prepare("INSERT INTO dramas (id, userId, name, medium, createdAt) VALUES ('legacy', 'alice', '旧剧目', 'series', 1)").run()
  legacyDb.close()

  const db = createDb(dbPath, migrationsFolder)
  expect(await db.select().from(dramaMembers).where(eq(dramaMembers.dramaId, 'legacy')))
    .toEqual([{ dramaId: 'legacy', userId: 'alice', role: 'owner', createdAt: 1 }])
  expect(await db.select().from(dramas).where(eq(dramas.id, 'legacy')))
    .toEqual([{ id: 'legacy', userId: 'alice', name: '旧剧目', medium: 'series', primaryLanguage: null, createdAt: 1 }])
  closeDb(db)
})
