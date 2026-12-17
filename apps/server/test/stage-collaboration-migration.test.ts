import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { expect, test } from 'vitest'
import { closeDb, createDb } from '../src/db/index.js'
import { scene3dScenes } from '../src/db/schema.js'

const migrations = fileURLToPath(new URL('../drizzle/', import.meta.url))

test('0056 keeps pre-collaboration saves private, including their revision and content', async () => {
  const work = mkdtempSync(join(tmpdir(), 'stage-upgrade-'))
  try {
    const older = join(work, 'older')
    cpSync(migrations, older, { recursive: true })
    const path = join(older, 'meta/_journal.json')
    const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { tag: string }[] }
    const index = journal.entries.findIndex(entry => entry.tag === '0056_stage_collaboration')
    expect(index).toBeGreaterThan(0)
    journal.entries = journal.entries.slice(0, index)
    writeFileSync(path, JSON.stringify(journal))
    const original = sqliteTable('scene3d_scenes', {
      id: text('id'), dramaId: text('dramaId'), userId: text('userId'),
      name: text('name'), scope: text('scope'), stateJson: text('stateJson', { mode: 'json' }),
      libraryEntryIdsJson: text('libraryEntryIdsJson', { mode: 'json' }),
      revision: integer('revision'), createdAt: integer('createdAt'), updatedAt: integer('updatedAt'),
    })
    const row = { id: 'asset', dramaId: 'test', userId: 'user', name: 'Box', scope: 'drama',
      stateJson: { sheetsById: {} }, libraryEntryIdsJson: [], revision: 42, createdAt: 1, updatedAt: 7 }
    const dbPath = join(work, 'app.db')
    const db = createDb(dbPath, older)
    try {
      await db.insert(original).values(row)
    } finally { closeDb(db) }
    for (let boot = 0; boot < 2; boot++) {
      const upgraded = createDb(dbPath, migrations)
      try {
        expect(await upgraded.select().from(scene3dScenes)).toMatchObject([{ ...row, collaboration: false }])
      } finally { closeDb(upgraded) }
    }
  } finally { rmSync(work, { recursive: true, force: true }) }
})
