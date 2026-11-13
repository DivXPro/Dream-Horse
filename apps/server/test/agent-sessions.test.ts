import { describe, expect, test } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import type { UIMessage } from 'ai'
import { createDb } from '../src/db/index.js'
import { agentMessages, users } from '../src/db/schema.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'

const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
const WS = 'dreamloom'
const USER = LOCAL_USER_ID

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
    const a = await store.create(WS, USER, { provider: 'kimi', model: 'k3.1-pro' })
    const b = await store.create(WS, USER)
    const sessions = await store.list(WS, USER)
    expect(sessions.map((s) => s.id)).toEqual([b.id, a.id])
    expect(a.title).toBe('')
    expect(a.provider).toBe('kimi')
  })

  test('update renames, pins and archives; pinned sessions list first', async () => {
    const { store } = makeStore()
    const a = await store.create(WS, USER)
    const b = await store.create(WS, USER)
    const renamed = await store.update(WS, USER, a.id, { title: '置顶会话', pinned: true })
    expect(renamed).toMatchObject({ title: '置顶会话', pinnedAt: expect.any(Number) })
    expect((await store.list(WS, USER)).map((session) => session.id)).toEqual([a.id, b.id])
    const archived = await store.update(WS, USER, b.id, { archived: true })
    expect(archived?.archivedAt).toEqual(expect.any(Number))
    const unarchived = await store.update(WS, USER, b.id, { archived: false })
    expect(unarchived?.archivedAt).toBeNull()
    expect(await store.update(WS, 'user_other', a.id, { title: 'x' })).toBeNull()
  })

  test('putMessages round-trips UIMessages and auto-titles from first user text', async () => {
    const { store } = makeStore()
    const s = await store.create(WS, USER)
    const ok = await store.putMessages(WS, USER, s.id, [
      userMessage('m1', '帮我把第二集自动分镜,这是一个很长很长的用户需求描述超过三十个字的输入'),
      { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: '好的' }] },
    ])
    expect(ok).toBe(true)
    const messages = await store.getMessages(WS, USER, s.id)
    expect(messages).toHaveLength(2)
    expect(messages?.[0]?.parts[0]).toEqual({ type: 'text', text: expect.stringContaining('自动分镜') })
    const titled = (await store.list(WS, USER))[0]
    expect(titled?.title.length).toBeGreaterThan(0)
    expect(titled?.title.length).toBeLessThanOrEqual(30)
  })

  test('putMessages round-trips hidden node references in message metadata', async () => {
    const { store } = makeStore()
    const s = await store.create(WS, USER)
    const reference = {
      type: 'production-node',
      nodeType: 'location',
      label: '旧货码头',
      entityId: 'location_001',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      rollId: 'roll_001',
    }
    await store.putMessages(WS, USER, s.id, [
      { ...userMessage('m1', '调整氛围'), metadata: { references: [reference] } },
      userMessage('m2', '再暗一点'),
    ])
    expect(await store.getMessages(WS, USER, s.id)).toEqual([
      { ...userMessage('m1', '调整氛围'), metadata: { references: [reference] } },
      userMessage('m2', '再暗一点'),
    ])
  })

  test('file-only first message titles the session from its filename', async () => {
    const { store } = makeStore()
    const s = await store.create(WS, USER)
    await store.putMessages(WS, USER, s.id, [{ id: 'm1', role: 'user', parts: [{ type: 'file', url: 'https://x/file', mediaType: 'text/plain', filename: '大纲.txt' }] }])
    expect((await store.list(WS, USER))[0]?.title).toBe('大纲.txt')
  })

  test('putMessages overwrites previous messages', async () => {
    const { store } = makeStore()
    const s = await store.create(WS, USER)
    await store.putMessages(WS, USER, s.id, [userMessage('m1', '第一句')])
    await store.putMessages(WS, USER, s.id, [userMessage('m2', '覆盖后')])
    expect(await store.getMessages(WS, USER, s.id)).toHaveLength(1)
  })

  test('putMessages on a missing session returns false; getMessages returns null', async () => {
    const { store } = makeStore()
    expect(await store.putMessages(WS, USER, 'nope', [userMessage('m1', 'x')])).toBe(false)
    expect(await store.getMessages(WS, USER, 'nope')).toBeNull()
  })

  test('remove cascades messages', async () => {
    const { db, store } = makeStore()
    const s = await store.create(WS, USER)
    await store.putMessages(WS, USER, s.id, [userMessage('m1', 'x')])
    await store.remove(WS, USER, s.id)
    expect(await store.getMessages(WS, USER, s.id)).toBeNull()
    // getMessages short-circuits on the missing session row, so probe the
    // messages table directly to prove the FK cascade actually fired.
    const rows = await db.select().from(agentMessages).where(eq(agentMessages.sessionId, s.id))
    expect(rows).toHaveLength(0)
  })

  test('会话按 userId 隔离:他用户的会话不可见、不可读写、不可删', async () => {
    const { store } = makeStore()
    const mine = await store.create(WS, USER)
    const foreign = await store.create(WS, 'user_other')

    expect((await store.list(WS, USER)).map((s) => s.id)).toEqual([mine.id])
    expect((await store.list(WS, 'user_other')).map((s) => s.id)).toEqual([foreign.id])

    expect(await store.getMessages(WS, USER, foreign.id)).toBeNull()
    expect(await store.putMessages(WS, USER, foreign.id, [userMessage('m1', 'x')])).toBe(false)
    await store.remove(WS, USER, foreign.id)
    expect((await store.list(WS, 'user_other')).map((s) => s.id)).toEqual([foreign.id])
  })

  test('users 表播种固定本地用户(单机形态的隐式身份)', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'pi-users-seed-'))
    const app = await buildServer({
      dbPath: ':memory:',
      assetStorage: createLocalObjectStorage(join(tmp, 'assets')),
    })
    try {
      const rows = await app.db.select().from(users)
      expect(rows).toEqual([expect.objectContaining({ id: LOCAL_USER_ID })])
    } finally {
      await app.close()
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
