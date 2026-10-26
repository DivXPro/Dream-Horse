# 剧本世界观 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为每个剧本增加可持久化、可排序、可应用官方模板且可由 Agent 维护的世界观设定集合。

**Architecture:** 世界观作为 workspace 级独立实体进入 `EntityStore`，复用现有 HTTP write-through、Fastify 业务路由、Drizzle、SSE 和 AgentApi 数据流，不进入剧本 CRDT。Web 使用独立列表页和轻量 Sheet；模板与排序为纯函数，官方模板在本地展开成普通设定条目。

**Tech Stack:** TypeScript、React 19、Base UI/shadcn、Tailwind v4、Vitest/Testing Library、Fastify、Drizzle ORM、Zod、AI SDK tools、Playwright/内置浏览器。

## Global Constraints

- 设计依据：`docs/superpowers/specs/2026-10-25-worldview-design.md`。
- 路由固定为 `#/scripts/:workspaceId/worldview`，API 固定为 `/api/workspaces/:workspaceId/world-settings`。
- DTO 固定为 `{ id, name, content, sortOrder, createdAt }`；`name` trim 后必填，`content` 为字符串，`sortOrder` 为非负整数。
- 新表必须包含 `workspaceId`；所有查询、更新和删除必须限定工作区，包括“另一个工作区使用相同 ID”的 upsert 防护。
- DB 只用 Drizzle 可移植子集；不新增裸 SQL 业务写入，不使用 `.run()`；写操作全量 `await`。
- Agent 只能通过 `AgentApi` 和业务路由写入，禁止直接访问 DB。
- 模板只能追加，不能清空或覆盖已有条目；取消新建不落库，删除必须二次确认。
- 不新增拖拽、模板后台、AI 自动生成或全局提示词注入功能，不新增依赖。
- UI 使用现有 `Button`、`Card`、`Sheet`、`AlertDialog`、`Input`、`Textarea` 和 `lucide-react`，沿用当前中文文案与样式。
- 每个任务按测试先行执行；提交前只暂存该任务文件，不提交用户已有改动。

---

## File Map

- `packages/script-core/src/schema.ts`：世界观品牌 ID、Zod DTO。
- `packages/script-core/src/entity-store.ts`：Store 接口和内存实现。
- `packages/script-core/src/storage/http-entity-store.ts`：HTTP 初始加载、写入、回滚和 refresh。
- `packages/script-core/test/contracts/entity-store.contract.ts`：所有 Store 共享的世界观契约。
- `packages/script-core/test/http-entity-store.contract.test.ts`：HTTP refresh 和失败回滚集成测试。
- `apps/server/src/db/schema.ts`：`world_settings` 表。
- `apps/server/drizzle/0012_*.sql`、`apps/server/drizzle/meta/*`：由 Drizzle 生成的迁移与快照。
- `apps/server/src/routes/entities.ts`：世界观 GET/PUT/DELETE。
- `apps/server/src/realtime/event-bus.ts`：`worldSettings` 事件类别。
- `apps/server/test/entity-routes.test.ts`、`apps/server/test/events-routes.test.ts`：路由、隔离与 SSE 测试。
- `apps/server/src/agent/tools/api.ts`、`apps/server/src/agent/tools/entities.ts`：Agent 端口与工具。
- `apps/server/src/agent/prompt.ts`、`apps/server/agent-skills/system-operation.md`：Agent 可见概念和操作约束。
- `apps/server/test/agent-tools-entities.test.ts`：Agent 真实 inject 集成测试。
- `apps/web/src/worldview/templates.ts`：短剧/故事片模板及纯追加函数。
- `apps/web/src/worldview/ordering.ts`：稳定排序、移动及连续序号规范化。
- `apps/web/test/worldview-model.test.ts`：模板和排序纯函数测试。
- `apps/web/src/components/WorldSettingEditSheet.tsx`：新建/编辑本地草稿。
- `apps/web/src/views/WorldviewView.tsx`：列表、空态、模板、删除和排序交互。
- `apps/web/test/worldview-view.test.tsx`：页面行为测试。
- `apps/web/src/router.ts`、`apps/web/src/components/AppShell.tsx`：路由、导航计数和页面分发。
- `apps/web/src/realtime/useEntityEvents.ts`：接收 `worldSettings` SSE。
- `apps/web/src/router.test.ts`、`apps/web/test/router.test.ts`、`apps/web/src/App.test.tsx`：导航集成测试。

---

### Task 1: Core DTO 与内存 Store

**Files:**
- Modify: `packages/script-core/src/schema.ts:17-29,337-356`
- Modify: `packages/script-core/src/entity-store.ts`
- Test: `packages/script-core/test/contracts/entity-store.contract.ts`

**Interfaces:**
- Consumes: 现有 `EntityStore`、`Brand`、`createMemoryEntityStore`。
- Produces: `WorldSettingId`、`WorldSettingSchema`、`WorldSetting`；`getWorldSettings()`、`getWorldSetting(id)`、`upsertWorldSetting(setting)`、`deleteWorldSetting(id)`；`EntityRefreshKind` 增加 `'worldSettings'`。

- [ ] **Step 1: 写失败的共享契约测试**

在 `describeEntityStoreContract` 中加入：

```ts
import type { Character, Location, WorldSetting } from '../../src/schema.js'

test('world settings upsert, overwrite, notify and delete round-trip', async () => {
  const { store, close } = await makeStore()
  try {
    let calls = 0
    const off = store.subscribe(() => { calls += 1 })
    const setting: WorldSetting = {
      id: 'world_900',
      name: '时代背景',
      content: '近未来海滨城市',
      sortOrder: 0,
      createdAt: 1,
    }
    store.upsertWorldSetting(setting)
    expect(store.getWorldSetting('world_900')).toEqual(setting)
    expect(store.getWorldSettings()).toEqual([setting])
    expect(calls).toBe(1)

    const updated = { ...setting, content: '被海墙包围的旧城', sortOrder: 2 }
    store.upsertWorldSetting(updated)
    expect(store.getWorldSettings()).toEqual([updated])
    expect(calls).toBe(2)

    store.deleteWorldSetting('world_900')
    expect(store.getWorldSetting('world_900')).toBeUndefined()
    expect(store.getWorldSettings()).toEqual([])
    expect(calls).toBe(3)
    off()
  } finally {
    await close()
  }
})
```

把 refresh 用例改为同时覆盖新类别：

```ts
await store.refresh(['characters', 'locationRelations', 'worldSettings'])
```

- [ ] **Step 2: 运行测试并确认因接口缺失失败**

Run: `npx vitest run packages/script-core/test/memory-entity-store.contract.test.ts`

Expected: FAIL，TypeScript 报 `upsertWorldSetting`/`WorldSetting` 不存在；不要通过跳过测试规避。

- [ ] **Step 3: 实现严格 DTO**

在品牌 ID 与 Schema 区加入：

```ts
export type WorldSettingId = Brand<'WorldSettingId'>
export const WorldSettingIdSchema: z.ZodType<WorldSettingId> = z.string()

export const WorldSettingSchema = z.object({
  id: WorldSettingIdSchema,
  name: z.string().trim().min(1),
  content: z.string(),
  sortOrder: z.number().int().min(0),
  createdAt: z.number(),
}).strict()
export type WorldSetting = z.infer<typeof WorldSettingSchema>
```

`schema.ts` 已由 `src/index.ts` 整体导出，无需新增导出文件。

- [ ] **Step 4: 扩展内存 Store**

导入 `WorldSetting`、`WorldSettingId`，并加入：

```ts
export type EntityRefreshKind =
  | 'characters'
  | 'locations'
  | 'characterRelations'
  | 'locationRelations'
  | 'worldSettings'

export interface EntityStore extends EntityDictionary {
  // 保留现有成员，并增加：
  getWorldSettings(): readonly WorldSetting[]
  getWorldSetting(id: WorldSettingId): WorldSetting | undefined
  upsertWorldSetting(setting: WorldSetting): void
  deleteWorldSetting(id: WorldSettingId): void
}
```

在 `createMemoryEntityStore` 中实现：

```ts
const worldSettings = new Map<string, WorldSetting>()

// 与现有 getters/upserts 放在同一返回对象中：
getWorldSettings: () => [...worldSettings.values()],
getWorldSetting: (id) => worldSettings.get(id),
upsertWorldSetting: (setting) => { worldSettings.set(setting.id, setting); notify() },
deleteWorldSetting: (id) => { if (worldSettings.delete(id)) notify() },
```

- [ ] **Step 5: 运行 Core 测试**

Run: `npx vitest run packages/script-core/test/memory-entity-store.contract.test.ts`

Expected: PASS。HTTP 契约在 Task 2 提供路由、Task 3 完成 HTTP 方法后运行；本任务结束时不得存在已知失败的内存测试。

- [ ] **Step 6: 提交**

```bash
git add packages/script-core/src/schema.ts packages/script-core/src/entity-store.ts packages/script-core/test/contracts/entity-store.contract.ts
git commit -m "feat(core): add world setting entity contract"
```

---

### Task 2: 数据库、业务路由与 SSE

**Files:**
- Modify: `apps/server/src/db/schema.ts:48-93`
- Create: `apps/server/drizzle/0012_*.sql` 及对应 `apps/server/drizzle/meta/*`
- Modify: `apps/server/src/routes/entities.ts`
- Modify: `apps/server/src/realtime/event-bus.ts:13-20`
- Test: `apps/server/test/entity-routes.test.ts`
- Test: `apps/server/test/events-routes.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `WorldSetting`、`WorldSettingSchema`。
- Produces: GET 返回 `{ worldSettings: WorldSetting[] }`；PUT/DELETE 返回 204；成功写入广播 `kinds: ['worldSettings']`。

- [ ] **Step 1: 写路由失败测试**

在 `entity-routes.test.ts` 添加独立 fixture 和测试：

```ts
const worldSetting = {
  id: 'world_1',
  name: '时代背景',
  content: '架空的九十年代',
  sortOrder: 0,
  createdAt: 1000,
}

test('world settings round-trip, stable ordering and strict validation', async () => {
  expect((await app.inject({
    method: 'PUT', url: '/api/workspaces/w1/world-settings/world_2',
    payload: { ...worldSetting, id: 'world_2', name: '社会制度', sortOrder: 1 },
  })).statusCode).toBe(204)
  expect((await app.inject({
    method: 'PUT', url: '/api/workspaces/w1/world-settings/world_1', payload: worldSetting,
  })).statusCode).toBe(204)
  expect((await app.inject({
    method: 'PUT', url: '/api/workspaces/w1/world-settings/world_1',
    payload: { ...worldSetting, content: '修改后' },
  })).statusCode).toBe(204)

  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/world-settings' })
  expect(res.statusCode).toBe(200)
  expect(res.json().worldSettings.map((s: { id: string }) => s.id)).toEqual(['world_1', 'world_2'])
  expect(res.json().worldSettings[0].content).toBe('修改后')

  const bad = await app.inject({
    method: 'PUT', url: '/api/workspaces/w1/world-settings/world_bad',
    payload: { ...worldSetting, id: 'world_bad', bogus: true },
  })
  expect(bad.statusCode).toBe(400)
  expect(bad.json().error.code).toBe('INVALID_BODY')

  expect((await app.inject({
    method: 'DELETE', url: '/api/workspaces/w1/world-settings/world_2',
  })).statusCode).toBe(204)
})

test('world setting id cannot be taken over from another workspace', async () => {
  await app.inject({ method: 'PUT', url: '/api/workspaces/w-iso/world-settings/world_shared', payload: { ...worldSetting, id: 'world_shared' } })
  const other = await app.inject({
    method: 'PUT', url: '/api/workspaces/w-other/world-settings/world_shared',
    payload: { ...worldSetting, id: 'world_shared', content: '越权修改' },
  })
  expect(other.statusCode).toBe(404)
  const original = await app.inject({ method: 'GET', url: '/api/workspaces/w-iso/world-settings' })
  expect(original.json().worldSettings[0].content).toBe('架空的九十年代')
  const otherList = await app.inject({ method: 'GET', url: '/api/workspaces/w-other/world-settings' })
  expect(otherList.json()).toEqual({ worldSettings: [] })
})
```

- [ ] **Step 2: 写 SSE 失败测试**

在 `events-routes.test.ts` 的 describe 中加入：

```ts
test('streams worldSettings when a world setting is upserted', async () => {
  const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/events`)
  const reading = readSseUntil(response, (text) => text.includes('"worldSettings"'))
  await new Promise((resolve) => setTimeout(resolve, 50))
  const write = await app.inject({
    method: 'PUT',
    url: `/api/workspaces/${workspaceId}/world-settings/world_sse_1`,
    payload: { id: 'world_sse_1', name: '核心规则', content: '愿望必须等价交换', sortOrder: 0, createdAt: 1 },
  })
  expect(write.statusCode).toBe(204)
  const text = await reading
  const dataLine = text.split('\n').find((line) => line.startsWith('data: '))
  const event = JSON.parse(dataLine!.slice('data: '.length)) as Record<string, unknown>
  expect(event.type).toBe('entities.changed')
  expect(event.kinds).toEqual(['worldSettings'])
})
```

- [ ] **Step 3: 运行并确认 404/类型错误**

Run: `npx vitest run apps/server/test/entity-routes.test.ts apps/server/test/events-routes.test.ts`

Expected: FAIL；世界观路由为 404，`EntityChangeKind` 尚不接受 `worldSettings`。

- [ ] **Step 4: 添加表并生成迁移**

在 `apps/server/src/db/schema.ts` 的实体表区域加入：

```ts
export const worldSettings = sqliteTable('world_settings', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  name: text('name').notNull(),
  content: text('content').notNull(),
  sortOrder: integer('sortOrder').notNull(),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
}, (t) => [index('world_settings_ws_order_idx').on(t.workspaceId, t.sortOrder, t.createdAt)])
```

Run: `pnpm --filter @dreamloom/server db:generate`

Expected: 生成 `0012_*.sql` 和新 snapshot；检查 SQL 只新增 `world_settings` 及索引，不手改生成文件。

- [ ] **Step 5: 实现路由与事件类别**

在 `EntityChangeKind` 加 `| 'worldSettings'`。在 `entities.ts` 导入 `WorldSettingSchema`、`WorldSetting`、`worldSettings`，增加映射：

```ts
type WorldSettingRow = typeof worldSettings.$inferSelect
function worldSettingToDto(row: WorldSettingRow): WorldSetting {
  return {
    id: row.id as WorldSetting['id'],
    name: row.name,
    content: row.content,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
  }
}
```

在 `entityRoutes` 中注册：

```ts
app.get('/api/workspaces/:workspaceId/world-settings', async (request) => {
  const { workspaceId } = request.params as { workspaceId: string }
  const rows = await db.select().from(worldSettings)
    .where(eq(worldSettings.workspaceId, workspaceId))
    .orderBy(asc(worldSettings.sortOrder), asc(worldSettings.createdAt))
  return { worldSettings: rows.map(worldSettingToDto) }
})

app.put('/api/workspaces/:workspaceId/world-settings/:id', async (request, reply) => {
  const { workspaceId, id } = request.params as { workspaceId: string; id: string }
  const parsed = WorldSettingSchema.safeParse(request.body)
  if (!parsed.success) return invalidBody(reply, 'invalid world setting body')
  const prior = (await db.select({ workspaceId: worldSettings.workspaceId })
    .from(worldSettings).where(eq(worldSettings.id, id)))[0]
  if (prior && prior.workspaceId !== workspaceId) {
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'world setting not found' } })
  }
  const setting = parsed.data
  const values = { ...setting, id, workspaceId, updatedAt: Date.now() }
  await db.insert(worldSettings).values(values).onConflictDoUpdate({
    target: worldSettings.id,
    set: { ...values, id },
  })
  publishChanged(request, ['worldSettings'])
  return reply.code(204).send()
})

app.delete('/api/workspaces/:workspaceId/world-settings/:id', async (request, reply) => {
  const { workspaceId, id } = request.params as { workspaceId: string; id: string }
  await db.delete(worldSettings).where(and(
    eq(worldSettings.workspaceId, workspaceId),
    eq(worldSettings.id, id),
  ))
  publishChanged(request, ['worldSettings'])
  return reply.code(204).send()
})
```

路径 `id` 在展开 DTO 后重新写入，确保 body ID 不改变主键。

- [ ] **Step 6: 运行服务端测试**

Run: `npx vitest run apps/server/test/entity-routes.test.ts apps/server/test/events-routes.test.ts`

Expected: PASS，包括原有人物/场地测试。

- [ ] **Step 7: 提交**

```bash
git add apps/server/src/db/schema.ts apps/server/src/routes/entities.ts apps/server/src/realtime/event-bus.ts apps/server/drizzle apps/server/test/entity-routes.test.ts apps/server/test/events-routes.test.ts
git commit -m "feat(server): persist world settings"
```

---

### Task 3: HTTP Store、refresh 与失败回滚

**Files:**
- Modify: `packages/script-core/src/storage/http-entity-store.ts`
- Modify: `apps/web/src/realtime/useEntityEvents.ts:10-16`
- Test: `packages/script-core/test/http-entity-store.contract.test.ts`

**Interfaces:**
- Consumes: Task 1 Store 方法和 Task 2 HTTP API。
- Produces: 完整 HTTP `EntityStore`；`refresh(['worldSettings'])`；Web 可识别 `worldSettings` 事件。

- [ ] **Step 1: 写 refresh 与回滚失败测试**

在 HTTP refresh describe 中加入：

```ts
const worldSetting = (id: string, sortOrder = 0) => ({
  id, name: '核心规则', content: '魔法需要代价', sortOrder, createdAt: 1,
})

test('ready initially loads existing world settings', async () => {
  const workspaceId = `w-${crypto.randomUUID()}`
  await registerWorkspace(app.db, workspaceId)
  const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/world-settings/world_ready`, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(worldSetting('world_ready')),
  })
  expect(response.status).toBe(204)
  const store = createHttpEntityStore(baseUrl, workspaceId)
  await store.ready
  expect(store.getWorldSetting('world_ready')?.name).toBe('核心规则')
})

test('refresh(worldSettings) picks up route writes and deletions', async () => {
  const { workspaceId, store } = await makeWorkspace()
  const response = await fetch(`${baseUrl}/workspaces/${workspaceId}/world-settings/world_r1`, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(worldSetting('world_r1')),
  })
  expect(response.status).toBe(204)
  await store.refresh(['worldSettings'])
  expect(store.getWorldSetting('world_r1')?.content).toBe('魔法需要代价')

  await fetch(`${baseUrl}/workspaces/${workspaceId}/world-settings/world_r1`, { method: 'DELETE' })
  await store.refresh(['worldSettings'])
  expect(store.getWorldSetting('world_r1')).toBeUndefined()
})

test('failed world setting write rolls back and reports onWriteError', async () => {
  const workspaceId = `w-${crypto.randomUUID()}`
  await registerWorkspace(app.db, workspaceId)
  const failingFetch: typeof fetch = (input, init) =>
    init?.method === 'PUT' && String(input).includes('/world-settings/')
      ? Promise.resolve(new Response('nope', { status: 500 }))
      : fetch(input, init)
  const store = createHttpEntityStore(baseUrl, workspaceId, failingFetch)
  await store.ready
  const errors: unknown[] = []
  store.onWriteError((error) => { errors.push(error) })
  store.upsertWorldSetting(worldSetting('world_fail'))
  expect(store.getWorldSetting('world_fail')).toBeDefined()
  await vi.waitFor(() => expect(errors).toHaveLength(1))
  expect(store.getWorldSetting('world_fail')).toBeUndefined()
})
```

把 `vi` 加入 Vitest 导入。

- [ ] **Step 2: 运行并确认 HTTP 方法缺失**

Run: `npx vitest run packages/script-core/test/http-entity-store.contract.test.ts`

Expected: FAIL，`upsertWorldSetting` 缺失或路由未被 Store 加载。

- [ ] **Step 3: 实现 HTTP Map、loader 和 write-through**

导入 `WorldSetting`，添加 DTO、Map 与 loader：

```ts
type WorldSettingListDto = { worldSettings: WorldSetting[] }
const worldSettings = new Map<string, WorldSetting>()

const loaders: Record<EntityRefreshKind, () => Promise<void>> = {
  // 保留现有四个 loader，并增加：
  worldSettings: async () => {
    const dto = await getJson<WorldSettingListDto>('/world-settings')
    replaceMap(worldSettings, dto.worldSettings)
  },
}
```

在返回对象中实现：

```ts
getWorldSettings: () => [...worldSettings.values()],
getWorldSetting: (id) => worldSettings.get(id),
upsertWorldSetting: (setting) =>
  writeThrough(worldSettings, setting.id, setting, () =>
    send('PUT', `/world-settings/${encodeURIComponent(setting.id)}`, setting),
  ),
deleteWorldSetting: (id) =>
  writeThrough(worldSettings, id, undefined, () =>
    send('DELETE', `/world-settings/${encodeURIComponent(id)}`),
  ),
```

在 `KNOWN_KINDS` 加 `'worldSettings'`。更新文件中“default: all four”等过时注释为“all entity kinds”。

- [ ] **Step 4: 运行 Core 全部相关测试**

Run: `npx vitest run packages/script-core/test/memory-entity-store.contract.test.ts packages/script-core/test/http-entity-store.contract.test.ts`

Expected: PASS，包括共享契约、refresh、删除传播和失败回滚。

- [ ] **Step 5: 提交**

```bash
git add packages/script-core/src/storage/http-entity-store.ts packages/script-core/test/http-entity-store.contract.test.ts apps/web/src/realtime/useEntityEvents.ts
git commit -m "feat(core): sync world settings over http"
```

---

### Task 4: AgentApi、Agent 工具与操作指南

**Files:**
- Modify: `apps/server/src/agent/tools/api.ts`
- Modify: `apps/server/src/agent/tools/entities.ts`
- Modify: `apps/server/src/agent/prompt.ts:6`
- Modify: `apps/server/agent-skills/system-operation.md`
- Test: `apps/server/test/agent-tools-entities.test.ts`

**Interfaces:**
- Consumes: Task 2 路由。
- Produces: `AgentApi.listWorldSettings()`、`upsertWorldSetting(setting)`、`deleteWorldSetting(id)`；工具 `list_world_settings`、`get_world_setting`、`upsert_world_setting`、`delete_world_setting`。

- [ ] **Step 1: 写 Agent 集成失败测试**

在 `entity tools` describe 中加入：

```ts
test('world settings round-trip and partial update preserves content', async () => {
  const created = (await callTool('upsert_world_setting', {
    name: '力量体系', content: '共鸣术', sortOrder: 0,
  })) as { worldSetting: { id: string; name: string; content: string } }
  expect(created.worldSetting.name).toBe('力量体系')

  const updated = (await callTool('upsert_world_setting', {
    id: created.worldSetting.id, sortOrder: 3,
  })) as { worldSetting: { content: string; sortOrder: number } }
  expect(updated.worldSetting.content).toBe('共鸣术')
  expect(updated.worldSetting.sortOrder).toBe(3)

  const got = (await callTool('get_world_setting', { id: created.worldSetting.id })) as {
    worldSetting: { name: string } | null
  }
  expect(got.worldSetting?.name).toBe('力量体系')
  const list = (await callTool('list_world_settings', {})) as { worldSettings: { id: string }[] }
  expect(list.worldSettings.map((item) => item.id)).toContain(created.worldSetting.id)

  expect(((await callTool('delete_world_setting', { id: created.worldSetting.id })) as { deleted: boolean }).deleted).toBe(true)
  expect(((await callTool('delete_world_setting', { id: created.worldSetting.id })) as { deleted: boolean }).deleted).toBe(false)
})
```

- [ ] **Step 2: 运行并确认工具不存在**

Run: `npx vitest run apps/server/test/agent-tools-entities.test.ts`

Expected: FAIL，`tool upsert_world_setting has no execute`。

- [ ] **Step 3: 扩展 AgentApi**

导入 `WorldSetting`，在接口和 inject 返回对象中加入：

```ts
listWorldSettings(): Promise<ApiResult<WorldSetting[]>>
upsertWorldSetting(setting: WorldSetting): Promise<ApiResult<null>>
deleteWorldSetting(id: string): Promise<ApiResult<null>>
```

```ts
listWorldSettings: async () =>
  mapOk(await call<{ worldSettings: WorldSetting[] }>('GET', '/world-settings'), (v) => v.worldSettings),
upsertWorldSetting: (setting) =>
  call('PUT', `/world-settings/${encodeURIComponent(setting.id)}`, setting),
deleteWorldSetting: (id) =>
  call('DELETE', `/world-settings/${encodeURIComponent(id)}`),
```

- [ ] **Step 4: 实现四个工具**

在 `entities.ts` 导入 `WorldSettingSchema`、`WorldSetting`，并定义：

```ts
const worldSettingInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).optional(),
  content: z.string().optional(),
  sortOrder: z.number().int().min(0).optional(),
})
```

在 `entityTools` 返回对象中增加：

```ts
list_world_settings: tool({
  description: '列出工作区全部世界观设定，按用户排序返回',
  inputSchema: z.object({}),
  execute: async () => {
    const result = await api.listWorldSettings()
    if (!result.ok) return { error: errText(result) }
    return { worldSettings: result.value }
  },
}),
get_world_setting: tool({
  description: '按 id 查询单条世界观设定',
  inputSchema: z.object({ id: z.string() }),
  execute: async ({ id }) => {
    const result = await api.listWorldSettings()
    if (!result.ok) return { error: errText(result) }
    return { worldSetting: result.value.find((item) => item.id === id) ?? null }
  },
}),
upsert_world_setting: tool({
  description: '新建或更新世界观设定。新建不传 id 且必须传名称；更新传 id 和要覆盖的字段。',
  inputSchema: worldSettingInputSchema,
  execute: async (rawInput) => {
    const input = worldSettingInputSchema.parse(rawInput)
    const listed = await api.listWorldSettings()
    if (!listed.ok) return { error: errText(listed) }
    const id = input.id ?? createId('world')
    const prior = listed.value.find((item) => item.id === id)
    const maxOrder = listed.value.reduce((max, item) => Math.max(max, item.sortOrder), -1)
    const worldSetting: WorldSetting = WorldSettingSchema.parse({
      id,
      name: input.name ?? prior?.name,
      content: input.content ?? prior?.content ?? '',
      sortOrder: input.sortOrder ?? prior?.sortOrder ?? maxOrder + 1,
      createdAt: prior?.createdAt ?? Date.now(),
    })
    const written = await api.upsertWorldSetting(worldSetting)
    if (!written.ok) return { error: errText(written) }
    return { worldSetting }
  },
}),
delete_world_setting: tool({
  description: '删除一条世界观设定，不影响剧本正文',
  inputSchema: z.object({ id: z.string() }),
  execute: async ({ id }) => {
    const listed = await api.listWorldSettings()
    if (!listed.ok) return { error: errText(listed) }
    if (!listed.value.some((item) => item.id === id)) return { deleted: false }
    const result = await api.deleteWorldSetting(id)
    if (!result.ok) return { error: errText(result) }
    return { deleted: true }
  },
}),
```

`registry.ts` 已聚合 `entityTools`，无需新增注册层。

- [ ] **Step 5: 更新 Agent 可见指南**

把 persona 首句中的“维护人物与场地字典”改为“维护人物、场地与世界观设定”。在 `system-operation.md` 视图地图加入：

```md
- **世界观**:workspace 级设定条目,含名称、内容与用户排序;短剧/故事片模板只负责初始化条目。
```

核心概念加入：

```md
- **世界观设定**:独立实体,不被剧本块 ID 引用。回答依赖故事规则的问题或修改设定前先 list_world_settings;局部更新不要清空未要求修改的内容。
```

工具约定第 2 条的“维护人物/场地字典”改为“维护人物/场地字典与世界观”。

- [ ] **Step 6: 运行 Agent 测试**

Run: `npx vitest run apps/server/test/agent-tools-entities.test.ts apps/server/test/agent-prompt.test.ts`

Expected: PASS，包括现有 Agent system prompt 测试。

- [ ] **Step 7: 提交**

```bash
git add apps/server/src/agent/tools/api.ts apps/server/src/agent/tools/entities.ts apps/server/src/agent/prompt.ts apps/server/agent-skills/system-operation.md apps/server/test/agent-tools-entities.test.ts
git commit -m "feat(agent): maintain world settings"
```

---

### Task 5: 官方模板与排序纯函数

**Files:**
- Create: `apps/web/src/worldview/templates.ts`
- Create: `apps/web/src/worldview/ordering.ts`
- Test: `apps/web/test/worldview-model.test.ts`

**Interfaces:**
- Consumes: `WorldSetting`、`createId`。
- Produces: `WORLDVIEW_TEMPLATES`、`WorldviewTemplate`、`createSettingsFromTemplate(template, existing, now?, makeId?)`、`sortWorldSettings(settings)`、`moveWorldSetting(settings, id, direction)`。

- [ ] **Step 1: 写模板与排序失败测试**

创建 `worldview-model.test.ts`：

```ts
import { expect, test } from 'vitest'
import type { WorldSetting } from '@dreamloom/script-core'
import { createSettingsFromTemplate, WORLDVIEW_TEMPLATES } from '../src/worldview/templates.js'
import { moveWorldSetting, sortWorldSettings } from '../src/worldview/ordering.js'

const existing: WorldSetting = {
  id: 'world_existing', name: '已有设定', content: '保留我', sortOrder: 4, createdAt: 1,
}

test('official templates append new normal settings without replacing existing data', () => {
  const template = WORLDVIEW_TEMPLATES.find((item) => item.id === 'short-drama')!
  let sequence = 0
  const created = createSettingsFromTemplate(template, [existing], 99, () => `world_new_${sequence++}`)
  expect(created.length).toBeGreaterThan(0)
  expect(created.map((item) => item.sortOrder)).toEqual(created.map((_, index) => 5 + index))
  expect(created.every((item) => item.createdAt === 99)).toBe(true)
  expect(new Set(created.map((item) => item.name)).size).toBe(created.length)
  expect(existing).toEqual({ id: 'world_existing', name: '已有设定', content: '保留我', sortOrder: 4, createdAt: 1 })
  expect(WORLDVIEW_TEMPLATES.map((item) => item.id)).toEqual(['short-drama', 'feature-film'])
})

test('moveWorldSetting swaps neighbors and normalizes contiguous order', () => {
  const settings = [
    { ...existing, id: 'a', sortOrder: 8 },
    { ...existing, id: 'b', sortOrder: 3 },
    { ...existing, id: 'c', sortOrder: 5 },
  ]
  expect(sortWorldSettings(settings).map((item) => item.id)).toEqual(['b', 'c', 'a'])
  const moved = moveWorldSetting(settings, 'c', 'up')
  expect(moved.map((item) => item.id)).toEqual(['c', 'b', 'a'])
  expect(moved.map((item) => item.sortOrder)).toEqual([0, 1, 2])
  expect(moveWorldSetting(settings, 'b', 'up').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(moveWorldSetting(settings, 'a', 'down').map((item) => item.id)).toEqual(['b', 'c', 'a'])
})
```

- [ ] **Step 2: 运行并确认模块不存在**

Run: `npx vitest run apps/web/test/worldview-model.test.ts`

Expected: FAIL，无法解析 `worldview/templates.js` 或 `ordering.js`。

- [ ] **Step 3: 实现模板常量和追加函数**

创建 `templates.ts`：

```ts
import { createId } from '@dreamloom/script-core'
import type { WorldSetting } from '@dreamloom/script-core'

export type WorldviewTemplate = {
  id: 'short-drama' | 'feature-film'
  name: string
  description: string
  fields: readonly { name: string; content: string }[]
}

export const WORLDVIEW_TEMPLATES: readonly WorldviewTemplate[] = [
  {
    id: 'short-drama',
    name: '短剧',
    description: '聚焦高概念、核心冲突和强关系秩序',
    fields: [
      { name: '核心冲突', content: '故事最集中的矛盾，以及主角无法回避它的原因。' },
      { name: '故事规则', content: '这个世界区别于现实的关键规则与边界。' },
      { name: '人物关系秩序', content: '身份、权力、家族或利益关系如何约束人物。' },
      { name: '时代与场景约束', content: '时代、地域和主要场景对剧情的限制。' },
    ],
  },
  {
    id: 'feature-film',
    name: '故事片',
    description: '梳理时代、社会、文化和势力格局',
    fields: [
      { name: '时代背景', content: '故事发生的年代、历史阶段和正在发生的变化。' },
      { name: '地理环境', content: '主要地域、城市与自然环境的特征。' },
      { name: '社会制度', content: '法律、阶层、经济与公共秩序。' },
      { name: '历史文化', content: '重要历史事件、传统、信仰与集体记忆。' },
      { name: '力量或技术体系', content: '超自然力量或关键技术的来源、规则、代价和限制。' },
      { name: '势力格局', content: '主要组织、阵营及其目标、资源和冲突关系。' },
    ],
  },
]

export function createSettingsFromTemplate(
  template: WorldviewTemplate,
  existing: readonly WorldSetting[],
  now = Date.now(),
  makeId: () => string = () => createId('world'),
): WorldSetting[] {
  const firstOrder = existing.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1
  return template.fields.map((field, index) => ({
    id: makeId(), name: field.name, content: field.content,
    sortOrder: firstOrder + index, createdAt: now,
  }))
}
```

- [ ] **Step 4: 实现稳定排序与移动**

创建 `ordering.ts`：

```ts
import type { WorldSetting } from '@dreamloom/script-core'

export function sortWorldSettings(settings: readonly WorldSetting[]): WorldSetting[] {
  return [...settings].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

export function moveWorldSetting(
  settings: readonly WorldSetting[],
  id: string,
  direction: 'up' | 'down',
): WorldSetting[] {
  const ordered = sortWorldSettings(settings)
  const from = ordered.findIndex((item) => item.id === id)
  const to = direction === 'up' ? from - 1 : from + 1
  if (from < 0 || to < 0 || to >= ordered.length) {
    return ordered.map((item, index) => ({ ...item, sortOrder: index }))
  }
  const [moved] = ordered.splice(from, 1)
  ordered.splice(to, 0, moved!)
  return ordered.map((item, index) => ({ ...item, sortOrder: index }))
}
```

- [ ] **Step 5: 运行纯函数测试**

Run: `npx vitest run apps/web/test/worldview-model.test.ts`

Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add apps/web/src/worldview/templates.ts apps/web/src/worldview/ordering.ts apps/web/test/worldview-model.test.ts
git commit -m "feat(web): add worldview templates and ordering"
```

---

### Task 6: 世界观列表、编辑 Sheet 与删除/排序交互

**Files:**
- Create: `apps/web/src/components/WorldSettingEditSheet.tsx`
- Create: `apps/web/src/views/WorldviewView.tsx`
- Test: `apps/web/test/worldview-view.test.tsx`

**Interfaces:**
- Consumes: `useAppRuntime().entityStore`；Task 5 的模板和排序函数。
- Produces: `WorldSettingEditSheet({ setting, open, onOpenChange })`、`WorldviewView()`；`data-testid="worldview-view"`、`world-setting-card-${id}`、`world-setting-edit-sheet`。

- [ ] **Step 1: 写页面失败测试**

创建 `worldview-view.test.tsx`，覆盖完整用户行为：

```ts
import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { WorldviewView } from '../src/views/WorldviewView.js'
import { renderWithRuntime } from './helpers.js'

function seed(id: string, name: string, sortOrder: number) {
  return { id, name, content: `${name}内容`, sortOrder, createdAt: sortOrder + 1 }
}

test('empty state, cancel create, save create and edit round-trip', async () => {
  const { runtime } = renderWithRuntime(<WorldviewView />)
  expect(screen.getByText('还没有世界观设定')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '新建设定' }))
  let sheet = await screen.findByTestId('world-setting-edit-sheet')
  fireEvent.click(within(sheet).getByRole('button', { name: '取消' }))
  expect(runtime.entityStore.getWorldSettings()).toHaveLength(0)

  fireEvent.click(screen.getByRole('button', { name: '新建设定' }))
  sheet = await screen.findByTestId('world-setting-edit-sheet')
  fireEvent.change(within(sheet).getByLabelText('设定名称'), { target: { value: '  核心规则  ' } })
  fireEvent.change(within(sheet).getByLabelText('设定内容'), { target: { value: '愿望必须等价交换' } })
  fireEvent.click(within(sheet).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSettings()).toHaveLength(1))
  expect(runtime.entityStore.getWorldSettings()[0]?.name).toBe('核心规则')

  const card = await screen.findByTestId(`world-setting-card-${runtime.entityStore.getWorldSettings()[0]!.id}`)
  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  sheet = await screen.findByTestId('world-setting-edit-sheet')
  fireEvent.change(within(sheet).getByLabelText('设定内容'), { target: { value: '修改后的规则' } })
  fireEvent.click(within(sheet).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSettings()[0]?.content).toBe('修改后的规则'))
})

test('template appends, ordering persists and delete requires confirmation', async () => {
  const { runtime } = renderWithRuntime(<WorldviewView />)
  act(() => { runtime.entityStore.upsertWorldSetting(seed('world_a', '已有设定', 0)) })
  fireEvent.click(screen.getByRole('button', { name: '应用短剧模板' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSettings()).toHaveLength(5))
  expect(runtime.entityStore.getWorldSetting('world_a')?.content).toBe('已有设定内容')

  fireEvent.click(within(screen.getByTestId('world-setting-card-world_a')).getByRole('button', { name: '下移' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSetting('world_a')?.sortOrder).toBe(1))

  fireEvent.click(within(screen.getByTestId('world-setting-card-world_a')).getByRole('button', { name: '删除' }))
  expect(runtime.entityStore.getWorldSetting('world_a')).toBeDefined()
  fireEvent.click(await screen.findByRole('button', { name: '取消' }))
  expect(runtime.entityStore.getWorldSetting('world_a')).toBeDefined()
  fireEvent.click(within(screen.getByTestId('world-setting-card-world_a')).getByRole('button', { name: '删除' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSetting('world_a')).toBeUndefined())
})

test('blank name is rejected and first/last ordering controls are disabled', async () => {
  const { runtime } = renderWithRuntime(<WorldviewView />)
  act(() => { runtime.entityStore.upsertWorldSetting(seed('world_only', '唯一设定', 0)) })
  const card = await screen.findByTestId('world-setting-card-world_only')
  expect(within(card).getByRole('button', { name: '上移' })).toBeDisabled()
  expect(within(card).getByRole('button', { name: '下移' })).toBeDisabled()
  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  const sheet = await screen.findByTestId('world-setting-edit-sheet')
  fireEvent.change(within(sheet).getByLabelText('设定名称'), { target: { value: '   ' } })
  expect(within(sheet).getByRole('button', { name: '保存' })).toBeDisabled()
})
```

- [ ] **Step 2: 运行并确认组件不存在**

Run: `npx vitest run apps/web/test/worldview-view.test.tsx`

Expected: FAIL，无法解析 `WorldviewView.js`。

- [ ] **Step 3: 实现本地草稿 Sheet**

`WorldSettingEditSheet.tsx` 使用受控 draft，在 `open` 或 `setting` 改变时重置；保存才调用 Store：

```ts
import { useEffect, useState } from 'react'
import { createId } from '@dreamloom/script-core'
import type { WorldSetting } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useAppRuntime } from '../runtime.js'

export function WorldSettingEditSheet({ setting, open, onOpenChange }: {
  setting?: WorldSetting
  open: boolean
  onOpenChange(open: boolean): void
}) {
  const { entityStore } = useAppRuntime()
  const [name, setName] = useState('')
  const [content, setContent] = useState('')
  useEffect(() => {
    if (!open) return
    setName(setting?.name ?? '')
    setContent(setting?.content ?? '')
  }, [open, setting])
  const valid = name.trim().length > 0
  const save = () => {
    if (!valid) return
    const next: WorldSetting = {
      id: setting?.id ?? createId('world'), name: name.trim(), content,
      sortOrder: setting?.sortOrder ?? entityStore.getWorldSettings().reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
      createdAt: setting?.createdAt ?? Date.now(),
    }
    entityStore.upsertWorldSetting(next)
    onOpenChange(false)
  }
  return <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent data-testid="world-setting-edit-sheet" className="sm:max-w-md">
      <SheetHeader><SheetTitle>{setting ? '编辑设定' : '新建设定'}</SheetTitle><SheetDescription>记录这个世界不可违背的规则与背景。</SheetDescription></SheetHeader>
      <div className="grid flex-1 content-start gap-4 px-4">
        <label className="grid gap-2 text-sm">设定名称<Input aria-label="设定名称" value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label className="grid gap-2 text-sm">设定内容<Textarea aria-label="设定内容" className="min-h-64" value={content} onChange={(event) => setContent(event.target.value)} /></label>
        {!valid && <p className="text-sm text-destructive">请输入设定名称</p>}
      </div>
      <SheetFooter><Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button><Button disabled={!valid} onClick={save}>保存</Button></SheetFooter>
    </SheetContent>
  </Sheet>
}
```

- [ ] **Step 4: 实现 WorldviewView 状态和持久化操作**

组件用现有版本计数订阅，所有渲染先稳定排序；关键操作必须是：

```ts
const [version, setVersion] = useState(0)
useEffect(() => entityStore.subscribe(() => setVersion((value) => value + 1)), [entityStore])
const settings = useMemo(() => sortWorldSettings(entityStore.getWorldSettings()), [entityStore, version])
const [editor, setEditor] = useState<{ open: boolean; setting?: WorldSetting }>({ open: false })
const [deleting, setDeleting] = useState<WorldSetting | null>(null)

const applyTemplate = (template: WorldviewTemplate) => {
  for (const setting of createSettingsFromTemplate(template, entityStore.getWorldSettings())) {
    entityStore.upsertWorldSetting(setting)
  }
}
const move = (id: string, direction: 'up' | 'down') => {
  const previous = entityStore.getWorldSettings()
  const next = moveWorldSetting(previous, id, direction)
  for (const setting of next) {
    const prior = previous.find((item) => item.id === setting.id)
    if (prior?.sortOrder !== setting.sortOrder) entityStore.upsertWorldSetting(setting)
  }
}
```

React effect 返回 `entityStore.subscribe(...)` 的退订函数。页面结构：

- 根元素 `<div data-testid="worldview-view" className="flex h-full flex-col">`。
- 顶栏显示 `<h1>世界观 <span>{settings.length}</span></h1>` 和“新建设定”按钮。
- 官方模板区用两张 `Card`，按钮名称分别为 `应用短剧模板`、`应用故事片模板`，点击 `applyTemplate`。
- 条目区为 `overflow-auto`，每张卡片设置 `data-testid={`world-setting-card-${setting.id}`}`，显示名称、`whitespace-pre-wrap` 内容和编辑/删除按钮。
- 上移/下移按钮使用 `ArrowUp`/`ArrowDown` 与 `aria-label`，分别在 `index === 0`、`index === settings.length - 1` 禁用。
- 空态精确显示“还没有世界观设定”，辅助文案“新建设定，或从官方模板开始”。
- 渲染 `WorldSettingEditSheet`；新建传 `setting={undefined}`，编辑传当前条目。
- 删除使用受控 `AlertDialog`，描述包含条目名，取消按钮为“取消”，确认按钮为“确认删除”；确认时调用 `entityStore.deleteWorldSetting(deleting.id)` 并关闭。

不要用立即 upsert 的“未命名设定”新建方式，也不要复用 `EntityCardGrid`。

- [ ] **Step 5: 运行页面测试并检查现有页面回归**

Run: `npx vitest run apps/web/test/worldview-view.test.tsx apps/web/test/locations-view.test.tsx apps/web/test/entity-edit-drawer.test.tsx`

Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add apps/web/src/components/WorldSettingEditSheet.tsx apps/web/src/views/WorldviewView.tsx apps/web/test/worldview-view.test.tsx
git commit -m "feat(web): add worldview editor"
```

---

### Task 7: 路由、顶部导航与实时计数

**Files:**
- Modify: `apps/web/src/router.ts`
- Modify: `apps/web/src/components/AppShell.tsx`
- Test: `apps/web/src/router.test.ts`
- Test: `apps/web/test/router.test.ts`
- Test: `apps/web/src/App.test.tsx`

**Interfaces:**
- Consumes: Task 6 `WorldviewView` 和 Store getter。
- Produces: `AppRoute { name: 'worldview'; workspaceId?: string }`；hash 解析/生成；顶部“世界观”模块与计数。

- [ ] **Step 1: 写路由与 App 失败测试**

在 `src/router.test.ts` 的 workspace module routes describe 加入：

```ts
test('worldview parses and keeps workspace ID when navigating from another module', () => {
  location.hash = `#/scripts/${WS}/worldview`
  const { result } = renderHook(() => useHashRoute())
  expect(result.current.route).toEqual({ name: 'worldview', workspaceId: WS })
  act(() => result.current.navigate({ name: 'characters' }))
  expect(location.hash).toBe(`#/scripts/${WS}/characters`)
  act(() => result.current.navigate({ name: 'worldview' }))
  expect(location.hash).toBe(`#/scripts/${WS}/worldview`)
})
```

在 `test/router.test.ts` 加入无 workspace 回退：

```ts
test('an unscoped worldview navigation falls back to the catalog', () => {
  const { result } = renderHook(() => useHashRoute())
  act(() => result.current.navigate({ name: 'worldview' }))
  expect(location.hash).toBe('#/scripts')
})
```

在 `App.test.tsx` 加入：

```ts
test('点击世界观切换到设定页并显示导航计数', async () => {
  render(<App />)
  const navigation = await screen.findByRole('button', { name: /^世界观/ })
  expect(navigation).toHaveTextContent('0')
  fireEvent.click(navigation)
  expect(await screen.findByTestId('worldview-view')).toBeInTheDocument()
  expect(location.hash).toBe('#/scripts/workspace_dreamloom/worldview')
})
```

- [ ] **Step 2: 运行并确认类型/页面分发失败**

Run: `npx vitest run apps/web/src/router.test.ts apps/web/test/router.test.ts apps/web/src/App.test.tsx`

Expected: FAIL，`worldview` 不在 `AppRoute`，页面不出现。

- [ ] **Step 3: 实现路由**

在 `AppRoute` 加：

```ts
| { name: 'worldview'; workspaceId?: string }
```

在 `WORKSPACE_ROUTE_NAMES` 加 `'worldview'`；在 `parseHash` 的 locations 判断后加：

```ts
if (rest === 'worldview') return { name: 'worldview', workspaceId }
```

在 `buildHash` switch 加：

```ts
case 'worldview':
  return `${base}/worldview`
```

- [ ] **Step 4: 实现导航、计数和页面分发**

在 `AppShell.tsx` 从 `lucide-react` 导入 `Earth`，并导入 `WorldviewView`，在 modules 的场地后加入：

```ts
{ route: { name: 'worldview' }, label: '世界观', icon: Earth },
```

添加订阅：

```ts
const worldSettingCount = useSyncExternalStore(
  entityStore?.subscribe ?? emptySubscribe,
  () => entityStore?.getWorldSettings().length ?? 0,
)
```

把 `moduleItems` 的计数表达式改为：

```ts
count:
  item.route.name === 'characters'
    ? characterCount
    : item.route.name === 'locations'
      ? locationCount
      : item.route.name === 'worldview'
        ? worldSettingCount
        : undefined,
```

在 main 中加入：

```tsx
{route.name === 'worldview' && <WorldviewView />}
```

- [ ] **Step 5: 运行 Web 路由与集成测试**

Run: `npx vitest run apps/web/src/router.test.ts apps/web/test/router.test.ts apps/web/src/App.test.tsx apps/web/test/worldview-view.test.tsx`

Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add apps/web/src/router.ts apps/web/src/components/AppShell.tsx apps/web/src/router.test.ts apps/web/test/router.test.ts apps/web/src/App.test.tsx
git commit -m "feat(web): route worldview workspace module"
```

---

### Task 8: 全量验证与真实浏览器闭环

**Files:**
- Modify only if verification exposes a regression: the exact owning file from Tasks 1–7.
- Test: all existing project suites and the real app.

**Interfaces:**
- Consumes: 完整功能。
- Produces: 可交付的世界观功能及验证记录；不新增报告文件。

- [ ] **Step 1: 运行聚焦测试全集**

```bash
npx vitest run \
  packages/script-core/test/memory-entity-store.contract.test.ts \
  packages/script-core/test/http-entity-store.contract.test.ts \
  apps/server/test/entity-routes.test.ts \
  apps/server/test/events-routes.test.ts \
  apps/server/test/agent-tools-entities.test.ts \
  apps/web/test/worldview-model.test.ts \
  apps/web/test/worldview-view.test.tsx \
  apps/web/src/router.test.ts \
  apps/web/test/router.test.ts \
  apps/web/src/App.test.tsx
```

Expected: 全部 PASS，无 skipped 世界观用例。

- [ ] **Step 2: 运行项目标准检查**

```bash
pnpm lint
pnpm build
pnpm test
```

Expected: 全部退出码 0。若失败，回到拥有该行为的任务修复并重跑该任务测试及本步骤，不缩小套件。

- [ ] **Step 3: 启动真实应用**

在独立临时数据环境中使用项目标准开发命令：

```bash
pnpm dev
```

Expected: Web 和 Server 均启动；记录终端输出的本地 Web URL。若已有端口被占用，使用 Vite 输出的实际端口，不终止用户已有进程。

- [ ] **Step 4: 用内置浏览器验证空态、模板和新建**

打开实际 Web URL，进入一个测试剧本：

1. 点击“世界观”，确认 hash 以 `/worldview` 结尾，导航和标题计数为 0，出现“还没有世界观设定”。
2. 点击“应用短剧模板”，确认追加 4 条且计数变为 4。
3. 新建名称为“测试规则”、内容为“不可复生死者”的设定并保存，确认计数为 5。
4. 再打开新建Sheet并取消，确认计数仍为 5。

- [ ] **Step 5: 验证编辑、排序、删除和持久化**

1. 编辑“测试规则”为“不可随意复生死者”，确认卡片更新。
2. 对条目执行上移/下移，确认首尾按钮状态和顺序变化。
3. 刷新页面，确认模板、编辑内容和排序仍保留。
4. 删除“测试规则”：先取消并确认仍在，再确认删除并确认计数回到 4。
5. 切换到人物再返回世界观，确认数据仍正确；检查控制台无世界观相关错误。

- [ ] **Step 6: 清理测试数据并做最终差异审查**

删除浏览器验收创建的测试剧本；停止仅由本任务启动的开发进程。运行：

```bash
git status --short
git diff --check
```

Expected: 只包含本功能文件，无空白错误、临时脚本、测试数据或意外改动。若设计文档尚未提交，可与本任务代码分开提交，不混入自动生成缓存。

- [ ] **Step 7: 最终提交**

```bash
git add docs/superpowers/specs/2026-10-25-worldview-design.md docs/superpowers/plans/2026-10-25-worldview.md
git commit -m "docs: add worldview design and implementation plan"
```
