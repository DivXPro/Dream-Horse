# Prop Asset Library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a workspace-scoped prop asset library with overview/list views, manual CRUD, image upload, AI image generation, persistence, and realtime refresh.

**Architecture:** Extend the existing `Prop` domain type and `EntityStore` instead of introducing a parallel state system. Add a server-owned `props` table and routes, reuse the current asset reaper and image-job binding applier, then connect a new `PropsView` and the existing `EntityEditDrawer`/`EntityCardGrid` to navigation. IndexedDB remains responsible only for the Loro workspace document; props use the same HTTP entity persistence as characters and locations.

**Tech Stack:** TypeScript, React 19, Vitest, Testing Library, Fastify, Drizzle ORM, better-sqlite3 migrations, zod, Base UI/shadcn, Tailwind v4, Playwright.

## Global Constraints

- Scope is asset-library only: no `scene_prop`, scene statistics, relation graph, multi-view generation, 3D integration, or script extraction.
- Every new table/column must retain workspace isolation; `props.workspaceId` is required.
- Database access uses the Drizzle portable subset only: no raw SQL in route code, no `.run()`, `.get()`, or `.all()`, and all queries are awaited.
- All server-side business writes remain in routes; do not copy the legacy direct-write agent entity tools.
- Reuse `@dreamloom/script-core` `Prop`, `PropSchema`, `PropId`, `createId`, and existing store/loading conventions. Do not add dependencies.
- `category` is optional free text. Empty name saves as `未命名道具`; empty category/description remove their optional fields.
- Props are not added to the Loro document or `indexeddb-store.ts`; their reload path is HTTP `EntityStore.ready`/`refresh`.
- Existing unrelated untracked files must not be staged or committed.

---

## File Map

- `packages/script-core/src/schema.ts`: add `imageAssetId` to the existing strict prop contract.
- `packages/script-core/src/entity-store.ts`: add prop deletion and `props` refresh kind to the existing memory/HTTP store contract.
- `packages/script-core/src/storage/http-entity-store.ts`: replace cache-only props with HTTP loading/write-through and allow `prop_image` upload.
- `packages/script-core/test/http-entity-store.test.ts`: pin initial load, CRUD, refresh, and upload contract.
- `apps/server/src/db/schema.ts`: add `props` and `prop_image`.
- `apps/server/drizzle/0023_*.sql`, `apps/server/drizzle/meta/0023_snapshot.json`, `apps/server/drizzle/meta/_journal.json`: generated migration metadata; use `pnpm --filter @dreamloom/server db:generate`.
- `apps/server/src/routes/entities.ts`: prop DTO mapping and tenant-scoped GET/PUT/DELETE.
- `apps/server/src/realtime/event-bus.ts`: add `props` change kind.
- `apps/server/src/storage/reap.ts`: include prop image references in orphan checks.
- `apps/server/src/imagegen/binding.ts`: validate and apply `{entity:'prop', field:'imageAssetId'}`.
- `apps/server/test/entity-routes.test.ts`, `apps/server/test/imagegen-binding.test.ts`, `apps/server/test/asset-routes.test.ts`: server behavior and reaping coverage.
- `apps/web/src/realtime/useEntityEvents.ts`: accept `props` SSE refreshes.
- `apps/web/src/components/EntityEditDrawer.tsx`: add prop form mode without relation UI.
- `apps/web/src/views/PropsView.tsx`: own overview/list presentation and prop image workflows.
- `apps/web/src/router.ts`, `apps/web/src/components/AppShell.tsx`: route and module navigation.
- `apps/web/test/props-view.test.tsx`, `apps/web/test/entity-edit-drawer.test.tsx`, `apps/web/src/router.test.ts`, `apps/web/src/components/AppShell.test.tsx`: web unit/integration coverage.
- `apps/web/e2e/props.spec.ts`: real browser create/list/edit/reload/delete flow.

### Task 1: Complete the Core Prop Contract and HTTP Store

**Files:**
- Modify: `packages/script-core/src/schema.ts:361-368`
- Modify: `packages/script-core/src/entity-store.ts:21-94`
- Modify: `packages/script-core/src/storage/http-entity-store.ts:9-286`
- Test: `packages/script-core/test/http-entity-store.test.ts`

**Interfaces:**
- Consumes: existing `Prop`, `PropSchema`, `createHttpEntityStore`, `writeThrough`, `replaceMap`.
- Produces: `Prop.imageAssetId?: string`; `EntityStore.deleteProp(id: PropId): void`; `EntityRefreshKind` includes `'props'`; HTTP `GET/PUT/DELETE /props`; `AssetStore.upload(file, 'prop_image')`.

- [ ] **Step 1: Write failing HTTP store tests**

Add a response-router fixture whose `GET /props` initially returns:

```ts
const pocketWatch = {
  id: 'prop_watch', name: '旧怀表', category: '随身物品',
  description: '停在十一点', imageAssetId: 'asset_watch', createdAt: 1000,
}
```

Add tests equivalent to:

```ts
test('loads, upserts, refreshes and deletes props through HTTP', async () => {
  const store = createHttpEntityStore('/api', 'w1', fetchFn)
  await store.ready
  expect(store.getProps()).toEqual([pocketWatch])
  store.upsertProp({ ...pocketWatch, category: '关键道具' })
  expect(store.getProp('prop_watch')?.category).toBe('关键道具')
  await vi.waitFor(() => expect(requests).toContainEqual(expect.objectContaining({
    method: 'PUT', url: '/api/workspaces/w1/props/prop_watch',
  })))
  serverProps = []
  await store.refresh(['props'])
  expect(store.getProps()).toEqual([])
  store.upsertProp(pocketWatch)
  store.deleteProp('prop_watch')
  await vi.waitFor(() => expect(requests).toContainEqual(expect.objectContaining({
    method: 'DELETE', url: '/api/workspaces/w1/props/prop_watch',
  })))
})

test('memory store deletes a prop and notifies once', () => {
  const store = createMemoryEntityStore({ props: { prop_watch: pocketWatch } })
  const listener = vi.fn()
  store.subscribe(listener)
  store.deleteProp('prop_watch')
  expect(store.getProps()).toEqual([])
  expect(listener).toHaveBeenCalledTimes(1)
  store.deleteProp('prop_watch')
  expect(listener).toHaveBeenCalledTimes(1)
})
```

Extend the existing upload type test to call `assetStore.upload(file, 'prop_image')` and expect query `type=prop_image`.

- [ ] **Step 2: Run the focused tests and confirm failure**

Run: `npx vitest run --project script-core packages/script-core/test/http-entity-store.test.ts`
Expected: FAIL because `deleteProp` is absent, props are cache-only, and `prop_image` is rejected by TypeScript.

- [ ] **Step 3: Implement the minimal core/store changes**

Make `PropSchema` strict and add the image field:

```ts
export const PropSchema = z.object({
  id: PropIdSchema,
  name: z.string(),
  description: z.string().optional(),
  category: z.string().optional(),
  imageAssetId: z.string().optional(),
  createdAt: z.number(),
}).strict()
```

Add `'props'` to `EntityRefreshKind`, `deleteProp(id: PropId): void` to `EntityStore`, and memory implementation:

```ts
deleteProp: (id) => { if (props.delete(id)) notify() },
```

In the HTTP store add `type PropListDto = { props: Prop[] }`, add the loader, and replace the cache-only methods:

```ts
props: async () => {
  const dto = await getJson<PropListDto>('/props')
  replaceMap(props, dto.props)
},
// inside returned EntityStore:
upsertProp: (prop) =>
  writeThrough(props, prop.id, prop, () =>
    send('PUT', `/props/${encodeURIComponent(prop.id)}`, prop),
  ),
deleteProp: (id) =>
  writeThrough(props, id, undefined, () =>
    send('DELETE', `/props/${encodeURIComponent(id)}`),
  ),
```

Remove comments saying props have no server route. Extend `AssetStore.upload`’s union with `'prop_image'`.

- [ ] **Step 4: Run core tests and typecheck**

Run: `npx vitest run --project script-core packages/script-core/test/http-entity-store.test.ts && pnpm --filter @dreamloom/script-core lint`
Expected: PASS and exit 0.

- [ ] **Step 5: Commit**

```bash
git add packages/script-core/src/schema.ts packages/script-core/src/entity-store.ts packages/script-core/src/storage/http-entity-store.ts packages/script-core/test/http-entity-store.test.ts
git commit -m "feat(core): persist props through entity store"
```

### Task 2: Add the Props Table, Migration, and Tenant-Safe Routes

**Files:**
- Modify: `apps/server/src/db/schema.ts:49-118`
- Modify: `apps/server/src/routes/entities.ts:1-407`
- Modify: `apps/server/src/realtime/event-bus.ts:13-20`
- Create: generated `apps/server/drizzle/0023_*.sql` and `apps/server/drizzle/meta/0023_snapshot.json`
- Modify: `apps/server/drizzle/meta/_journal.json`
- Test: `apps/server/test/entity-routes.test.ts`

**Interfaces:**
- Consumes: Task 1 `PropSchema` and `Prop.imageAssetId`.
- Produces: `GET /api/workspaces/:workspaceId/props` returns `{props: Prop[]}`; PUT/DELETE return 204; writes publish `entities.changed` with `['props']`.

- [ ] **Step 1: Write failing route tests**

Add `props` to `registerTestWorkspaces` where needed and define:

```ts
const prop = {
  id: 'prop_1', name: '旧怀表', category: '随身物品',
  description: '停在十一点', imageAssetId: 'asset_prop', createdAt: 5000,
}
```

Cover round-trip/order, strict validation, workspace isolation, deletion, and event publication:

```ts
test('prop routes round-trip and reject unknown keys', async () => {
  expect((await app.inject({ method: 'PUT', url: '/api/workspaces/w1/props/prop_1', payload: prop })).statusCode).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/props' })
  expect(res.json()).toEqual({ props: [prop] })
  const bad = await app.inject({ method: 'PUT', url: '/api/workspaces/w1/props/prop_bad', payload: { ...prop, id: 'prop_bad', bogus: true } })
  expect(bad.statusCode).toBe(400)
  expect(bad.json().error.code).toBe('INVALID_BODY')
  const events: string[][] = []
  const unsubscribe = app.events.subscribe('w1', (event) => events.push(event.kinds))
  await app.inject({ method: 'DELETE', url: '/api/workspaces/w1/props/prop_1' })
  unsubscribe()
  expect(events).toContainEqual(['props'])
  expect((await app.inject({ method: 'GET', url: '/api/workspaces/w1/props' })).json()).toEqual({ props: [] })
})
```

For isolation, create the same id in `w-iso`, attempt a PUT from `w-other`, assert 404, and assert the original row is unchanged. Use the world-setting `setWhere` upsert pattern to prevent primary-key takeover.

- [ ] **Step 2: Run tests and confirm missing-table/route failure**

Run: `npx vitest run apps/server/test/entity-routes.test.ts`
Expected: FAIL on `/props` 404 and absent table.

- [ ] **Step 3: Add schema and generate migration**

Add:

```ts
export const props = sqliteTable('props', {
  id: text('id').primaryKey(),
  workspaceId: text('workspaceId').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  category: text('category'),
  imageAssetId: text('imageAssetId'),
  createdAt: integer('createdAt').notNull(),
  updatedAt: integer('updatedAt').notNull(),
})
```

Add `'prop_image'` to `assets.type` and `'props'` to `EntityChangeKind`. Generate, do not hand-number:

Run: `pnpm --filter @dreamloom/server db:generate`
Expected: migration `0023_*.sql` creates `props`; asset enum is TypeScript-only and needs no ALTER.

- [ ] **Step 4: Implement DTO and routes**

Import `PropSchema`, `Prop`, and `props`. Add `propToDto` with conditional optional fields. Register routes alongside characters/locations:

```ts
app.get('/api/workspaces/:workspaceId/props', async (request) => {
  const { workspaceId } = request.params as { workspaceId: string }
  const rows = await db.select().from(props)
    .where(eq(props.workspaceId, workspaceId)).orderBy(asc(props.createdAt))
  return { props: rows.map(propToDto) }
})

app.put('/api/workspaces/:workspaceId/props/:id', async (request, reply) => {
  const { workspaceId, id } = request.params as { workspaceId: string; id: string }
  const parsed = PropSchema.safeParse(request.body)
  if (!parsed.success) return invalidBody(reply, 'invalid prop body')
  const p = parsed.data
  const prior = (await db.select().from(props).where(and(eq(props.id, id), eq(props.workspaceId, workspaceId))))[0]
  const values = { id, workspaceId, name: p.name, category: p.category ?? null,
    description: p.description ?? null, imageAssetId: p.imageAssetId ?? null,
    createdAt: p.createdAt, updatedAt: Date.now() }
  const written = await db.insert(props).values(values).onConflictDoUpdate({
    target: props.id, set: values, setWhere: eq(props.workspaceId, workspaceId),
  }).returning({ id: props.id })
  if (written.length === 0) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'prop not found' } })
  if (prior) await reaper(prior.imageAssetId)
  publishChanged(request, ['props'])
  return reply.code(204).send()
})
```

DELETE selects the prior tenant-scoped row, deletes with the same tenant predicate, reaps `prior.imageAssetId`, publishes `['props']`, and returns 204.

- [ ] **Step 5: Run server route tests and typecheck**

Run: `npx vitest run apps/server/test/entity-routes.test.ts && pnpm --filter @dreamloom/server lint`
Expected: PASS and exit 0.

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/db/schema.ts apps/server/src/routes/entities.ts apps/server/src/realtime/event-bus.ts apps/server/drizzle apps/server/test/entity-routes.test.ts
git commit -m "feat(server): add workspace prop routes"
```

### Task 3: Reap Prop Assets and Apply Prop Image Bindings

**Files:**
- Modify: `apps/server/src/storage/reap.ts`
- Modify: `apps/server/src/imagegen/binding.ts`
- Test: `apps/server/test/entity-routes.test.ts`
- Test: `apps/server/test/imagegen-binding.test.ts`
- Test: `apps/server/test/asset-routes.test.ts`

**Interfaces:**
- Consumes: Task 2 `props` table and routes.
- Produces: `EntityImageBinding` prop variant; `parseEntityImageBinding` accepts it; successful jobs update only the bound workspace’s prop; upload accepts `type=prop_image`.

- [ ] **Step 1: Write failing reaping and binding tests**

Seed `prop_image` assets using the existing `seedAsset` helper (expand its type union), create a prop with `reap_prop_a`, replace it with `reap_prop_b`, then assert A’s DB row and object disappear while B remains. Delete the prop and assert B is reaped. Add a shared-asset test with two props so the first removal keeps the asset and the last removal reaps it.

Add binding tests:

```ts
expect(parseEntityImageBinding({ entity: 'prop', entityId: 'prop_1', field: 'imageAssetId' }))
  .toEqual({ entity: 'prop', entityId: 'prop_1', field: 'imageAssetId' })
expect(() => parseEntityImageBinding({ entity: 'prop', entityId: 'prop_1', field: 'multiViewAssetId' }))
  .toThrow()
```

Through the existing finalize-job fixture, complete a job bound to `prop_1`, assert its `imageAssetId` is the generated asset and `['props']` was published. Repeat against a deleted prop and assert no row is recreated. Add an asset route test posting `?type=prop_image`, expecting 201 and the same type in the asset row/response.

- [ ] **Step 2: Run focused tests and confirm failure**

Run: `npx vitest run apps/server/test/imagegen-binding.test.ts apps/server/test/entity-routes.test.ts apps/server/test/asset-routes.test.ts`
Expected: FAIL on unsupported binding/type and premature or missing prop reaping.

- [ ] **Step 3: Implement orphan checks and binding**

In `storage/reap.ts`, mirror the location reference queries for `props.imageAssetId`; keep all existing character/location/production references. An asset is orphaned only when no supported table references it.

In `imagegen/binding.ts` add:

```ts
| { entity: 'prop'; entityId: string; field: 'imageAssetId' }
```

Accept only that field in the parser. In the applier, before the location fallback, handle `binding.entity === 'prop'` using tenant-scoped select/update, reap the previous image, and publish `['props']`. Update the parser error text to include the exact prop shape. Do not make location the fallback for arbitrary variants.

- [ ] **Step 4: Run focused tests and full server typecheck**

Run: `npx vitest run apps/server/test/imagegen-binding.test.ts apps/server/test/entity-routes.test.ts apps/server/test/asset-routes.test.ts && pnpm --filter @dreamloom/server lint`
Expected: PASS and exit 0.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/storage/reap.ts apps/server/src/imagegen/binding.ts apps/server/test/imagegen-binding.test.ts apps/server/test/entity-routes.test.ts apps/server/test/asset-routes.test.ts
git commit -m "feat(server): support prop image assets"
```

### Task 4: Add Prop Editing and Realtime Refresh

**Files:**
- Modify: `apps/web/src/realtime/useEntityEvents.ts:10-17`
- Modify: `apps/web/src/components/EntityEditDrawer.tsx`
- Test: `apps/web/test/entity-edit-drawer.test.tsx`
- Test: existing `apps/web/test/boot.test.ts` or focused realtime test file if already present

**Interfaces:**
- Consumes: Task 1 prop store methods and Task 2 SSE kind.
- Produces: `<EntityEditDrawer kind="prop" ...>` with name/category/description and no relation editor; `props` events trigger `entityStore.refresh(['props'])`.

- [ ] **Step 1: Write failing drawer and event tests**

Add a prop test using `renderWithRuntime`:

```tsx
renderWithRuntime(
  <EntityEditDrawer kind="prop" entityId="prop_1" open onOpenChange={onOpenChange} />,
)
expect(screen.getByLabelText('道具名称')).toHaveValue('旧怀表')
expect(screen.getByLabelText('道具分类')).toHaveValue('随身物品')
expect(screen.queryByText('关系')).not.toBeInTheDocument()
fireEvent.change(screen.getByLabelText('道具分类'), { target: { value: '关键道具' } })
fireEvent.change(screen.getByLabelText('道具描述'), { target: { value: '' } })
fireEvent.click(screen.getByRole('button', { name: '保存' }))
expect(runtime.entityStore.getProp('prop_1')).toMatchObject({ category: '关键道具' })
expect(runtime.entityStore.getProp('prop_1')?.description).toBeUndefined()
```

Also test `isNew`: no entity before save, blank name becomes `未命名道具`, and deleting an existing prop requires confirmation. In the SSE test, send `{type:'entities.changed', kinds:['props']}`, advance the existing 300ms debounce, and expect `refresh` with `['props']`.

- [ ] **Step 2: Run tests and confirm failure**

Run: `npx vitest run apps/web/test/entity-edit-drawer.test.tsx apps/web/test/boot.test.ts`
Expected: FAIL because prop kind and SSE kind are unsupported.

- [ ] **Step 3: Implement prop drawer mode**

Add `'prop'` to the drawer kind, import `Prop`/`PropId`, and extend config:

```ts
prop: {
  title: '编辑道具', subtitle: '修改道具信息和描述', nameLabel: '道具名称',
  bioLabel: '道具描述', hasColor: false, hasProfile: false, hasGroup: false,
  statsHeading: '关联统计', relationTargetLabel: '', deleteWithScenes: () => '',
  deletePlain: '确定删除该道具吗？此操作不可撤销。', widthClass: 'sm:max-w-md',
}
```

Add a `category` form state and render a labeled `Input id="entity-category-input"` only for props. Use `newIdRef` initialized with `createId('prop')` for that kind. Resolve/save/delete prop separately; preserve existing `imageAssetId` through object spread, trim text, and delete empty optional fields. Hide the entire relation Card when `kind === 'prop'`; do not compute scene stats for props. Change new titles to include `道具`. Add `'props'` to `KNOWN_KINDS`.

- [ ] **Step 4: Run drawer/event tests and web typecheck**

Run: `npx vitest run apps/web/test/entity-edit-drawer.test.tsx apps/web/test/boot.test.ts && pnpm --filter @dreamloom/web lint`
Expected: PASS and exit 0. Typecheck may still require later route/view additions only if this task touched them; do not defer drawer errors.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/realtime/useEntityEvents.ts apps/web/src/components/EntityEditDrawer.tsx apps/web/test/entity-edit-drawer.test.tsx apps/web/test/boot.test.ts
git commit -m "feat(web): add prop editing and refresh"
```

### Task 5: Build the Prop Overview and List Views

**Files:**
- Create: `apps/web/src/views/PropsView.tsx`
- Test: `apps/web/test/props-view.test.tsx`

**Interfaces:**
- Consumes: `EntityStore.getProps/getProp/upsertProp`, `AssetStore.upload/url`, `useImageGenJobs`, `EntityCardGrid`, `EntityEditDrawer`, `ImageGenDialog`.
- Produces: default-export-free `PropsView()` used by `AppShell`; image jobs use `targetAssetType:'prop_image'`, `refId:prop.id`, and the Task 3 binding.

- [ ] **Step 1: Write failing view tests**

Seed a memory store with two props, one with `imageAssetId:'asset_watch'`. Test:

```tsx
const { runtime } = renderWithRuntime(<PropsView />)
expect(await screen.findByTestId('props-view')).toBeInTheDocument()
expect(screen.getByText('旧怀表')).toBeInTheDocument()
expect(screen.getByText('随身物品')).toBeInTheDocument()
expect(screen.getByRole('img', { name: '旧怀表' })).toHaveAttribute('src', '/api/assets/asset_watch')
fireEvent.click(screen.getByRole('tab', { name: '道具清单' }))
expect(screen.getByRole('table')).toBeInTheDocument()
expect(screen.getAllByText('旧怀表')).not.toHaveLength(0)
```

Add separate tests for: new prop save; list edit action opens the same drawer; delete confirmation removes both card and row after returning to overview; upload calls `assetStore.upload(file, 'prop_image')` and writes `imageAssetId`; generation opens `ImageGenDialog` with a prompt containing name/category/description and submits:

```ts
expect(posted[0]).toMatchObject({
  targetAssetType: 'prop_image', refId: 'prop_watch',
  binding: { entity: 'prop', entityId: 'prop_watch', field: 'imageAssetId' },
  size: { width: 1024, height: 1024 },
})
```

- [ ] **Step 2: Run the new test and confirm failure**

Run: `npx vitest run apps/web/test/props-view.test.tsx`
Expected: FAIL because `PropsView` does not exist.

- [ ] **Step 3: Implement `PropsView`**

Follow `LocationsView` subscriptions: subscribe to `entityStore`, derive `props` from `getProps()` with a version counter, and map to `EntityCardItem` with `meta: prop.category || '未分类'`, description fallback, dashed image placeholder, image URL, and `gen.stateForRef(prop.id)`. Use `Package` and `List` icons from existing `lucide-react`.

Use a page shell matching Locations: header with `道具 {count}`, centered TabsList (`总览`, `道具清单`), right-aligned `新建道具`. The overview uses `EntityCardGrid`; list uses semantic `<table>` with thumbnail, name, category (`未分类`), truncated description (`暂无描述…`), and an accessible `编辑${prop.name}` button. Empty list shows `暂无道具，点击新建道具开始整理`。

Use local `editingId`, `creating`, and `genTargetId` state exactly like the character create/edit flow. Upload:

```ts
const { assetId } = await assetStore.upload(file, 'prop_image')
const current = entityStore.getProp(item.id as PropId)
if (current) entityStore.upsertProp({ ...current, imageAssetId: assetId })
```

Default prompt:

```ts
const propPrompt = (prop: Prop) => [
  `${prop.name}道具设定图,单个道具完整展示,纯色背景`,
  prop.category ? `分类:${prop.category}` : undefined,
  prop.description || undefined,
].filter((part) => part !== undefined).join(',')
```

Submit through `imageGenJobs.createJob` with the binding shown in Step 1. Keep generation controls absent when `imageGen` is undefined.

- [ ] **Step 4: Run view and drawer tests**

Run: `npx vitest run apps/web/test/props-view.test.tsx apps/web/test/entity-edit-drawer.test.tsx && pnpm --filter @dreamloom/web lint`
Expected: PASS and exit 0.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/views/PropsView.tsx apps/web/test/props-view.test.tsx
git commit -m "feat(web): add prop overview and list"
```

### Task 6: Connect Routing and Workspace Navigation

**Files:**
- Modify: `apps/web/src/router.ts`
- Modify: `apps/web/src/components/AppShell.tsx`
- Test: `apps/web/src/router.test.ts`
- Test: `apps/web/src/components/AppShell.test.tsx`

**Interfaces:**
- Consumes: Task 5 `PropsView`.
- Produces: `AppRoute {name:'props'; workspaceId?:string}`; hash `#/scripts/:workspaceId/props`; `navigate({name:'props'})` preserves workspace; live prop count in module navigation.

- [ ] **Step 1: Write failing route/navigation tests**

Add table cases mirroring locations:

```ts
expect(parseHashForTest('#/scripts/w1/props')).toEqual({ name: 'props', workspaceId: 'w1' })
expect(buildHashForTest({ name: 'props', workspaceId: 'w1' })).toBe('#/scripts/w1/props')
```

Use the existing exported/tested route helpers rather than adding test-only exports. In AppShell tests, seed/upsert two props, render, expect a navigation button `道具` with count `2`, click it, and assert the props view and current-page marker appear. Upsert/delete one prop and expect the count to update without remounting.

- [ ] **Step 2: Run tests and confirm failure**

Run: `npx vitest run apps/web/src/router.test.ts apps/web/src/components/AppShell.test.tsx`
Expected: FAIL because props route/module are unknown.

- [ ] **Step 3: Implement route and shell**

Add the route union member, add `'props'` to `WORKSPACE_ROUTE_NAMES`, parse `rest === 'props'`, add `case 'props'` to `buildHash`, import `Package` icon and `PropsView`, insert `{route:{name:'props'}, label:'道具', icon:Package}` immediately after locations, and add `propCount` via `useSyncExternalStore`. Extend count selection and render `{route.name === 'props' && <PropsView />}`.

- [ ] **Step 4: Run navigation tests and all directly affected web tests**

Run: `npx vitest run apps/web/src/router.test.ts apps/web/src/components/AppShell.test.tsx apps/web/test/props-view.test.tsx apps/web/test/entity-edit-drawer.test.tsx && pnpm --filter @dreamloom/web lint`
Expected: PASS and exit 0.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/router.ts apps/web/src/components/AppShell.tsx apps/web/src/router.test.ts apps/web/src/components/AppShell.test.tsx
git commit -m "feat(web): navigate to prop library"
```

### Task 7: Verify the Real Browser Workflow and Full Regression Suite

**Files:**
- Create: `apps/web/e2e/props.spec.ts`
- Modify only if required by existing test conventions: `playwright.app.config.ts`

**Interfaces:**
- Consumes: complete app/server implementation from Tasks 1–6.
- Produces: repeatable end-to-end coverage against real HTTP persistence; no real paid image-provider call.

- [ ] **Step 1: Add the browser test**

Follow `apps/web/e2e/entity-grid.spec.ts` and `app-flow.spec.ts` selectors and setup. Use a fresh workspace created through the existing UI/helper. Test the actual flow:

```ts
await page.getByRole('button', { name: /道具/ }).click()
await page.getByRole('button', { name: '新建道具' }).click()
await page.getByLabel('道具名称').fill('旧怀表')
await page.getByLabel('道具分类').fill('关键道具')
await page.getByLabel('道具描述').fill('停在十一点')
await page.getByRole('button', { name: '保存' }).click()
await expect(page.getByTestId('props-view')).toContainText('旧怀表')
await page.getByRole('tab', { name: '道具清单' }).click()
await expect(page.getByRole('table')).toContainText('停在十一点')
await page.reload()
await expect(page.getByRole('table')).toContainText('旧怀表')
```

Continue by editing category to `随身物品`, reload and assert persistence, then delete through the drawer confirmation and assert both store-backed views show empty state. If test fixtures already provide an image upload helper, add a PNG upload assertion against `/api/workspaces/.../assets/...`; otherwise keep upload covered by Task 5 rather than introducing a new fixture framework.

- [ ] **Step 2: Run the real E2E test**

Run: `pnpm test:e2e:app --grep "道具|prop"`
Expected: PASS. This command intentionally resets `/tmp/dreamloom-e2e-data`, matching the project script; do not replace it with a mock-only run.

- [ ] **Step 3: Run all standard verification**

Run separately so failures remain attributable:

```bash
pnpm test
pnpm lint
pnpm build
```

Expected: all exit 0. If an unrelated pre-existing test fails, rerun its exact file on the base revision only if needed to establish provenance; do not weaken or delete the test.

- [ ] **Step 4: Check final diff and scope**

Run: `git status --short && git diff --check && git diff --stat HEAD~6..HEAD`
Expected: no whitespace errors; only planned prop files are committed; unrelated untracked files remain untouched. Confirm no `scene_prop`, relation graph, or 3D changes were introduced.

- [ ] **Step 5: Commit the E2E coverage**

```bash
git add apps/web/e2e/props.spec.ts
git commit -m "test(web): cover prop asset workflow"
```

- [ ] **Step 6: Report verification honestly**

Report the exact passing commands and the implemented user flow. State that external image-provider generation was not exercised unless real configured generation was actually run; route/binding tests only prove the internal generation workflow.
