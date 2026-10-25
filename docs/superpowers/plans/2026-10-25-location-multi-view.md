# 场地多视角合成图 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在场地卡片上以主堪景图为参考生成、查看、重抽和删除一张多视角合成图，并完整持久化及回收其资产。

**Architecture:** 给 Location 增加可选 `multiViewAssetId`，复用现有 image-gen job、binding、实体路由和 SSE。Web 将主图多视角媒体交互拆到聚焦组件，`EntityCardGrid` 只按可选配置组合，角色三视图逻辑保持原样。

**Tech Stack:** React 19、TypeScript、Base UI/shadcn、Tailwind v4、Zod、Drizzle ORM、better-sqlite3、Fastify、Vitest、Testing Library、Playwright。

## Global Constraints

- 只生成一张包含全景、正面、侧面、俯视的合成图，不拆分独立视角资产。
- 主 `imageAssetId` 继续作为分镜、制片和视频的默认场地参考图。
- 首次生成直接提交；重抽必须二次确认；删除只清派生图。
- 数据库继续使用 Drizzle 可移植子集和全量 `await`，不新增裸 SQL 或 `.run()`。
- 新列命名为 `multiViewAssetId`，与现有 `imageAssetId` 数据库命名一致；所有实体读写保持 workspace 隔离。
- 不新增依赖，不修改角色三视图已有交互，不做无关重构。
- 设计依据：`docs/superpowers/specs/2026-10-25-location-multi-view-design.md`。

## File Map

- `packages/script-core/src/schema.ts`：Location 公开字段。
- `packages/script-core/test/schema.test.ts`：严格 schema 的新字段测试。
- `apps/server/src/db/schema.ts` 与生成的 `apps/server/drizzle/0012_*`、snapshot、journal：SQLite 列及迁移。
- `apps/server/src/routes/entities.ts`：场地 DTO、upsert、删除回收。
- `apps/server/src/storage/reap.ts`：新字段的共享引用保护。
- `apps/server/src/agent/tools/entities.ts`：Agent 局部更新保留字段。
- `apps/server/test/entity-routes.test.ts`、`agent-tools-entities.test.ts`：持久化与回收回归。
- `apps/server/src/imagegen/binding.ts`、`apps/web/src/imagegen/api.ts`：场地 binding 联合类型和动态回填。
- `apps/server/test/imagegen-binding.test.ts`：解析、回填、旧图回收测试。
- `apps/web/src/components/EntityMultiViewImage.tsx`：主图/多视角切换与操作的聚焦组件。
- `apps/web/src/components/EntityCardGrid.tsx`：可选多视角配置的组合点。
- `apps/web/src/views/LocationsView.tsx`：prompt、job 请求、字段映射和删除回调。
- `apps/web/test/locations-view.test.tsx`：完整卡片交互与请求参数测试。

---

### Task 1: Location 字段、迁移与资产生命周期

**Files:**
- Modify: `packages/script-core/src/schema.ts:337-347`
- Modify: `packages/script-core/test/schema.test.ts:37-41`
- Modify: `apps/server/src/db/schema.ts:66-75`
- Modify: `apps/server/src/routes/entities.ts:40-49,301-353`
- Modify: `apps/server/src/storage/reap.ts:22-26`
- Modify: `apps/server/src/agent/tools/entities.ts:125-145`
- Modify: `apps/server/test/entity-routes.test.ts`
- Modify: `apps/server/test/agent-tools-entities.test.ts:91-99`
- Create: `apps/server/drizzle/0012_*.sql` 及对应 snapshot（由 Drizzle 生成）
- Modify: `apps/server/drizzle/meta/_journal.json`（由 Drizzle 生成）

**Interfaces:**
- Produces: `Location.multiViewAssetId?: string`、`locations.multiViewAssetId: text | null`。
- Consumes: 现有 `putLocation()` 测试 helper、`createAssetReaper()` 和 `AgentApi.upsertLocation()`。

- [ ] **Step 1: 写 schema、HTTP round-trip、共享引用和 Agent 保留字段的失败测试**

将 schema 用例改为：

```ts
it('location accepts image and multi-view asset ids, rejects groupId', () => {
  const value = {
    id: 'l1', name: '码头', imageAssetId: 'a1', multiViewAssetId: 'a2',
    groupName: '码头区', createdAt: 0,
  }
  expect(LocationSchema.parse(value)).toEqual(value)
  expect(LocationSchema.safeParse({ id: 'l1', name: '码头', groupId: 'g1', createdAt: 0 }).success).toBe(false)
})
```

在现有 location HTTP round-trip 的 payload 中加入 `multiViewAssetId: 'asset_multi_view'`，断言 GET 原样返回。新增资产生命周期测试：

```ts
test('location multi-view replacement and deletion reap only orphaned assets', async () => {
  await seedAsset('reap_loc_main', 'location_image')
  await seedAsset('reap_loc_multi_a', 'location_image')
  await seedAsset('reap_loc_multi_b', 'location_image')
  const base = { id: 'loc_multi_reap', name: '码头', imageAssetId: 'reap_loc_main', createdAt: 1 }
  await putLocation('w-reap', { ...base, multiViewAssetId: 'reap_loc_multi_a' })
  await putLocation('w-reap', { ...base, multiViewAssetId: 'reap_loc_multi_b' })
  expect(await assetRow('reap_loc_multi_a')).toBeUndefined()
  expect(await assetRow('reap_loc_main')).toBeDefined()
  await app.inject({ method: 'DELETE', url: '/api/workspaces/w-reap/locations/loc_multi_reap' })
  expect(await assetRow('reap_loc_main')).toBeUndefined()
  expect(await assetRow('reap_loc_multi_b')).toBeUndefined()
})
```

新增同一 asset 同时被主图和多视角引用的用例：清除主图后资产仍存在，清除多视角后才删除。Agent 测试先通过 `app.inject` PUT 一个带 `multiViewAssetId` 的场地，再调用：

```ts
const updated = await callTool('upsert_location', { id: 'loc_agent_multi', name: '新名字' })
expect(updated.location.multiViewAssetId).toBe('asset_agent_multi')
```

- [ ] **Step 2: 运行测试并确认因字段缺失而失败**

Run:

```bash
pnpm --filter @dreamloom/script-core exec vitest run test/schema.test.ts
pnpm --filter @dreamloom/server exec vitest run test/entity-routes.test.ts test/agent-tools-entities.test.ts
```

Expected: schema 拒绝未知 `multiViewAssetId`，HTTP GET 丢失字段，Agent 更新后字段丢失；迁移尚未生成时 server 测试也可能报列不存在。

- [ ] **Step 3: 增加公开字段和数据库列**

在 `LocationSchema` 的 `imageAssetId` 后添加：

```ts
multiViewAssetId: z.string().optional(),
```

在 `locations` 表的 `imageAssetId` 后添加：

```ts
multiViewAssetId: text('multiViewAssetId'),
```

运行 `pnpm --filter @dreamloom/server db:generate`，检查生成的 SQL 只包含：

```sql
ALTER TABLE `locations` ADD `multiViewAssetId` text;
```

- [ ] **Step 4: 完成 DTO、upsert、回收和 Agent 保留逻辑**

`locationToDto` 增加：

```ts
...(row.multiViewAssetId != null ? { multiViewAssetId: row.multiViewAssetId } : {}),
```

PUT values 增加 `multiViewAssetId: l.multiViewAssetId ?? null`；prior 回收依次执行：

```ts
await reaper(prior.imageAssetId)
await reaper(prior.multiViewAssetId)
```

DELETE 对两个字段做同样回收。`assetIsReferenced` 的 location 查询改为：

```ts
.where(or(eq(locations.imageAssetId, assetId), eq(locations.multiViewAssetId, assetId)))
```

Agent 构造 Location 时，在保留 `imageAssetId` 后增加：

```ts
...(prior?.multiViewAssetId != null ? { multiViewAssetId: prior.multiViewAssetId } : {}),
```

- [ ] **Step 5: 重跑 Task 1 测试**

Run: Step 2 的两条命令。  
Expected: 全部 PASS，且旧场地行为不变。

---

### Task 2: 多视角 image-gen binding 与动态回填

**Files:**
- Modify: `apps/server/src/imagegen/binding.ts:19-29,52-53,114-124`
- Modify: `apps/web/src/imagegen/api.ts:24-32`
- Modify: `apps/server/test/imagegen-binding.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `locations.multiViewAssetId`。
- Produces: `{ entity: 'location'; entityId: string; field: 'imageAssetId' | 'multiViewAssetId' }`，供 Task 3 提交。

- [ ] **Step 1: 写 binding 解析与回填失败测试**

解析测试增加：

```ts
expect(parseEntityImageBinding({ entity: 'location', entityId: 'l1', field: 'multiViewAssetId' })).toEqual({
  entity: 'location', entityId: 'l1', field: 'multiViewAssetId',
})
```

导入 `locations`，创建 `insertLocation(id, imageAssetId?, multiViewAssetId?)` helper，写入 `id`、`workspaceId`、`name`、两个可选图片字段和时间戳。新增服务测试：

```ts
test('replacing a location multi-view keeps its main image and reaps only the old derived asset', async () => {
  const main = await storeAsset({ db, storage }, { workspaceId: WS, type: 'location_image', buffer: TINY_PNG, mimeType: 'image/png' })
  const old = await storeAsset({ db, storage }, { workspaceId: WS, type: 'location_image', buffer: TINY_PNG, mimeType: 'image/png' })
  await insertLocation('location_bind_multi', main.assetId, old.assetId)
  const job = await service.createJob(WS, {
    prompt: '同一场景多视角', targetAssetType: 'location_image',
    binding: { entity: 'location', entityId: 'location_bind_multi', field: 'multiViewAssetId' },
  })
  const row = (await db.select().from(locations).where(eq(locations.id, 'location_bind_multi')))[0]
  expect(row?.imageAssetId).toBe(main.assetId)
  expect(row?.multiViewAssetId).toBe(job.assetIds?.[0])
  expect((await db.select().from(assets).where(eq(assets.id, old.assetId)))[0]).toBeUndefined()
  expect((await db.select().from(assets).where(eq(assets.id, main.assetId)))[0]).toBeDefined()
})
```

- [ ] **Step 2: 运行 binding 测试并确认失败**

Run: `pnpm --filter @dreamloom/server exec vitest run test/imagegen-binding.test.ts`  
Expected: `multiViewAssetId` binding 被 `parseEntityImageBinding` 拒绝。

- [ ] **Step 3: 扩展两端类型与 server 校验**

Web 和 server 的 location 分支统一改为：

```ts
| { entity: 'location'; entityId: string; field: 'imageAssetId' | 'multiViewAssetId' }
```

server 增加 `LOCATION_FIELDS = new Set(['imageAssetId', 'multiViewAssetId'])`，校验与返回值按该集合处理，并更新错误文案列出两个合法字段。

- [ ] **Step 4: 按 binding.field 动态回填**

将 location applier 的固定更新改为：

```ts
const previous = row[binding.field]
await db.update(locations).set({ [binding.field]: assetId, updatedAt: Date.now() }).where(where)
await reaper(previous)
```

保留现有 workspace where 条件和 `entities.changed(['locations'])` 广播。

- [ ] **Step 5: 重跑 binding 与实体回归**

Run:

```bash
pnpm --filter @dreamloom/server exec vitest run test/imagegen-binding.test.ts test/imagegen-routes.test.ts test/entity-routes.test.ts
```

Expected: 全部 PASS；主图 binding 仍只更新 `imageAssetId`。

---

### Task 3: 通用卡片多视角媒体区与 LocationsView 链路

**Files:**
- Create: `apps/web/src/components/EntityMultiViewImage.tsx`
- Modify: `apps/web/src/components/EntityCardGrid.tsx:72-96,248-368,429-455`
- Modify: `apps/web/src/views/LocationsView.tsx`
- Modify: `apps/web/test/locations-view.test.tsx`

**Interfaces:**
- Consumes: Task 2 的 location binding、Task 1 的 `Location.multiViewAssetId`。
- Produces:

```ts
export type EntityCardMultiView = {
  imageUrl?: string
  onGenerate: () => void
  onDelete?: () => void
}
```

`EntityCardItem.multiView?: EntityCardMultiView`；`EntityMultiViewImage` 接收 `entityId`、`name`、`mainImageUrl`、`multiView`、`busy`。

- [ ] **Step 1: 写场地生成、切换、重抽和删除失败测试**

在 `locations-view.test.tsx` 增加与角色测试相同的 `jsonResponse`、`makeImageGenFetch`，以及 `renderLocationsWithImageGen`，provider 使用：

```ts
imageGen: { baseUrl: '/api', workspaceId: 'workspace_dreamloom', fetchFn }
```

覆盖以下独立用例：

1. 初始无主图时 `生成多视角` 不存在；上传主图后出现。首次点击不弹确认框，POST 断言：

```ts
expect(posted[0]).toMatchObject({
  mode: 'image_to_image', targetAssetType: 'location_image', refId: 'location_001',
  referenceAssetIds: ['asset_test'], size: { width: 1024, height: 1024 },
  binding: { entity: 'location', entityId: 'location_001', field: 'multiViewAssetId' },
})
expect(String(posted[0].prompt)).toContain('全景、正面、侧面、俯视')
```

2. 在 store 中同时设置 `imageAssetId: 'asset_main'` 和 `multiViewAssetId: 'asset_multi'`。断言默认图片为 `/api/assets/asset_multi`，点击 `multi-view-main-location_001` 后显示主图，再切回多视角。
3. 多视角视图点击 `重抽多视角`，取消时 POST 数为 0；再次点击并点 `确认重抽`，断言请求参考主图且 binding 写派生字段。
4. 点击 `删除多视角`，断言主字段保持 `asset_main`、派生字段为 `undefined`，图片退回 `/api/assets/asset_main`。
5. mock running job 时断言生成/重抽和删除操作不出现，沿用卡片 busy 行为。

- [ ] **Step 2: 运行 Web 测试并确认失败**

Run: `pnpm --filter @dreamloom/web exec vitest run test/locations-view.test.tsx`  
Expected: 找不到 `生成多视角`，且 Location 类型尚无派生字段的断言失败。

- [ ] **Step 3: 实现聚焦的 EntityMultiViewImage 组件**

组件使用现有 `ImageArea`、`Tabs`、`AlertDialog`、`Button`、`RefreshCw`、`Trash2` 和 `Images` 图标。核心状态与行为为：

```ts
const hasMultiView = multiView.imageUrl !== undefined
const [view, setView] = useState<'main' | 'multi'>(hasMultiView ? 'multi' : 'main')
const [confirmOpen, setConfirmOpen] = useState(false)
useEffect(() => setView(hasMultiView ? 'multi' : 'main'), [hasMultiView])
const viewingMulti = view === 'multi' && hasMultiView
const imageUrl = viewingMulti ? multiView.imageUrl! : mainImageUrl
const requestGenerate = () => hasMultiView ? setConfirmOpen(true) : multiView.onGenerate()
```

`ImageArea` 使用主图 alt=`name`、多视角 alt=`${name}多视角`。已有多视角时 badge 渲染“堪景图｜多视角”Tabs，test id 分别为 `multi-view-main-${entityId}` 和 `multi-view-derived-${entityId}`。非 busy 时 actions 渲染 `生成多视角`/`重抽多视角`，仅在查看多视角且提供回调时渲染 `删除多视角`。

确认框仅在重抽路径打开，描述为“以当前堪景图重新生成多视角合成图，现有多视角图会被替换。”，action 文案 `确认重抽`，点击调用 `multiView.onGenerate()`。首次生成不经过此弹窗。

- [ ] **Step 4: 将组件接入 EntityCardGrid**

给 `EntityCardItem` 增加 `multiView?: EntityCardMultiView`。在主图存在且 `item.multiView` 存在时渲染：

```tsx
<EntityMultiViewImage
  entityId={item.id}
  name={item.name}
  mainImageUrl={item.imageUrl}
  multiView={item.multiView}
  busy={genRunning || uploadRunning}
/>
```

否则保留原 `ImageArea`。`genRunning` 继续读取 `item.gen`；LocationsView 让两条生成链共享 `refId`，因此无需第二个任务状态字段。角色 `look` 分支和三视图确认框不改。

- [ ] **Step 5: 实现 LocationsView prompt、job 和删除回调**

将 `locationPrompt` 增加默认 `multiView = false` 参数，首段按模式选择：

```ts
multiView
  ? `${location.name}场景多视角堪景图(全景、正面、侧面、俯视),保持同一场景的空间布局、建筑风格、材质、光照与关键道具一致`
  : `${location.name}场景堪景图`
```

新增 `generateMultiView(location)`：无 imageGen 或无 `imageAssetId` 时直接返回，否则提交 Task 2 binding，参考图只含主图，尺寸 1024×1024。items 在 imageGen 可用且主图存在时增加：

```ts
multiView: {
  ...(location.multiViewAssetId !== undefined
    ? { imageUrl: assetStore.url(location.multiViewAssetId) }
    : {}),
  onGenerate: () => void generateMultiView(location).catch(() => {}),
  ...(location.multiViewAssetId !== undefined
    ? { onDelete: () => deleteMultiView(location) }
    : {}),
},
```

`deleteMultiView` 重新从 store 读取当前场地，复制后 `delete next.multiViewAssetId`，再 `upsertLocation(next)`。现有主图生成弹窗和上传逻辑不改。

- [ ] **Step 6: 运行 Web 功能与角色回归测试**

Run:

```bash
pnpm --filter @dreamloom/web exec vitest run \
  test/locations-view.test.tsx \
  test/characters-view.test.tsx \
  test/entity-card-grid.test.tsx \
  test/use-image-gen-jobs.test.tsx
```

Expected: 全部 PASS，角色三视图测试无需修改。

---

### Task 4: 全量验证与真实页面场景

**Files:**
- Verify only; 修复必须落在对应 Task 的源文件和测试中。

**Interfaces:**
- Consumes: Tasks 1–3 的完整功能。

- [ ] **Step 1: 检查迁移、格式和改动范围**

Run:

```bash
git diff --check
git status --short
```

Expected: 无 whitespace 错误；只有本计划、设计及功能相关文件。检查 migration 不包含删表、重写既有数据或额外列。

- [ ] **Step 2: 运行全量测试、lint 和 build**

Run:

```bash
pnpm test
pnpm lint
pnpm build
```

Expected: 三条命令均退出 0，无失败测试或 TypeScript 错误。

- [ ] **Step 3: 在浏览器验证完整交互**

启动 `pnpm dev`，使用应用 E2E 配置中的测试 workspace。上传一张主堪景图；若环境没有真实图片 provider，用 Playwright route 只 mock image-gen POST/轮询响应并提供测试图片资产，不 mock 实体 PUT/GET。依次验证：

1. 上传主图后出现“生成多视角”，无主图场地没有该入口。
2. 首次生成请求参数正确，成功回填后自动显示多视角。
3. “堪景图｜多视角”可来回切换，刷新页面后两图仍存在。
4. 重抽必须确认；删除后只保留主图。

Expected: 页面无 console error，网络请求无 4xx/5xx，刷新后字段与资产保持。若无法配置 provider 或浏览器环境，明确记录未验证项，不以单元测试代替声明真实生成已成功。

- [ ] **Step 4: 最终审查**

对照设计逐项检查：单张合成图、主图下游不变、重抽确认、删除回退、资产回收、Agent 字段保留、角色回归。确认没有将多视角图自动加入 `references.ts`、制片或视频 brief。
