# 应用壳与实体管理（剧本/人物/场地）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在已完成的剧本编辑器内核之上，构建 laper 风格的应用壳（图标轨道 + 写作区/人物区/场地区三视图），持久化从 IndexedDB 迁移到本地 Fastify + SQLite 服务。

**Architecture:** 前端只依赖 `WorkspaceStore` / `EntityStore` / `AssetStore` 接口（HTTP 实现，fetch）；新增 `apps/server`（Fastify + Drizzle ORM + better-sqlite3）作为唯一事实来源；编辑器包零改动。存储行为由契约测试套件在 Dexie/内存/HTTP 三实现间强制等价。

**Tech Stack:** React 19 + Vite + Tailwind v4 + shadcn/ui(Base UI)（apps/web）；Fastify + Drizzle ORM + better-sqlite3（apps/server）；Vitest + testing-library + Playwright。

**Spec:** `docs/superpowers/specs/2026-08-24-app-shell-entities-design.md`

## Global Constraints

- 单 workspace：`workspace_dreamloom`；单剧集：`episode_001`（继续硬编码，不做项目/剧集管理）
- 端口：server `8787`、web dev `5173`、既有 playground e2e `4173`（不可占用）
- 不引入：react-router、d3、Prisma、Tauri、任何云端服务
- `script-react` 编辑器包不引入 Tailwind/shadcn，不改其公共 API
- 所有数据往返的 Uint8Array 一律 base64 编码（`http-protocol.ts` 提供编解码）
- 所有新代码 TDD；每个 Task 结束独立提交
- 包管理 pnpm workspace；新包名 `@dreamloom/server`
- 实体 id 用 `script-core` 的 `createId`（schema.ts 既有）

---

### Task 1: apps/server 骨架 + Drizzle schema + 迁移

**Files:**
- Create: `apps/server/package.json`
- Create: `apps/server/tsconfig.json`
- Create: `apps/server/drizzle.config.ts`
- Create: `apps/server/src/db/schema.ts`
- Create: `apps/server/src/db/index.ts`
- Create: `apps/server/src/server.ts`
- Create: `apps/server/src/index.ts`
- Create: `apps/server/test/health.test.ts`
- Modify: `pnpm-workspace.yaml`（确认 `apps/*` 已含）

**Interfaces:**
- Produces: `buildServer(opts: { dbPath: string; assetsDir: string; migrationsFolder?: string }): Promise<FastifyInstance>`（后续所有路由任务与测试都基于它）；`GET /api/health → { ok: true }`

- [ ] **Step 1: 写失败的测试**

`apps/server/test/health.test.ts`：

```ts
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'

let app: FastifyInstance
beforeAll(async () => {
  app = await buildServer({ dbPath: ':memory:', assetsDir: '/tmp/dreamloom-test-assets' })
})
afterAll(() => app.close())

test('GET /api/health returns ok', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/health' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ ok: true })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @dreamloom/server test`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现包骨架**

`apps/server/package.json`：

```json
{
  "name": "@dreamloom/server",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "start": "tsx src/index.ts",
    "build": "tsc --noEmit",
    "lint": "tsc --noEmit",
    "test": "vitest run",
    "db:generate": "drizzle-kit generate"
  },
  "dependencies": {
    "@dreamloom/script-core": "workspace:*",
    "@fastify/multipart": "^9.0.0",
    "better-sqlite3": "^12.0.0",
    "drizzle-orm": "^0.44.0",
    "fastify": "^5.0.0",
    "image-size": "^2.0.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.0",
    "drizzle-kit": "^0.31.0",
    "tsx": "^4.0.0",
    "typescript": "^5.8.0",
    "vitest": "^3.0.0"
  }
}
```

`apps/server/tsconfig.json`（extends 根 base，module NodeNext，outDir dist，include src+test）。

`apps/server/src/db/schema.ts`：

```ts
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const workspaceSnapshot = sqliteTable('workspace_snapshot', {
  workspaceId: text('workspaceId').primaryKey(),
  snapshotBytes: text('snapshotBytes').notNull(), // base64
  frontier: text('frontier').notNull(),
  version: text('version').notNull(), // base64
  createdAt: integer('createdAt').notNull(),
})

export const workspaceUpdates = sqliteTable(
  'workspace_updates',
  {
    workspaceId: text('workspaceId').notNull(),
    sequence: integer('sequence').notNull(),
    bytes: text('bytes').notNull(), // base64
    createdAt: integer('createdAt').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.sequence] })],
)

export const localPreferences = sqliteTable(
  'local_preferences',
  {
    workspaceId: text('workspaceId').notNull(),
    key: text('key').notNull(),
    value: text('value', { mode: 'json' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] })],
)

export const characters = sqliteTable('characters', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  name: text('name').notNull(),
  bio: text('bio'),
  attributesJson: text('attributesJson', { mode: 'json' }),
  color: text('color').notNull(),
  avatarAssetId: text('avatarAssetId'),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
})

export const locations = sqliteTable('locations', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  groupName: text('groupName'),
  imageAssetId: text('imageAssetId'),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
})

export const characterRelations = sqliteTable('character_relations', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  fromCharacterId: text('fromCharacterId').notNull(),
  toCharacterId: text('toCharacterId').notNull(),
  label: text('label').notNull(),
  createdAt: integer('createdAt').notNull(),
})

export const locationRelations = sqliteTable('location_relations', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  fromLocationId: text('fromLocationId').notNull(),
  toLocationId: text('toLocationId').notNull(),
  label: text('label').notNull(),
  createdAt: integer('createdAt').notNull(),
})

export const assets = sqliteTable('assets', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  type: text('type', { enum: ['character_avatar', 'location_image'] }).notNull(),
  storagePath: text('storagePath').notNull(),
  mimeType: text('mimeType').notNull(),
  width: integer('width'),
  height: integer('height'),
  createdAt: integer('createdAt').notNull(),
})
```

`apps/server/drizzle.config.ts`：

```ts
import { defineConfig } from 'drizzle-kit'
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: './data/app.db' },
})
```

`apps/server/src/db/index.ts`：

```ts
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from './schema.js'

export function createDb(dbPath: string, migrationsFolder: string) {
  const sqlite = new Database(dbPath)
  sqlite.pragma('journal_mode = WAL')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder })
  return db
}
export type Db = ReturnType<typeof createDb>
```

`apps/server/src/server.ts`：

```ts
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { createDb } from './db/index.js'

export type BuildServerOptions = {
  dbPath: string
  assetsDir: string
  migrationsFolder?: string
}

export async function buildServer(opts: BuildServerOptions): Promise<FastifyInstance> {
  const db = createDb(opts.dbPath, opts.migrationsFolder ?? new URL('../drizzle', import.meta.url).pathname)
  const app = Fastify({ logger: false })
  await app.register(multipart)
  app.decorate('db', db)
  app.decorate('assetsDir', opts.assetsDir)
  app.get('/api/health', async () => ({ ok: true }))
  return app
}
```

`apps/server/src/index.ts`：解析 `DATA_DIR`（默认 `./data`），`buildServer({ dbPath: dataDir + '/app.db', assetsDir: dataDir + '/assets' })`，`listen({ port: 8787, host: '127.0.0.1' })`。

- [ ] **Step 4: 安装依赖 + 生成迁移 + 跑测试确认通过**

```bash
pnpm install
pnpm --filter @dreamloom/server db:generate   # 生成 apps/server/drizzle/0000_*.sql
pnpm --filter @dreamloom/server test
```

Expected: PASS；`apps/server/drizzle/` 下存在 `0000_*.sql` 与 `meta/`。另跑一个幂等检查：测试再执行一次 `buildServer` 不抛错（已在 beforeAll 覆盖一次，加一个重复 build 的断言即可）。

- [ ] **Step 5: Commit**

```bash
git add apps/server pnpm-lock.yaml
git commit -m "feat(server): 骨架 + Drizzle schema + 启动迁移"
```

---

### Task 2: WorkspaceStore 契约测试重构

**Files:**
- Create: `packages/script-core/test/contracts/workspace-store.contract.ts`
- Modify: `packages/script-core/test/indexeddb-store.test.ts`（改为调用契约套件 + 保留 Dexie 特有断言）

**Interfaces:**
- Consumes: 现有 `WorkspaceStore`（`packages/script-core/src/storage/indexeddb-store.ts:44`）
- Produces: `describeWorkspaceStoreContract(name: string, makeStore: () => Promise<{ store: WorkspaceStore; close(): Promise<void> }>): void` —— Task 4 的 HTTP 实现复用同一套件

- [ ] **Step 1: 抽出契约套件**

读现有 `indexeddb-store.test.ts`，把其中与实现无关的用例（snapshot 往返、updates append/read/delete、updateCount/updateBytes/maxSequence、preferences 读写、suggestions CRUD）搬进 `test/contracts/workspace-store.contract.ts`，包装为：

```ts
import { describe, expect, test } from 'vitest'
import type { WorkspaceStore } from '../../src/storage/indexeddb-store.js'

export function describeWorkspaceStoreContract(
  name: string,
  makeStore: () => Promise<{ store: WorkspaceStore; close(): Promise<void> }>,
) {
  describe(`WorkspaceStore contract: ${name}`, () => {
    test('snapshot round-trip', async () => {
      const { store, close } = await makeStore()
      await store.writeSnapshot({
        workspaceId: 'w1', snapshotBytes: new Uint8Array([1, 2, 3]),
        frontier: '[]', version: new Uint8Array([4]), createdAt: 1,
      })
      const row = await store.readSnapshot('w1')
      expect([...(row?.snapshotBytes ?? [])]).toEqual([1, 2, 3])
      await close()
    })
    // ……其余用例从 indexeddb-store.test.ts 平移，保持断言不变
  })
}
```

- [ ] **Step 2: 改写 Dexie 测试文件为薄壳**

`indexeddb-store.test.ts` 变为：

```ts
import { describeWorkspaceStoreContract } from './contracts/workspace-store.contract.js'
import { openWorkspaceStore } from '../src/storage/indexeddb-store.js'

describeWorkspaceStoreContract('dexie', async () => {
  const store = await openWorkspaceStore(`test-${crypto.randomUUID()}`)
  return { store, close: () => store.deleteDatabase() }
})
// Dexie 特有断言（如 restoreWorkspace 重放）保留在原文件
```

- [ ] **Step 3: 跑测试确认通过**

Run: `pnpm --filter @dreamloom/script-core test`
Expected: 全绿（重构不改行为）

- [ ] **Step 4: Commit**

```bash
git add packages/script-core/test
git commit -m "test(core): WorkspaceStore 单测重构为契约套件"
```

---

### Task 3: server workspace 路由

**Files:**
- Create: `apps/server/src/routes/workspace.ts`
- Create: `apps/server/test/workspace-routes.test.ts`
- Modify: `apps/server/src/server.ts`（注册路由）

**Interfaces:**
- Consumes: `buildServer`（Task 1）、`SnapshotRow`/`UpdateRow`/`PreferenceRow`（script-core）
- Produces（全部前缀 `/api/workspaces/:workspaceId`）：
  - `GET /snapshot` → 200 `SnapshotDto` | 404 `{ error }`；`SnapshotDto = { workspaceId, snapshotBytes: string(base64), frontier: string, version: string(base64), createdAt: number }`
  - `PUT /snapshot`，body `SnapshotDto` → 204
  - `GET /updates?since=<seq>` → `{ updates: UpdateDto[] }`；`UpdateDto = { workspaceId, sequence, bytes: string(base64), createdAt }`
  - `POST /updates`，body `{ updates: { bytes: string, createdAt: number }[] }` → `{ sequences: number[] }`（server 从 maxSequence+1 连续分配）
  - `GET /updates/meta` → `{ count, bytes, maxSequence }`
  - `DELETE /updates` → 204
  - `GET /preferences/:key` → `{ value }` | 404；`PUT /preferences/:key`，body `{ value }` → 204

- [ ] **Step 1: 写失败的路由测试**

`apps/server/test/workspace-routes.test.ts`：用 `app.inject()` 覆盖上表全部路由。代表例：

```ts
test('snapshot round-trip via HTTP', async () => {
  const dto = {
    workspaceId: 'w1', snapshotBytes: Buffer.from([1, 2, 3]).toString('base64'),
    frontier: '[]', version: Buffer.from([4]).toString('base64'), createdAt: 1,
  }
  expect((await app.inject({ method: 'PUT', url: '/api/workspaces/w1/snapshot', payload: dto })).statusCode).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/snapshot' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual(dto)
})

test('updates sequence assignment and meta', async () => {
  await app.inject({ method: 'POST', url: '/api/workspaces/w1/updates',
    payload: { updates: [{ bytes: 'AAE=', createdAt: 1 }, { bytes: 'AAI=', createdAt: 2 }] } })
  const meta = await app.inject({ method: 'GET', url: '/api/workspaces/w1/updates/meta' })
  expect(meta.json()).toEqual({ count: 2, bytes: 4, maxSequence: 2 })
  const list = await app.inject({ method: 'GET', url: '/api/workspaces/w1/updates?since=1' })
  expect(list.json().updates).toHaveLength(1) // sequence=2
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @dreamloom/server test`
Expected: FAIL（404）

- [ ] **Step 3: 实现路由**

`apps/server/src/routes/workspace.ts`：`export function workspaceRoutes(app: FastifyInstance)`，内部按上表实现；Drizzle 查询示例：

```ts
const db = (app as unknown as { db: Db }).db
// GET /snapshot
const row = await db.select().from(workspaceSnapshot)
  .where(eq(workspaceSnapshot.workspaceId, workspaceId)).get()
if (!row) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'snapshot not found' } })
```

`server.ts` 中 `await app.register(workspaceRoutes)`。所有路径参数 `:workspaceId` 进入各表 where 条件；写入用 `insert(...).onConflictDoUpdate(...)`（snapshot/preferences）实现 upsert。

- [ ] **Step 4: 跑测试确认通过 + Commit**

Run: `pnpm --filter @dreamloom/server test` → PASS

```bash
git add apps/server
git commit -m "feat(server): workspace 快照/updates/preferences 路由"
```

---

### Task 4: script-core HttpWorkspaceStore

**Files:**
- Create: `packages/script-core/src/storage/http-protocol.ts`
- Create: `packages/script-core/src/storage/http-store.ts`
- Create: `packages/script-core/test/http-store.contract.test.ts`
- Modify: `packages/script-core/src/index.ts`（导出）

**Interfaces:**
- Consumes: Task 2 契约套件；Task 3 的 server 路由
- Produces:
  - `createHttpWorkspaceStore(baseUrl: string, workspaceId: string, fetchFn?: typeof fetch): WorkspaceStore` —— `baseUrl` 形如 `/api`（浏览器经 Vite proxy）或 `http://127.0.0.1:8787/api`
  - `bytesToBase64(b: Uint8Array): string`、`base64ToBytes(s: string): Uint8Array`（同构实现，供 server 测试与前端共用）

- [ ] **Step 1: 写契约用例的 HTTP 实现接入（先失败）**

`packages/script-core/test/http-store.contract.test.ts`：

```ts
import { afterAll, beforeAll } from 'vitest'
import { buildServer } from '@dreamloom/server/src/server.js'
import { describeWorkspaceStoreContract } from './contracts/workspace-store.contract.js'
import { createHttpWorkspaceStore } from '../src/storage/http-store.js'

let baseUrl = ''
let app: Awaited<ReturnType<typeof buildServer>>
beforeAll(async () => {
  app = await buildServer({ dbPath: ':memory:', assetsDir: '/tmp/dreamloom-test-assets' })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address()
  if (typeof address === 'string' || !address) throw new Error('no address')
  baseUrl = `http://127.0.0.1:${address.port}/api`
})
afterAll(() => app.close())

describeWorkspaceStoreContract('http', async () => ({
  store: createHttpWorkspaceStore(baseUrl, 'w1'),
  close: async () => {},
}))
```

注意：契约套件内多个用例共用同一 workspaceId 会串数据 —— 契约套件的 `makeStore` 每次调用时应使用新 workspaceId（`w-${crypto.randomUUID()}`），Task 2 的套件本身已每次新建 store，此处同理。

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @dreamloom/script-core test http-store`
Expected: FAIL（`createHttpWorkspaceStore` 不存在）

- [ ] **Step 3: 实现**

`http-protocol.ts`：

```ts
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}
export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}
```

`http-store.ts`：实现 `WorkspaceStore` 全接口，逐方法 fetch 对应 Task 3 路由；`writeSnapshot`/`putPreference` 用 PUT；`appendUpdates` POST `{ updates: rows.map(r => ({ bytes: bytesToBase64(r.bytes), createdAt: r.createdAt })) }`；`updateCount/updateBytes/maxSequence` 读 `GET /updates/meta`；`deleteDatabase()` 实现为 `DELETE /updates` + 说明注释（HTTP 模式下不删库）；`parser_suggestions` 三个方法（`putSuggestion/getSuggestions/deleteSuggestion`）—— server 端对应表不在本次范围，HTTP 实现走 `local_preferences` 命名空间键 `suggestion:<blockId>` 暂存或抛 `UnsupportedError`？**决定**：HTTP 实现里 suggestions 三方法用 `local_preferences`（key 前缀 `suggestion:`）实现，value 存 `{ payload, sourceVersion }`；`getSuggestions` 需列举前缀 —— server 增加 `GET /preferences?prefix=<p>`（在 Task 3 路由文件内补一个带 query 的分支，本任务补测试）。`WorkspaceStore` 接口不含 `deleteDatabase` 以外的问题方法，全部实现。

- [ ] **Step 4: 跑测试确认通过 + Commit**

Run: `pnpm --filter @dreamloom/script-core test` → 契约三实现全绿

```bash
git add packages/script-core apps/server
git commit -m "feat(core): HttpWorkspaceStore + base64 协议模块，契约三实现等价"
```

---

### Task 5: 实体 schema 扩展（颜色/头像/分组）

**Files:**
- Modify: `packages/script-core/src/schema.ts`（Character/Location schema）
- Modify: `packages/script-core/src/fixtures.ts`（seed 补 color）
- Modify: `packages/script-core/test/entity-dictionary.test.ts`（literal 补 color）
- Test: `packages/script-core/test/schema.test.ts`

**Interfaces:**
- Produces:
  - `CHARACTER_COLOR_PRESETS: readonly { name: string; hex: string }[]`（8 色：`amber #f5c518`、`sage #87a96b`、`slate #64748b`、`rose #e11d48`、`sky #0ea5e9`、`violet #8b5cf6`、`clay #c2703d`、`moss #4d7c0f`）
  - `DEFAULT_CHARACTER_COLOR = 'slate'`
  - `Character` 增 `color: string`、`avatarAssetId?: string`；`Location` 增 `imageAssetId?: string`、`groupName?: string`（`groupId` 删除）

- [ ] **Step 1: 写失败的 schema 测试**

`schema.test.ts` 追加：

```ts
test('character requires color and accepts avatarAssetId', () => {
  expect(CharacterSchema.safeParse({ id: 'c1', name: '甲', createdAt: 0 }).success).toBe(false)
  const ok = CharacterSchema.safeParse({ id: 'c1', name: '甲', color: 'amber', avatarAssetId: 'asset_1', createdAt: 0 })
  expect(ok.success).toBe(true)
})

test('location accepts imageAssetId and groupName, rejects groupId', () => {
  const ok = LocationSchema.safeParse({ id: 'l1', name: '码头', imageAssetId: 'a1', groupName: '码头区', createdAt: 0 })
  expect(ok.success).toBe(true)
  expect(LocationSchema.safeParse({ id: 'l1', name: '码头', groupId: 'g1', createdAt: 0 }).success).toBe(false)
})
```

- [ ] **Step 2: 跑测试确认失败 → 实现 → 确认通过**

`schema.ts`：`CharacterSchema` 加 `color: z.string()`、`avatarAssetId: z.string().optional()`；`LocationSchema` 加 `imageAssetId: z.string().optional()`，`groupId` 改名 `groupName`；导出 `CHARACTER_COLOR_PRESETS` / `DEFAULT_CHARACTER_COLOR`。`fixtures.ts` 的 `seedFeatureFilmEntities` 补 `color`：林萧 `color: 'amber'`；**并新增第二个角色** `character_002: { id: 'character_002', name: '老周', color: 'sage', createdAt: 0 }`（Task 14 的关系测试需要至少两个角色）。全仓 grep `groupId`（schema 外引用点）与 Character literal 构造点逐一补齐；若既有用例断言了角色数量（如 mention 列表长度），按新 fixture 修正期望值。

Run: `pnpm --filter @dreamloom/script-core test` + `pnpm --filter @dreamloom/script-react test` → 全绿

- [ ] **Step 3: Commit**

```bash
git add packages
git commit -m "feat(core): Character.color/avatarAssetId、Location.imageAssetId/groupName、角色色板"
```

---

### Task 6: EntityStore 接口 + 内存实现 + 契约套件

**Files:**
- Create: `packages/script-core/src/entity-store.ts`
- Create: `packages/script-core/test/contracts/entity-store.contract.ts`
- Create: `packages/script-core/test/memory-entity-store.contract.test.ts`
- Modify: `packages/script-core/src/index.ts`

**Interfaces:**
- Consumes: `EntityDictionary`（`entity-dictionary.ts:9`）
- Produces（Task 7/9/13-16 依赖）：

```ts
export type EntityRelation = {
  id: string
  fromId: string
  toId: string
  label: string
  createdAt: number
}

export interface EntityStore extends EntityDictionary {
  readonly ready: Promise<void>
  deleteCharacter(id: CharacterId): void
  deleteLocation(id: LocationId): void
  getCharacterRelations(): readonly EntityRelation[]
  getLocationRelations(): readonly EntityRelation[]
  upsertCharacterRelation(relation: EntityRelation): void
  deleteCharacterRelation(id: string): void
  upsertLocationRelation(relation: EntityRelation): void
  deleteLocationRelation(id: string): void
  /** 异步写回失败时回调（write-through 模式）；内存实现永不触发 */
  onWriteError(listener: (error: unknown) => void): () => void
}

export function createMemoryEntityStore(seed?: Partial<EntitySeed>): EntityStore
```

- [ ] **Step 1: 写契约套件 + 内存实现的失败用例**

`entity-store.contract.ts`：`describeEntityStoreContract(name, makeStore)`，用例：ready 后 getCharacters 含种子；upsertCharacter 后立即可读且 subscribe 触发；deleteCharacter 后 getCharacter 为 undefined；relation upsert/delete 往返；**写语义**：upsert 是同步可见的（write-through 缓存语义）。`memory-entity-store.contract.test.ts` 用 `createMemoryEntityStore` 接入。

- [ ] **Step 2: 跑测试确认失败 → 实现 `entity-store.ts` → 确认通过**

实现：内部复用 `createMemoryEntityDictionary` 的 Map 结构，relations 两个 Map，`ready = Promise.resolve()`，`onWriteError` 返回空退订。

- [ ] **Step 3: Commit**

```bash
git add packages/script-core
git commit -m "feat(core): EntityStore 接口 + 内存实现 + 契约套件"
```

---

### Task 7: server 实体路由（characters/locations/relations）

**Files:**
- Create: `apps/server/src/routes/entities.ts`
- Create: `apps/server/test/entity-routes.test.ts`
- Modify: `apps/server/src/server.ts`（注册）

**Interfaces:**
- Consumes: `buildServer`、Task 5 schema（用 `CharacterSchema`/`LocationSchema` 校验 body）
- Produces（前缀 `/api/workspaces/:workspaceId`）：
  - `GET /characters` → `{ characters: Character[] }`；`PUT /characters/:id`（body 为完整 `Character`，upsert）→ 204；`DELETE /characters/:id` → 204
  - `GET /locations` / `PUT /locations/:id` / `DELETE /locations/:id` 同上
  - `GET /characters/relations` → `{ relations: EntityRelation[] }`；`PUT /characters/relations/:id`（upsert）→ 204；`DELETE /characters/relations/:id` → 204
  - `GET /locations/relations` / `PUT /locations/relations/:id` / `DELETE /locations/relations/:id` 同上
  - 注意路由注册顺序：`/characters/relations` 系列先于 `/characters/:id`（Fastify 静态优先，但显式排列防回归）

- [ ] **Step 1: 写失败测试**：每资源一个 round-trip 用例 + 一个校验失败用例（PUT 缺 `color` → 400）；relation DTO 字段为 `{ id, fromId, toId, label, createdAt }`，server 侧落库时映射到 `fromCharacterId`/`toCharacterId` 列。
- [ ] **Step 2: 跑测试确认失败 → 实现路由 → 确认通过**

`EntityRelation` 与列名的映射集中在文件顶部两个小函数 `toRow`/`toDto`。body 校验失败返回 `{ error: { code: 'INVALID_BODY', message } }` + 400。

- [ ] **Step 3: Commit**

```bash
git add apps/server
git commit -m "feat(server): characters/locations/relations CRUD 路由"
```

---

### Task 8: server assets 路由（图片上传/下载）

**Files:**
- Create: `apps/server/src/routes/assets.ts`
- Create: `apps/server/test/asset-routes.test.ts`
- Create: `apps/server/test/fixtures/tiny.png`（1x1 PNG，测试用，base64 解码生成于测试 setup，不提交二进制）
- Modify: `apps/server/src/server.ts`（注册）

**Interfaces:**
- Produces：
  - `POST /api/workspaces/:workspaceId/assets?type=character_avatar|location_image`（multipart 单文件）→ `{ assetId: string }`；宽高开采自 `image-size`
  - `GET /api/workspaces/:workspaceId/assets/:id` → 图片二进制（`content-type` 取库中 mimeType）| 404

- [ ] **Step 1: 写失败测试**：用 `form-data` 包或直接构造 multipart body 经 `app.inject` 上传 tiny.png（setup 里 `Buffer.from(base64,'base64')` 写入 tmp 文件再读）；断言返回 assetId、`GET` 回来字节一致且 content-type 为 `image/png`、`assets` 表行 width/height 为 1。
- [ ] **Step 2: 确认失败 → 实现 → 通过**

实现要点：`const file = await req.file()`；`assetsDir/<assetId>` 落盘（`fs.mkdir(recursive)`）；`imageSize(new Uint8Array(buffer))` 取宽高；`createId('asset')`。GET 用 `reply.header('content-type', row.mimeType).send(fs.readFileSync(row.storagePath))`。

- [ ] **Step 3: Commit**

```bash
git add apps/server
git commit -m "feat(server): assets 上传/下载路由"
```

---

### Task 9: script-core HttpEntityStore + HttpAssetStore

**Files:**
- Create: `packages/script-core/src/storage/http-entity-store.ts`
- Create: `packages/script-core/test/http-entity-store.contract.test.ts`
- Modify: `packages/script-core/src/index.ts`

**Interfaces:**
- Consumes: Task 6 契约套件、Task 7/8 路由
- Produces:
  - `createHttpEntityStore(baseUrl: string, workspaceId: string, fetchFn?: typeof fetch): EntityStore`
  - `createHttpAssetStore(baseUrl: string, workspaceId: string, fetchFn?: typeof fetch): AssetStore`
  - `interface AssetStore { upload(file: Blob, type: 'character_avatar' | 'location_image'): Promise<{ assetId: string }>; url(assetId: string): string }`（`url()` 同步返回 `<baseUrl>/workspaces/<id>/assets/<assetId>`）

- [ ] **Step 1: 写契约接入（失败）**：`http-entity-store.contract.test.ts` 复用 Task 4 的起服模式（`:memory:` + `listen({port:0})`），`makeStore` 每次新建 `createHttpEntityStore(baseUrl, `w-${crypto.randomUUID()}`)` 并 `await store.ready`。
- [ ] **Step 2: 确认失败 → 实现 → 通过**

实现（write-through）：`ready` 拉三类 GET 填充缓存 Map；`upsertCharacter` 同步改缓存 + notify，`void fetch(PUT).catch(err => { 回滚缓存; errorListeners(err) })`；delete 同理；relations 同。`subscribe` 复用 Set 模式（照抄 `entity-dictionary.ts:26` 的 notify 结构）。

- [ ] **Step 3: 补 AssetStore 单测**：`upload` 构造 `FormData` POST，断言返回 assetId 且 `url()` 拼接正确（可不起真下载）。
- [ ] **Step 4: 全量测试 + Commit**

```bash
pnpm --filter @dreamloom/script-core test
git add packages/script-core
git commit -m "feat(core): HttpEntityStore/HttpAssetStore（write-through 缓存）"
```

---

### Task 10: entity-stats 纯函数

**Files:**
- Create: `packages/script-core/src/entity-stats.ts`
- Create: `packages/script-core/test/entity-stats.test.ts`
- Modify: `packages/script-core/src/index.ts`

**Interfaces:**
- Consumes: `WorkspaceSession.getEpisodeBlocks(episodeId)`（块含 `sceneHeading`/`characterCue`/`dialogue` 等类型；cue 有 `characterId`，heading 有 `locationId`/`text`）
- Produces：

```ts
export type EntitySceneRef = { sceneId: SceneId; order: number; headingText: string }
export type CharacterStats = { sceneCount: number; lineCount: number; scenes: EntitySceneRef[] }
export type LocationStats = { sceneCount: number; characterCount: number; scenes: EntitySceneRef[] }
export type EntityStats = {
  characters: ReadonlyMap<CharacterId, CharacterStats>
  locations: ReadonlyMap<LocationId, LocationStats>
}
export function computeEntityStats(session: WorkspaceSession, episodeId: EpisodeId): EntityStats
```

口径：场次按 `sceneHeading` 切分（heading 之前的块忽略）；cue 块使其 `characterId` 计入当前场（场去重）；`dialogue` 块给**当前最近 cue** 的 characterId `lineCount + 1`；场标有 `locationId` 则该 location 计入场次，且该场全部出场 characterId 汇入 location 的 `characterCount`（去重）。

- [ ] **Step 1: 写失败测试**：用 `createWorkspaceSession(seedFeatureFilm())`（fixture 含 2 场、林萧的 cue 与对白 —— 先读 fixture 实际块序列再写死期望值）；边界：无 cue 的角色不在 map 中、heading 无 locationId 不产生 location 条目、空 episode 返回空 map。
- [ ] **Step 2: 确认失败 → 实现 → 通过**
- [ ] **Step 3: Commit**

```bash
git add packages/script-core
git commit -m "feat(core): computeEntityStats 纯函数（出场/台词/关联统计）"
```

---

### Task 11: 应用壳 —— Tailwind/shadcn 初始化 + boot 改造 + 图标轨道 + hash 路由

**Files:**
- Modify: `apps/web/package.json`（deps：tailwindcss、@tailwindcss/vite、class-variance-authority、clsx、tailwind-merge、lucide-react、tw-animate-css；dev：shadcn 经 dlx 不装）
- Modify: `apps/web/vite.config.ts`（tailwind 插件 + `/api` proxy → `http://127.0.0.1:8787`）
- Create: `apps/web/src/app.css` 重写为 Tailwind v4 主题（`@import "tailwindcss";` + shadcn CSS 变量）
- Create: `apps/web/src/router.ts`
- Create: `apps/web/src/boot.ts`
- Create: `apps/web/src/components/AppShell.tsx`
- Modify: `apps/web/src/App.tsx`（壳组合）
- Modify: `apps/web/src/App.test.tsx`
- Create: `apps/web/components.json`（shadcn 配置）
- Modify: `package.json`（根 dev 脚本）

**Interfaces:**
- Consumes: Task 4/9 的 HTTP store 工厂；`attachPersistence`/`restoreWorkspace`/`createWorkspaceSession`/`seedFeatureFilm`（core）
- Produces:
  - `useHashRoute(): { route: { name: 'script' } | { name: 'characters' } | { name: 'locations' }; navigate(name): void }`
  - `bootApp(): Promise<AppBoot>`；`AppBoot = { session: WorkspaceSession; entityStore: EntityStore; assetStore: AssetStore; persistence: PersistenceHandle }`
  - React context `AppRuntimeContext = { session, entityStore, assetStore }`（Task 12-16 消费）

- [ ] **Step 1: Tailwind + shadcn 初始化**

```bash
pnpm --filter @dreamloom/web add tailwindcss @tailwindcss/vite class-variance-authority clsx tailwind-merge lucide-react tw-animate-css
cd apps/web && pnpm dlx shadcn@latest init
# init 交互：style 选 new-york；base color 选 zinc；被问 Radix/Base UI 时选 Base UI
pnpm dlx shadcn@latest add button input textarea select badge card tabs sonner sheet alert-dialog dropdown-menu
```

vite.config.ts：`import tailwindcss from '@tailwindcss/vite'`，plugins 加入；server.proxy `{ '/api': 'http://127.0.0.1:8787' }`。验证：`pnpm --filter @dreamloom/web build` 通过且 `components.json` 存在。

- [ ] **Step 2: 写失败的 App 壳测试**

`App.test.tsx` 重写（mock `boot.ts` 返回内存实现：session=`createWorkspaceSession(seedFeatureFilm())`、entityStore=`createMemoryEntityStore(seedFeatureFilmEntities())`、assetStore stub）：

```tsx
test('渲染图标轨道三项并默认进入写作区', async () => {
  render(<App />)
  expect(await screen.findByRole('button', { name: '写作' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^人物/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^场地/ })).toBeInTheDocument()
})

test('点击人物切换到人物区', async () => {
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: /^人物/ }))
  expect(await screen.findByText('角色总览')).toBeInTheDocument()
  expect(location.hash).toBe('#/characters')
})
```

- [ ] **Step 3: 确认失败 → 实现**

`router.ts`：

```ts
import { useCallback, useEffect, useState } from 'react'
export type AppRoute = { name: 'script' } | { name: 'characters' } | { name: 'locations' }
function parseHash(): AppRoute {
  if (location.hash.startsWith('#/characters')) return { name: 'characters' }
  if (location.hash.startsWith('#/locations')) return { name: 'locations' }
  return { name: 'script' }
}
export function useHashRoute() {
  const [route, setRoute] = useState<AppRoute>(parseHash)
  useEffect(() => {
    const onChange = () => setRoute(parseHash())
    addEventListener('hashchange', onChange)
    return () => removeEventListener('hashchange', onChange)
  }, [])
  const navigate = useCallback((name: AppRoute['name']) => { location.hash = `#/${name === 'script' ? 'script' : name}` }, [])
  return { route, navigate }
}
```

`boot.ts`：`createHttpWorkspaceStore('/api', 'workspace_dreamloom')`；有 snapshot 走 `restoreWorkspace` 否则 `createWorkspaceSession({ ...seedFeatureFilm(), workspaceId: 'workspace_dreamloom' })` 并 `attachPersistence(...).flush()` 落种子；`createHttpEntityStore('/api', 'workspace_dreamloom')` 等 `ready`；`createHttpAssetStore('/api', 'workspace_dreamloom')`；一次性清理旧库 `indexedDB.deleteDatabase('dreamloom-web').catch(() => {})`。

`AppShell.tsx`：左侧 `<nav>` 图标轨道（lucide 图标 PenLine/Users/MapPin + 文字徽章：人物/场地计数来自 entityStore），主区域按 route 渲染三个 View（Task 12/13/15 的占位组件先渲染静态标题，后续任务填充）。`App.tsx` 精简为 `boot` + `<AppRuntimeContext.Provider>` + `<AppShell>`。

- [ ] **Step 4: 确认通过 + 根脚本**

根 `package.json`：`"dev": "turbo run dev --parallel"`；`turbo.json` 增 `dev` task（`cache: false, persistent: true`）。

- [ ] **Step 5: Commit**

```bash
git add apps/web package.json turbo.json pnpm-lock.yaml
git commit -m "feat(web): 应用壳 Tailwind/shadcn + 图标轨道 + hash 路由 + HTTP boot"
```

---

### Task 12: 写作区（场次侧栏 + 编辑器 + 右侧信息面板 + 导出）

**Files:**
- Create: `apps/web/src/views/ScriptView.tsx`
- Create: `apps/web/src/components/ScriptInfoPanel.tsx`
- Create: `apps/web/test/script-view.test.tsx`
- Modify: `apps/web/src/components/AppShell.tsx`（接入 ScriptView）

**Interfaces:**
- Consumes: `AppRuntimeContext`；`ScriptEditor`（props：`session, episodeId, format, entityDictionary, editorRef`）；`ScriptOutline({ session, projection, editor, format })`；`useScriptProjection(session, dictionary, episodeId)`；`renderEpisodeText(episodeSnapshot, format, config)`；`useScriptFormatConfig(session)`；`exportWorkspaceSnapshot(session)`；`setPreferredFormat(session, format)`（全部 script-react/script-core 既有导出）
- Produces: `<ScriptView />`（无 props，全部走 context）

- [ ] **Step 1: 写失败测试**（mock context 同 Task 11）

```tsx
test('写作区渲染场次列表与格式切换，导出产生下载', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByText('内景. 旧货码头 - 夜')).toBeInTheDocument() // fixture 场标
  fireEvent.click(screen.getByRole('button', { name: '亚洲' }))
  expect(screen.getByTestId('persistence-status')).toBeInTheDocument() // 保存状态仍在
  fireEvent.click(screen.getByRole('button', { name: '导出 .txt' }))
  // 断言 createObjectURL 被调用且内容含场标文本（mock URL.createObjectURL + click 拦截）
})
```

- [ ] **Step 2: 确认失败 → 实现**

布局（Tailwind）：`flex h-full`；第二栏 `w-64 border-r`：工作区名「DreamLoom」+ 子导航「剧本」（当前项高亮，大纲/分镜/场次渲染为 disabled 占位）+ `<ScriptOutline>`（需 editor 就绪：`const editorRef = useRef<Editor|null>(null)`，`ScriptEditor` 传 `editorRef`，`editorRef.current && <ScriptOutline editor={editorRef.current} …/>`）；中间 `flex-1` 渲染 `ScriptEditor`；右栏 `w-72 border-l` 为 `ScriptInfoPanel`。

`ScriptInfoPanel`：格式切换按钮组（好莱坞/亚洲 → `setPreferredFormat` + 本地 state 同步 ScriptEditor 的 `format` prop，沿用现 App.tsx 的状态模式）；「剧本数据」：`projection.stats`（场景数/字数=blocks 近似或统计 text 长度，取 blocks 数与 characters/locations 数）；「导出」：`exportWorkspaceSnapshot(session).episodes['episode_001']` + `renderEpisodeText(snapshot, format, config)` → `new Blob` → `URL.createObjectURL` → `<a download="暗河.txt">.click()`；`.md` 同内容不同扩展名。格式配置的完整 FormatPanel 入口：一个 `<details>`/折叠区放 shadcn Button 触发的 Sheet，内嵌说明「块格式面板在编辑器内圈选时使用」—— 全局格式 config 编辑 UI 本期以格式切换 + config 只读展示为界（FormatPanel 是块级转换面板，全局 config 编辑 UI 属后续迭代；此处只需切换 + 导出，符合 spec「格式设置入口」）。

- [ ] **Step 3: 确认通过 + Commit**

```bash
git add apps/web
git commit -m "feat(web): 写作区三栏布局 + 场次侧栏 + 信息面板 + 导出"
```

---

### Task 13: 人物区总览（卡片网格 + 统计徽章 + 新建）

**Files:**
- Create: `apps/web/src/views/CharactersView.tsx`
- Create: `apps/web/src/components/EntityCardGrid.tsx`
- Create: `apps/web/test/characters-view.test.tsx`
- Modify: `apps/web/src/components/AppShell.tsx`

**Interfaces:**
- Consumes: `AppRuntimeContext`、`computeEntityStats(session, 'episode_001')`、`CHARACTER_COLOR_PRESETS`、`createId`
- Produces:
  - `<EntityCardGrid items={EntityCardItem[]} onEdit(item) onUpload(item) />`；`EntityCardItem = { id, name, subtitle?: string, badges: string[], placeholderColor?: string, imageUrl?: string }`
  - `<CharactersView />`：内部 tabs（总览/关系图谱，图谱 tab 本期渲染占位 div `data-testid="relation-graph-slot"`，Task 16 填）

- [ ] **Step 1: 写失败测试**（内存 runtime + `seedFeatureFilmEntities`）

```tsx
test('总览展示角色卡片与统计徽章，新建角色出现在列表', async () => {
  renderWithRuntime(<CharactersView />)
  expect(await screen.findByText('林萧')).toBeInTheDocument()
  expect(screen.getByText(/场/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '新建角色' }))
  // 卡片数 +1，新角色默认色为 DEFAULT_CHARACTER_COLOR
})
```

- [ ] **Step 2: 确认失败 → 实现**

`EntityCardGrid`：grid（`grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4`）；卡片 shadcn `Card`：上部 16:10 占位区（有图 `<img src=imageUrl>`，无图 `background: linear-gradient(180deg, <hex>88, <hex>)` + 中央提示「上传形象」）；名字加粗；徽章行（shadcn Badge：`N场`、`M句`）；简介一行截断（`暂无人物小传…` 兜底）；底部按钮：编辑 / 上传（`ImageUpload` 触发隐藏 `<input type=file accept="image/*">`，Task 14 落地实际调用，本期先占位 disabled？不 —— 上传链路已全通：assetStore.upload → entityStore.upsertCharacter({...c, avatarAssetId}) → img src=assetStore.url(id)，本任务直接实现）。新建：`upsertCharacter({ id: createId('character'), name: '未命名角色', color: 按现有数量 % 8 取色板, createdAt: Date.now() })`（应用层允许 Date.now，非 workflow 脚本）。

统计：`useSyncExternalStore` 订阅 `entityStore.subscribe` + `session.subscribe`，selector 返回 `computeEntityStats`；浅比较缓存（Map 引用在计数不变时复用）—— 简化为 `useMemo` + version 计数器即可（参照 `useScriptProjection` 的 version 模式）。

- [ ] **Step 3: 确认通过 + Commit**

```bash
git add apps/web
git commit -m "feat(web): 人物区总览卡片网格 + 统计徽章 + 新建 + 头像上传"
```

---

### Task 14: 编辑抽屉（表单 + 关系管理 + 删除保护）

**Files:**
- Create: `apps/web/src/components/EntityEditDrawer.tsx`
- Create: `apps/web/test/entity-edit-drawer.test.tsx`
- Modify: `apps/web/src/views/CharactersView.tsx`（接线）

**Interfaces:**
- Consumes: `EntityStore`（含 relations API）、`computeEntityStats`、shadcn `Sheet/AlertDialog/Select`
- Produces：

```tsx
export type EntityEditDrawerProps = {
  kind: 'character' | 'location'
  entityId: string
  open: boolean
  onOpenChange(open: boolean): void
}
```

- [ ] **Step 1: 写失败测试**

```tsx
test('编辑抽屉改名保存、删除有出场角色需确认', async () => {
  renderWithRuntime(<CharactersView />)
  fireEvent.click(await screen.findAllByRole('button', { name: '编辑' })[0]!)
  fireEvent.change(screen.getByLabelText('角色名称'), { target: { value: '林萧改' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByText('林萧改')).toBeInTheDocument()
  // 删除：AlertDialog 文案含「N 场」，确认后卡片消失
})

test('抽屉内添加关系后显示在关系列表', async () => {
  // 选对方角色 + 输入标签「师徒」→ 添加 → 关系行可见
})
```

- [ ] **Step 2: 确认失败 → 实现**

抽屉内容（kind=character）：角色名称 Input、角色颜色（色板圆点选择器，`CHARACTER_COLOR_PRESETS` map）、性别/年龄/职业 并入「自定义属性」键值对编辑（`attributes` record，增删行）、人物小传 Textarea、**关系区块**：列出 `getCharacterRelations().filter(r => r.fromId===id || r.toId===id)`（每行 `对方名 · label · 删除`），添加行（Select 列其他角色 + Input 标签 + 添加按钮 → `upsertCharacterRelation({ id: createId('relation'), fromId: entityId, toId, label, createdAt: Date.now() })`）；**出场统计区块**：`stats.characters.get(id)?.scenes` 渲染为可点列表（点击 → `location.hash='#/script'`；滚动定位依赖 Task 12 的 outline 已存在，本期仅跳转视图）。底部：删除（AlertDialog：`该角色在 N 场中出场，删除后剧本中的引用将显示为未知`，N=0 时文案退化为普通确认）→ `deleteCharacter(id)` + 关抽屉；保存 → `upsertCharacter({...entity, ...formState})`。

location 分支：名称/分组 Input/描述 Textarea + 关系 + 关联统计（N场 N人）。两个分支同文件内字段配置驱动。

- [ ] **Step 3: 确认通过 + Commit**

```bash
git add apps/web
git commit -m "feat(web): 实体编辑抽屉（表单/色板/关系管理/删除保护）"
```

---

### Task 15: 场地区（复用卡片网格 + 抽屉）

**Files:**
- Create: `apps/web/src/views/LocationsView.tsx`
- Create: `apps/web/test/locations-view.test.tsx`
- Modify: `apps/web/src/components/AppShell.tsx`

**Interfaces:**
- Consumes: Task 13/14 全部共用组件；`EntityStore` location API
- Produces: `<LocationsView />`（tabs：总览/关系图谱）

- [ ] **Step 1: 写失败测试**：卡片显示 fixture 场地「旧货码头」与徽章 `N场`/`N人`；新建场地；分组字段在抽屉可编辑。
- [ ] **Step 2: 确认失败 → 实现 → 通过**

实现基本是 CharactersView 的字段映射版（场地无颜色，占位区用虚线边框 + 居中提示；徽章用 `locationStats`）。若 CharactersView 中人物专有逻辑（色板、attributes）阻碍复用，把 grid/卡片的差异点收敛进 `EntityCardItem` 配置，不为复用而抽象出第三层。

- [ ] **Step 3: Commit**

```bash
git add apps/web
git commit -m "feat(web): 场地区总览 + 编辑抽屉接线"
```

---

### Task 16: 关系图谱（SVG + 力导向布局）

**Files:**
- Create: `apps/web/src/components/relation-layout.ts`
- Create: `apps/web/src/components/RelationGraph.tsx`
- Create: `apps/web/test/relation-layout.test.ts`
- Create: `apps/web/test/relation-graph.test.tsx`
- Modify: `apps/web/src/views/CharactersView.tsx`、`LocationsView.tsx`（图谱 tab 接入）

**Interfaces:**
- Produces：

```ts
// relation-layout.ts（纯函数，无 React）
export type LayoutNode = { id: string }
export type LayoutEdge = { fromId: string; toId: string }
export function forceLayout(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: { width: number; height: number; iterations?: number },
): ReadonlyMap<string, { x: number; y: number }>
```

```tsx
// RelationGraph.tsx
export type RelationGraphProps = {
  nodes: { id: string; name: string; color?: string }[]
  edges: { id: string; fromId: string; toId: string; label: string }[]
  onNodeClick(id: string): void
}
```

- [ ] **Step 1: 写失败测试**

```ts
// relation-layout.test.ts
test('孤立节点均匀分布，相连节点比随机更近且全部在画布内', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
  const pos = forceLayout(nodes, [{ fromId: 'a', toId: 'b' }], { width: 800, height: 600 })
  for (const { x, y } of pos.values()) {
    expect(x).toBeGreaterThanOrEqual(40); expect(x).toBeLessThanOrEqual(760)
    expect(y).toBeGreaterThanOrEqual(40); expect(y).toBeLessThanOrEqual(560)
  }
  const d = (p: {x:number,y:number}, q: {x:number,y:number}) => Math.hypot(p.x-q.x, p.y-q.y)
  expect(d(pos.get('a')!, pos.get('b')!)).toBeLessThan(d(pos.get('a')!, pos.get('c')!) + 1e-9)
})
```

```tsx
// relation-graph.test.tsx：渲染 2 节点 1 边，断言两个节点文本与边上的 label 文本存在；点击节点触发 onNodeClick
```

- [ ] **Step 2: 确认失败 → 实现**

`forceLayout`：初始化节点圆周均布；迭代（默认 300 次）：库仑斥力（`k²/d`）、边弹簧（`k=150` 目标长度）、弱中心引力；温度线性退火；结束 clamp 到边距 40 的画布内。`RelationGraph`：容器测量（`ResizeObserver` 或固定 viewBox `0 0 800 600` + `preserveAspectRatio` 缩放，取后者 —— 无需测量）；`<svg>` 内画边（`<line>` + 中点 `<text>` label）、节点（`<g>`：圆角 rect 填色 + 名字 text + `onClick`）；点阵背景用 CSS `radial-gradient(circle, #d4d4d8 1px, transparent 1px)` `background-size: 24px 24px`（laper 风格）。CharactersView/LocationsView 的图谱 tab：nodes 来自 entityStore（人物带色板 hex），edges 来自 `getCharacterRelations()`，`onNodeClick` 打开对应 `EntityEditDrawer`。空态：无关系时中央提示「暂无关系，去编辑角色添加」（节点仍渲染）。

- [ ] **Step 3: 确认通过 + Commit**

```bash
git add apps/web
git commit -m "feat(web): 关系图谱 SVG + 自写力导向布局"
```

---

### Task 17: e2e 主流程 + 工程集成收尾

**Files:**
- Create: `playwright.app.config.ts`
- Create: `apps/web/e2e/app-flow.spec.ts`
- Modify: `package.json`（`test:e2e:app` 脚本）
- Modify: `.gitignore`（`apps/server/data/`）

**Interfaces:**
- Consumes: 全部前序任务

- [ ] **Step 1: 写 e2e**

`playwright.app.config.ts`：复制现有 config 改 `testDir: './apps/web/e2e'`，`baseURL: 'http://127.0.0.1:5173'`，`webServer` 数组：

```ts
webServer: [
  { command: 'pnpm --filter @dreamloom/server start', url: 'http://127.0.0.1:8787/api/health', reuseExistingServer: !process.env.CI, timeout: 120_000, env: { DATA_DIR: '/tmp/dreamloom-e2e-data' } },
  { command: 'pnpm --filter @dreamloom/web dev --host 127.0.0.1 --port 5173', url: 'http://127.0.0.1:5173', reuseExistingServer: !process.env.CI, timeout: 120_000 },
]
```

`apps/server/src/index.ts` 需支持 `DATA_DIR` 环境变量（Task 1 已含）。e2e 前清理：`DATA_DIR=/tmp/dreamloom-e2e-data`，spec 的 `beforeAll` 里 `rm -rf`。

`app-flow.spec.ts`（主链路，逐步断言）：

```ts
test('实体主流程：建角色→写戏→统计→关系→图谱', async ({ page }) => {
  await page.goto('/#/characters')
  await page.getByRole('button', { name: '新建角色' }).click()
  await page.getByRole('button', { name: '编辑' }).first().click()
  await page.getByLabel('角色名称').fill('测试角色')
  await page.getByRole('button', { name: '保存' }).click()

  // 写作区写一场该角色的戏（沿用现有编辑器 e2e 的块操作路径：
  // 点编辑器 → 用块类型工具/Tab 循环建 sceneHeading + characterCue 选择「测试角色」+ dialogue）
  await page.goto('/#/script')
  // ……（复用 packages/script-react/playground/e2e 中已有的编辑器交互 helper 写法）

  await page.goto('/#/characters')
  await expect(page.getByText('1场')).toBeVisible()

  // 加关系 → 图谱可见边标签
  await page.getByRole('button', { name: '编辑' }).first().click()
  // 选对方 + 填「师徒」+ 添加
  await page.getByRole('tab', { name: '关系图谱' }).click()
  await expect(page.getByText('师徒')).toBeVisible()
})
```

（e2e 中的编辑器操作细节以实现时 playground/e2e 既有用例的 selector 为准；若头像上传在 CI 无法稳定走文件选择器，上传环节降级为组件测试覆盖，e2e 跳过。）

- [ ] **Step 2: 跑通**

Run: `DATA_DIR=/tmp/dreamloom-e2e-data pnpm test:e2e:app`
Expected: PASS；同时 `pnpm test`（全部单测）、既有 `pnpm test:e2e`（playground 回归）全绿。

- [ ] **Step 3: Commit**

```bash
git add playwright.app.config.ts apps/web/e2e package.json .gitignore
git commit -m "test(web): 应用级 e2e 主流程 + server/web 双进程工程集成"
```

---

## 任务依赖图

```
T1 server骨架 ──→ T3 workspace路由 ──→ T4 HttpWorkspaceStore ─┐
              └─→ T7 实体路由 ──→ T9 HttpEntityStore ─────────┤
              └─→ T8 assets路由 ──↗                            │
T2 契约重构 ──→（T4/T9 复用）                                    │
T5 schema扩展 ──→ T6 EntityStore接口 ──→ T9                     ├─→ T11 应用壳 ──→ T12 写作区
T6 ──→ T10 entity-stats（逻辑独立，可提前）                       │                    ├─→ T13 人物总览 ──→ T14 抽屉 ──→ T15 场地 ──→ T16 图谱 ──→ T17 e2e
```
