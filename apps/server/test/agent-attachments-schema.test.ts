import { eq } from 'drizzle-orm'
import { expect, test } from 'vitest'
import { createDb } from '../src/db/index.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { agentAttachmentQuotaReservations, agentAttachments } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname

test('agent attachment defaults user and cascades with its session', async () => {
  const db = createDb(':memory:', migrationsFolder)
  const sessions = new AgentSessionsStore(db)
  const session = await sessions.create('w1', LOCAL_USER_ID)
  await db.insert(agentAttachments).values({
    id: 'attachment_1', workspaceId: 'w1', sessionId: session.id,
    storageKey: 'agent-attachments/w1/s1/attachment_1', originalName: 'a.txt',
    mimeType: 'text/plain', sizeBytes: 1, createdAt: 1,
  })
  await db.insert(agentAttachmentQuotaReservations).values({
    sessionId: session.id, workspaceId: 'w1', userId: LOCAL_USER_ID, reservedBytes: 1,
  })
  const inserted = await db.select().from(agentAttachments)
  expect(inserted[0]).toMatchObject({ userId: LOCAL_USER_ID, sizeBytes: 1 })
  await sessions.remove('w1', LOCAL_USER_ID, session.id)
  expect(await db.select().from(agentAttachments).where(eq(agentAttachments.id, 'attachment_1'))).toEqual([])
  expect(await db.select().from(agentAttachmentQuotaReservations).where(eq(agentAttachmentQuotaReservations.sessionId, session.id))).toEqual([])
})
