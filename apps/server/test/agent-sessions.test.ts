import { describe, expect, test } from 'vitest'
import { eq } from 'drizzle-orm'
import type { UIMessage } from 'ai'
import { createDb } from '../src/db/index.js'
import { agentMessages } from '../src/db/schema.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
const WS = 'workspace_dreamloom'

function makeStore() {
  const db = createDb(':memory:', migrationsFolder)
  return { db, store: new AgentSessionsStore(db) }
}

function userMessage(id: string, text: string): UIMessage {
  return { id, role: 'user', parts: [{ type: 'text', text }] }
}

describe('AgentSessionsStore', () => {
  test('create + list orders by updatedAt desc', async () => {
    const { store } = makeStore()
    const a = await store.create(WS, { provider: 'minimax', model: 'MiniMax-M2' })
    const b = await store.create(WS)
    const sessions = await store.list(WS)
    expect(sessions.map((s) => s.id)).toEqual([b.id, a.id])
    expect(a.title).toBe('')
    expect(a.provider).toBe('minimax')
  })

  test('putMessages round-trips UIMessages and auto-titles from first user text', async () => {
    const { store } = makeStore()
    const s = await store.create(WS)
    const ok = await store.putMessages(WS, s.id, [
      userMessage('m1', '帮我把第二集自动分镜,这是一个很长很长的用户需求描述超过三十个字的输入'),
      { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: '好的' }] },
    ])
    expect(ok).toBe(true)
    const messages = await store.getMessages(WS, s.id)
    expect(messages).toHaveLength(2)
    expect(messages?.[0]?.parts[0]).toEqual({ type: 'text', text: expect.stringContaining('自动分镜') })
    const titled = (await store.list(WS))[0]
    expect(titled?.title.length).toBeGreaterThan(0)
    expect(titled?.title.length).toBeLessThanOrEqual(30)
  })

  test('putMessages overwrites previous messages', async () => {
    const { store } = makeStore()
    const s = await store.create(WS)
    await store.putMessages(WS, s.id, [userMessage('m1', '第一句')])
    await store.putMessages(WS, s.id, [userMessage('m2', '覆盖后')])
    expect(await store.getMessages(WS, s.id)).toHaveLength(1)
  })

  test('putMessages on a missing session returns false; getMessages returns null', async () => {
    const { store } = makeStore()
    expect(await store.putMessages(WS, 'nope', [userMessage('m1', 'x')])).toBe(false)
    expect(await store.getMessages(WS, 'nope')).toBeNull()
  })

  test('remove cascades messages', async () => {
    const { db, store } = makeStore()
    const s = await store.create(WS)
    await store.putMessages(WS, s.id, [userMessage('m1', 'x')])
    await store.remove(WS, s.id)
    expect(await store.getMessages(WS, s.id)).toBeNull()
    // getMessages short-circuits on the missing session row, so probe the
    // messages table directly to prove the FK cascade actually fired.
    const rows = await db.select().from(agentMessages).where(eq(agentMessages.sessionId, s.id))
    expect(rows).toHaveLength(0)
  })
})
