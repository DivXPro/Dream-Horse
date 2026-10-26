# Entity List Views Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the location relation-graph tab with a location list and share one list component between location and prop views.

**Architecture:** Add a presentational `EntityListTable` that receives normalized rows and an edit callback. `LocationsView` and `PropsView` retain their store subscriptions and map their own entities into rows; no API, schema, relation data, or persistence changes are needed.

**Tech Stack:** TypeScript, React 19, Tailwind v4, lucide-react, Vitest, Testing Library, Playwright.

## Global Constraints

- Location and prop second tabs are lists; the character relation graph remains unchanged.
- Do not delete location relations from stores, APIs, or drawers; only remove the location-page graph presentation.
- List fields are image/name/group-or-category/description/edit. Empty group is `未分组`; empty prop category is `未分类`.
- Reuse existing image URLs, empty descriptions, drawers, and realtime data. No new upload/generation/delete controls in lists.
- Do not add dependencies or touch unrelated dirty files in the main worktree.

---

### Task 1: Shared Entity List Table and Prop Migration

**Files:**
- Create: `apps/web/src/components/EntityListTable.tsx`
- Create: `apps/web/test/entity-list-table.test.tsx`
- Modify: `apps/web/src/views/PropsView.tsx:156-203`
- Test: `apps/web/test/props-view.test.tsx`

**Interfaces:**
- Produces: `EntityListRow {id:string; name:string; classification:string; description:string; imageUrl?:string}` and `EntityListTable({rows, classificationLabel, emptyIcon: LucideIcon, onEdit})`.

- [ ] **Step 1: Write failing shared-component tests**

```tsx
const rows: EntityListRow[] = [{ id: 'prop_1', name: '旧怀表', classification: '关键道具', description: '停在十一点', imageUrl: '/asset/1' }]
render(<EntityListTable rows={rows} classificationLabel="分类" emptyIcon={Package} onEdit={onEdit} />)
expect(screen.getByRole('columnheader', { name: '分类' })).toBeInTheDocument()
expect(screen.getByRole('img', { name: '旧怀表' })).toHaveAttribute('src', '/asset/1')
fireEvent.click(screen.getByRole('button', { name: '编辑旧怀表' }))
expect(onEdit).toHaveBeenCalledWith('prop_1')
```

Add a no-image row and assert its icon placeholder exists and no image is rendered. Run from `apps/web`: `npx vitest run test/entity-list-table.test.tsx`; expect module-not-found FAIL.

- [ ] **Step 2: Implement the presentational table**

Move the existing semantic prop table markup into `EntityListTable`. Keep `w-full text-sm`, existing header/cell classes, `size-10` thumbnail/placeholder, truncated description, and outline xs edit button. Use the passed `emptyIcon` for no-image rows and `onEdit(row.id)` for actions. Export `EntityListRow` and `EntityListTable`; accept `emptyIcon: LucideIcon` from `lucide-react`.

- [ ] **Step 3: Migrate PropsView to the shared component**

Replace its inline `<table>` with:

```tsx
<EntityListTable
  rows={props.map((prop) => ({
    id: prop.id,
    name: prop.name,
    classification: prop.category || '未分类',
    description: prop.description || DESCRIPTION_FALLBACK,
    ...(prop.imageAssetId ? { imageUrl: assetStore.url(prop.imageAssetId) } : {}),
  }))}
  classificationLabel="分类"
  emptyIcon={Package}
  onEdit={setEditingId}
/>
```

Remove no-longer-used table markup only; keep the prop empty state, cards, upload, generation, and drawer unchanged. Run `npx vitest run test/entity-list-table.test.tsx test/props-view.test.tsx` from `apps/web`; expect PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/components/EntityListTable.tsx apps/web/test/entity-list-table.test.tsx apps/web/src/views/PropsView.tsx apps/web/test/props-view.test.tsx
git commit -m "refactor(web): share entity list table"
```

### Task 2: Replace Location Graph Tab and Verify Both Views

**Files:**
- Modify: `apps/web/src/views/LocationsView.tsx`
- Modify: `apps/web/test/locations-view.test.tsx`
- Create: `apps/web/e2e/entity-list-views.spec.ts`

**Interfaces:**
- Consumes: Task 1 `EntityListTable` and `EntityListRow`.
- Produces: location `list` tab named `场地清单`; location relation graph no longer rendered in this view.

- [ ] **Step 1: Replace location graph tests with list tests**

Remove the location-page graph test. Add a test that clicks `getByRole('tab', {name:'场地清单'})`, asserts a table contains existing location names/descriptions and `未分组` for an ungrouped fixture, then clicks `编辑<名称>` and expects `EntityEditDrawer` with the matching `场地名称`. Assert `queryByRole('tab', {name:'关系图谱'})` is null. Keep character graph tests untouched.

Run from `apps/web`: `npx vitest run test/locations-view.test.tsx`; expect FAIL because the current second tab is `关系图谱`.

- [ ] **Step 2: Implement the location list tab**

In `LocationsView`, replace `Atom` with `List` in imports and remove `RelationGraph` plus `graphNodes`/`graphEdges` memos. Change the second trigger to `value="list"` with `List` icon and text `场地清单`. Render:

```tsx
<EntityListTable
  rows={locations.map((location) => ({
    id: location.id,
    name: location.name,
    classification: location.groupName || '未分组',
    description: location.description || DESCRIPTION_FALLBACK,
    ...(location.imageAssetId ? { imageUrl: assetStore.url(location.imageAssetId) } : {}),
  }))}
  classificationLabel="分组"
  emptyIcon={MapPin}
  onEdit={setEditingId}
/>
```

Preserve overview, generation, multi-view, upload, drawer, and store data. Add an empty-list hint `暂无场地，点击新建场地开始整理` when there are no locations. Update the view’s stale top comment so it describes the list instead of the graph.

- [ ] **Step 3: Add real-browser coverage**

Using existing app E2E conventions and a fresh/reset app, create a location through the real UI, open `场地清单`, assert its table row and edit action; open the props page and assert `道具清单` displays a table. Do not test paid generation. Save as `apps/web/e2e/entity-list-views.spec.ts` with test title containing `实体清单`.

- [ ] **Step 4: Run focused and standard verification**

From `apps/web`, run `npx vitest run test/entity-list-table.test.tsx test/locations-view.test.tsx test/props-view.test.tsx test/characters-view.test.tsx`. From root run `pnpm test:e2e:app --grep "实体清单|道具主流"`, then `pnpm test`, `pnpm lint`, and `pnpm build`. Expect all exit 0; do not weaken unrelated tests.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/views/LocationsView.tsx apps/web/test/locations-view.test.tsx apps/web/e2e/entity-list-views.spec.ts
git commit -m "feat(web): replace location graph with list"
```
