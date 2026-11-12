import { eq } from 'drizzle-orm'
import { expect, test } from 'vitest'
import { createDb } from '../src/db/index.js'
import { scriptEditBatch, scriptEditEvent } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname

test('script edit batch defaults the local user and stores events by batch', async () => {
  const db = createDb(':memory:', migrationsFolder)
  await db.insert(scriptEditBatch).values({
    id: 'batch_1', dramaId: 'd1', episodeId: 'ep1', source: 'manual',
    baseVersion: 'v0', version: 'v1', complete: true,
    startedAt: 1, finishedAt: 2,
  })
  await db.insert(scriptEditEvent).values({
    id: 'event_1', dramaId: 'd1', batchId: 'batch_1', episodeId: 'ep1',
    sceneId: 'sc1', blockId: 'b1', kind: 'update',
    beforeJson: null, afterJson: '{"node":{"type":"action"}}',
  })

  const batches = await db.select().from(scriptEditBatch).where(eq(scriptEditBatch.id, 'batch_1'))
  expect(batches[0]).toMatchObject({ userId: LOCAL_USER_ID, instruction: null, revertOf: null })

  const events = await db.select().from(scriptEditEvent).where(eq(scriptEditEvent.batchId, 'batch_1'))
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({ kind: 'update', blockId: 'b1', userId: LOCAL_USER_ID })
})
