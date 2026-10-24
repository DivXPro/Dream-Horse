import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { buildAgentTools } from '../src/agent/tools/registry.js'
import type { AgentToolContext } from '../src/agent/tools/registry.js'
import type { AgentApi } from '../src/agent/tools/api.js'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
import { registerTestWorkspaces } from './fixtures/register-workspaces.js'

const WS = 'workspace_dreamloom'

let app: FastifyInstance
let ctx: AgentToolContext
let tmp: string

async function callTool(name: string, input: unknown) {
  const tools = buildAgentTools(ctx)
  const tool = tools[name]
  if (!tool?.execute) throw new Error(`tool ${name} has no execute`)
  // ai v7: ToolExecutionOptions carries a required `context` field.
  return tool.execute(input as never, { toolCallId: 't', messages: [], context: {} })
}

async function putCharacter(id: string, name: string) {
  const res = await app.inject({
    method: 'PUT',
    url: `/api/workspaces/${WS}/characters/${id}`,
    payload: { id, name, color: 'slate', createdAt: 1000 },
  })
  expect(res.statusCode).toBe(204)
}

async function putLocation(id: string, name: string) {
  const res = await app.inject({
    method: 'PUT',
    url: `/api/workspaces/${WS}/locations/${id}`,
    payload: { id, name, createdAt: 1000 },
  })
  expect(res.statusCode).toBe(204)
}

async function characterRelations() {
  const res = await app.inject({ method: 'GET', url: `/api/workspaces/${WS}/characters/relations` })
  return (res.json() as { relations: { id: string; fromId: string; toId: string; label: string }[] }).relations
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-rel-tools-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(join(tmp, 'assets')) })
  await registerTestWorkspaces(app, [WS])
  ctx = {
    workspaceId: WS,
    db: app.db,
    storage: app.storage,
    imageGen: { providers: new Map() },
    videoGen: { providers: new Map() },
    agentApi: createInjectAgentApi(app, WS),
  }
  await putCharacter('char_a', '林萧')
  await putCharacter('char_b', '老周')
  await putLocation('loc_a', '旧货码头')
  await putLocation('loc_b', '茶馆')
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

describe('relation tools(经应用 API,不直写库)', () => {
  test('upsert_character_relation 建边并返回 id;同端点重复调用更新 label,不重复建边', async () => {
    const created = (await callTool('upsert_character_relation', {
      fromId: 'char_a',
      toId: 'char_b',
      label: '师徒',
    })) as { relation: { id: string; label: string } }
    expect(created.relation.id).toMatch(/^relation_/)
    let rels = await characterRelations()
    expect(rels).toHaveLength(1)
    expect(rels[0]).toMatchObject({ fromId: 'char_a', toId: 'char_b', label: '师徒' })

    // 同一对端点再次调用:更新 label,不新增第二条边。
    const updated = (await callTool('upsert_character_relation', {
      fromId: 'char_a',
      toId: 'char_b',
      label: '旧识',
    })) as { relation: { id: string; label: string } }
    expect(updated.relation.id).toBe(created.relation.id)
    rels = await characterRelations()
    expect(rels).toHaveLength(1)
    expect(rels[0]!.label).toBe('旧识')
  })

  test('upsert_character_relation 端点不存在返回错误且不建边', async () => {
    const before = await characterRelations()
    const result = (await callTool('upsert_character_relation', {
      fromId: 'char_a',
      toId: 'char_ghost',
      label: '幽灵',
    })) as { error: string }
    expect(result.error).toContain('char_ghost')
    // 没有新增任何边(共享库中可能已有其他用例建的边)。
    const after = await characterRelations()
    expect(after).toHaveLength(before.length)
    expect(after.every((r) => r.toId !== 'char_ghost')).toBe(true)
  })

  test('delete_character_relation 按 id 删边', async () => {
    const created = (await callTool('upsert_character_relation', {
      fromId: 'char_b',
      toId: 'char_a',
      label: '邻居',
    })) as { relation: { id: string } }
    const deleted = (await callTool('delete_character_relation', { id: created.relation.id })) as {
      deleted: boolean
    }
    expect(deleted.deleted).toBe(true)
    const rels = await characterRelations()
    expect(rels.some((r) => r.id === created.relation.id)).toBe(false)
  })

  test('location 关系边同款:建、改、删', async () => {
    const created = (await callTool('upsert_location_relation', {
      fromId: 'loc_a',
      toId: 'loc_b',
      label: '毗邻',
    })) as { relation: { id: string } }
    const res = await app.inject({ method: 'GET', url: `/api/workspaces/${WS}/locations/relations` })
    const rels = (res.json() as { relations: { id: string; label: string }[] }).relations
    expect(rels).toHaveLength(1)
    expect(rels[0]!.label).toBe('毗邻')

    await callTool('upsert_location_relation', { fromId: 'loc_a', toId: 'loc_b', label: '隔街' })
    const res2 = await app.inject({ method: 'GET', url: `/api/workspaces/${WS}/locations/relations` })
    expect((res2.json() as { relations: { label: string }[] }).relations[0]!.label).toBe('隔街')

    await callTool('delete_location_relation', { id: created.relation.id })
    const res3 = await app.inject({ method: 'GET', url: `/api/workspaces/${WS}/locations/relations` })
    expect((res3.json() as { relations: unknown[] }).relations).toHaveLength(0)
  })

  test('API 返回非 2xx 时归一为工具错误对象', async () => {
    const failingApi = {
      listCharacters: async () => ({ ok: false as const, status: 500, message: 'boom' }),
    } as unknown as AgentApi
    const tools = buildAgentTools({ ...ctx, agentApi: failingApi })
    const tool = tools['upsert_character_relation']
    const result = (await tool!.execute!(
      { fromId: 'char_a', toId: 'char_b', label: 'x' } as never,
      { toolCallId: 't', messages: [], context: {} },
    )) as { error: string }
    expect(result.error).toContain('boom')
  })
})
