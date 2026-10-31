# 角色 / 场地总览按剧集筛选 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在角色总览、场地总览/清单页头提供「按剧集筛选」，只显示所选剧集实际出场的角色/场地，统计徽章保持全剧口径。

**Architecture:** 新增受控 `EpisodeFilter`（shadcn/Base UI Select）组件；两个视图各自持有筛选状态，用 `computeWorkspaceEntityStats` 中带 `episodeId` 的 `scenes` 引用做纯派生过滤，不触碰 schema、服务端或统计口径。

**Tech Stack:** React 19、TypeScript、Base UI Select（`@/components/ui/select`）、Tailwind v4、Vitest + Testing Library、pnpm workspace。

## Global Constraints

- 包管理器 `pnpm@10`；测试用 `npx vitest run <file>`；Web 类型检查用 `pnpm --filter @dreamloom/web lint`（即 `tsc --noEmit`）。
- 不新增依赖、不改 `packages/script-core` 的 schema/统计 API、不改服务端。
- 统计徽章保持全剧汇总口径；筛选只影响列表（卡片 / 清单行）。
- 道具不参与本次筛选。
- 组件遵循 shadcn `base-nova` + `@base-ui/react`；不新增裸 DOM 包装。
- 新 UI 文案为中文；筛选器无障碍名为「按剧集筛选」。
- 工作区当前有其他未提交改动：**提交时只能用 `git commit --only <本次改动的文件>`**，绝不能用 `git add -A` / `git commit -a`。

---

### Task 1: EpisodeFilter 共享组件

**Files:**
- Create: `apps/web/src/components/EpisodeFilter.tsx`
- Test: `apps/web/test/episode-filter.test.tsx`

**Interfaces:**
- Consumes: `@/components/ui/select` 的 `Select` / `SelectTrigger` / `SelectContent` / `SelectItem`；`EpisodeId` 类型。
- Produces:
  - `export const ALL_EPISODES = 'all'`
  - `export type EpisodeFilterValue = EpisodeId | typeof ALL_EPISODES`
  - `export type EpisodeFilterOption = { id: EpisodeId; title: string }`
  - `export function EpisodeFilter(props: { episodes: readonly EpisodeFilterOption[]; value: EpisodeFilterValue; onValueChange: (value: EpisodeFilterValue) => void }): ReactElement | null`

- [ ] **Step 1: 写失败测试**

创建 `apps/web/test/episode-filter.test.tsx`：

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { EpisodeId } from '@dreamloom/script-core'
import {
  ALL_EPISODES,
  EpisodeFilter,
  type EpisodeFilterOption,
} from '../src/components/EpisodeFilter.js'

const EPISODES: EpisodeFilterOption[] = [
  { id: 'episode_001' as EpisodeId, title: '暗河' },
  { id: 'episode_002' as EpisodeId, title: '归途' },
]

test('默认展示全部剧集并列出各集选项', async () => {
  render(<EpisodeFilter episodes={EPISODES} value={ALL_EPISODES} onValueChange={() => {}} />)

  const trigger = screen.getByRole('combobox', { name: '按剧集筛选' })
  expect(trigger).toHaveTextContent('全部剧集')

  fireEvent.click(trigger)
  expect(await screen.findByRole('option', { name: '全部剧集' })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: '暗河' })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: '归途' })).toBeInTheDocument()
})

test('选中某集时回调集 id，并展示当前集标题', async () => {
  const onValueChange = vi.fn()
  render(
    <EpisodeFilter
      episodes={EPISODES}
      value={'episode_002' as EpisodeId}
      onValueChange={onValueChange}
    />,
  )

  expect(screen.getByRole('combobox', { name: '按剧集筛选' })).toHaveTextContent('归途')

  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const option = await screen.findByRole('option', { name: '暗河' })
  fireEvent.mouseMove(option)
  fireEvent.click(option)

  expect(onValueChange).toHaveBeenCalledWith('episode_001')
})

test('没有剧集时不渲染筛选器', () => {
  const { container } = render(
    <EpisodeFilter episodes={[]} value={ALL_EPISODES} onValueChange={() => {}} />,
  )
  expect(container).toBeEmptyDOMElement()
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run apps/web/test/episode-filter.test.tsx`
Expected: FAIL — 无法解析 `../src/components/EpisodeFilter.js`（模块不存在）。

- [ ] **Step 3: 写最小实现**

创建 `apps/web/src/components/EpisodeFilter.tsx`：

```tsx
import { Clapperboard } from 'lucide-react'
import type { EpisodeId } from '@dreamloom/script-core'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'

/** 「全部剧集」哨兵值，与 ProductionView 的预设哨兵写法一致。 */
export const ALL_EPISODES = 'all' as const
export type EpisodeFilterValue = EpisodeId | typeof ALL_EPISODES
export type EpisodeFilterOption = { id: EpisodeId; title: string }

/**
 * 实体总览的剧集筛选器：受控 Select，选项为「全部剧集」+ 各集标题。
 * 无剧集时不渲染（会话不变量至少一集，这里只做防御）。
 */
export function EpisodeFilter({
  episodes,
  value,
  onValueChange,
}: {
  episodes: readonly EpisodeFilterOption[]
  value: EpisodeFilterValue
  onValueChange: (value: EpisodeFilterValue) => void
}) {
  if (episodes.length === 0) return null

  const selectedTitle =
    value === ALL_EPISODES
      ? '全部剧集'
      : (episodes.find((episode) => episode.id === value)?.title ?? '全部剧集')

  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (next === null) return
        onValueChange(next as EpisodeFilterValue)
      }}
    >
      <SelectTrigger size="sm" aria-label="按剧集筛选" className="w-32">
        <Clapperboard className="size-3.5 text-muted-foreground" />
        <span className="flex flex-1 truncate text-left">{selectedTitle}</span>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectItem value={ALL_EPISODES}>全部剧集</SelectItem>
        {episodes.map((episode) => (
          <SelectItem key={episode.id} value={episode.id}>
            {episode.title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run apps/web/test/episode-filter.test.tsx`
Expected: PASS（3 tests）。

- [ ] **Step 5: 提交**

```bash
git add apps/web/src/components/EpisodeFilter.tsx apps/web/test/episode-filter.test.tsx
git commit --only apps/web/src/components/EpisodeFilter.tsx apps/web/test/episode-filter.test.tsx -m "feat(web): add episode filter component"
```

---

### Task 2: 角色总览按剧集筛选

**Files:**
- Modify: `apps/web/src/views/CharactersView.tsx`
- Test: `apps/web/test/characters-view.test.tsx`

**Interfaces:**
- Consumes: Task 1 的 `EpisodeFilter`、`ALL_EPISODES`、`EpisodeFilterValue`；`createEpisode` / `appendBlocks`（测试）。
- Produces: 无导出接口变更。

- [ ] **Step 1: 写失败测试**

在 `apps/web/test/characters-view.test.tsx` 顶部的 `@dreamloom/script-core` import 中追加 `appendBlocks, createEpisode`，并在文件末尾追加：

```tsx
/** 造一集：标题 + 若干「cue + 台词」，用于剧集筛选用例。 */
function seedEpisodeWithCues(
  runtime: ReturnType<typeof createTestRuntime>,
  title: string,
  cues: string[],
) {
  const episodeId = createEpisode(runtime.session, { title })
  const heading = runtime.session
    .getEpisodeBlocks(episodeId)
    .find((block) => block.type === 'sceneHeading')
  if (heading?.type !== 'sceneHeading') throw new Error('episode has no scene')
  const result = appendBlocks(runtime.session, runtime.entityStore, {
    sceneId: heading.sceneId,
    blocks: cues.flatMap((character) => [
      { type: 'characterCue' as const, character },
      { type: 'dialogue' as const, text: '台词' },
    ]),
  })
  expect(result.ok).toBe(true)
  return episodeId
}

test('按剧集筛选出场人物，统计徽章保持全剧口径', async () => {
  const runtime = createTestRuntime()
  // 第二集：林萧 + 老周都出场；第一集只有林萧。
  seedEpisodeWithCues(runtime, '第二集', ['林萧', '老周'])
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <CharactersView />
    </AppRuntimeContext.Provider>,
  )

  await screen.findByText('林萧')
  expect(screen.getByTestId('entity-card-character_001')).toBeInTheDocument()
  expect(screen.getByTestId('entity-card-character_002')).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: '按剧集筛选' })).toHaveTextContent('全部剧集')

  // 筛第一集：老周没有出场，被隐藏。
  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const episode1 = await screen.findByRole('option', { name: '暗河' })
  fireEvent.mouseMove(episode1)
  fireEvent.click(episode1)
  await waitFor(() =>
    expect(screen.queryByTestId('entity-card-character_002')).not.toBeInTheDocument(),
  )
  expect(screen.getByTestId('entity-card-character_001')).toBeInTheDocument()

  // 筛第二集：两人都在；林萧徽章仍是全剧 3 场 3 句，而不是当集 1 场 1 句。
  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const episode2 = await screen.findByRole('option', { name: '第二集' })
  fireEvent.mouseMove(episode2)
  fireEvent.click(episode2)
  await screen.findByTestId('entity-card-character_002')
  const linxiaoCard = screen.getByTestId('entity-card-character_001')
  expect(within(linxiaoCard).getAllByText('3')).toHaveLength(2)
})

test('筛选到没有出场人物的剧集时显示空状态', async () => {
  const runtime = createTestRuntime()
  createEpisode(runtime.session, { title: '空集' })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <CharactersView />
    </AppRuntimeContext.Provider>,
  )

  await screen.findByText('林萧')
  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const empty = await screen.findByRole('option', { name: '空集' })
  fireEvent.mouseMove(empty)
  fireEvent.click(empty)

  expect(await screen.findByText('《空集》暂无出场角色')).toBeInTheDocument()
  expect(screen.queryByTestId('entity-card-character_001')).not.toBeInTheDocument()
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run apps/web/test/characters-view.test.tsx`
Expected: 两个新用例 FAIL — 找不到 role=combobox、name「按剧集筛选」。

- [ ] **Step 3: 实现筛选**

修改 `apps/web/src/views/CharactersView.tsx`：

imports 追加：

```tsx
import { EpisodeFilter, ALL_EPISODES, type EpisodeFilterValue } from '../components/EpisodeFilter.js'
```

组件内、`const [creating, setCreating] = useState(false)` 之后追加：

```tsx
const [episodeFilter, setEpisodeFilter] = useState<EpisodeFilterValue>(ALL_EPISODES)
```

在 `stats` memo 之后追加：

```tsx
const episodes = useMemo(
  () =>
    session.getEpisodeIds().map((id) => ({
      id,
      title: session.getEpisodeTitle(id) ?? '未命名',
    })),
  // version is the invalidation signal for episode metadata.
  [session, version],
)

// 选中的剧集可能在写作页被删除：自动回退「全部剧集」。
useEffect(() => {
  if (episodeFilter === ALL_EPISODES) return
  if (episodes.some((episode) => episode.id === episodeFilter)) return
  setEpisodeFilter(ALL_EPISODES)
}, [episodeFilter, episodes])

const visibleCharacters = useMemo(() => {
  if (episodeFilter === ALL_EPISODES) return characters
  return characters.filter(
    (character) =>
      stats.characters
        .get(character.id)
        ?.scenes.some((scene) => scene.episodeId === episodeFilter) ?? false,
  )
}, [characters, stats, episodeFilter])

const filteredEmptyTitle =
  episodeFilter === ALL_EPISODES
    ? undefined
    : (episodes.find((episode) => episode.id === episodeFilter)?.title ?? '该集')
```

把 `items` memo 中的 `characters.map(...)` 改为 `visibleCharacters.map(...)`，并把依赖数组改为：

```tsx
[visibleCharacters, stats, assetStore, imageGen, stateForRef]
```

页头改为筛选器 + 新建按钮的右侧分组，并去掉 Button 上的 `ml-auto`：

```tsx
<div className="relative flex items-center justify-between border-b border-border px-6 py-3">
  <TabsList className="absolute left-1/2 -translate-x-1/2 rounded-full border border-border/60 p-0.5">
    {/* 原样保留两个 TabsTrigger */}
  </TabsList>
  <div className="ml-auto flex items-center gap-2">
    <EpisodeFilter
      episodes={episodes}
      value={episodeFilter}
      onValueChange={setEpisodeFilter}
    />
    <Button size="sm" onClick={createCharacter}>
      <Plus data-icon="inline-start" />
      新建角色
    </Button>
  </div>
</div>
```

总览内容区改为：

```tsx
<TabsContent value="overview" className="flex-1 overflow-auto p-6">
  {filteredEmptyTitle !== undefined ? (
    <p className="text-sm text-muted-foreground">《{filteredEmptyTitle}》暂无出场角色</p>
  ) : (
    <EntityCardGrid
      items={items}
      onEdit={(item) => setEditingId(item.id)}
      onUpload={uploadAvatar}
      onUploadLook={uploadStyling}
      onDeleteLook={deleteStyling}
    />
  )}
</TabsContent>
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run apps/web/test/characters-view.test.tsx`
Expected: PASS（原有 + 新增用例全绿）。

- [ ] **Step 5: 提交**

```bash
git add apps/web/src/views/CharactersView.tsx apps/web/test/characters-view.test.tsx
git commit --only apps/web/src/views/CharactersView.tsx apps/web/test/characters-view.test.tsx -m "feat(web): filter characters overview by episode"
```

---

### Task 3: 场地总览 + 场地清单按剧集筛选

**Files:**
- Modify: `apps/web/src/views/LocationsView.tsx`
- Test: `apps/web/test/locations-view.test.tsx`

**Interfaces:**
- Consumes: Task 1 的 `EpisodeFilter` / `ALL_EPISODES` / `EpisodeFilterValue`；`createEpisode`、`setSceneLocationRef`（测试）。
- Produces: 无导出接口变更。

- [ ] **Step 1: 写失败测试**

在 `apps/web/test/locations-view.test.tsx` 顶部 `@dreamloom/script-core` 侧追加 `createEpisode`（与 `EpisodeId`、`LocationId` 类型 import，若已存在则合并），并在文件末尾追加：

```tsx
/** 造一集：只含一个场景，并把场景挂到指定场地。 */
function seedEpisodeAtLocation(
  runtime: ReturnType<typeof createTestRuntime>,
  title: string,
  locationId: string,
) {
  const episodeId = createEpisode(runtime.session, { title })
  const heading = runtime.session
    .getEpisodeBlocks(episodeId)
    .find((block) => block.type === 'sceneHeading')
  if (heading?.type !== 'sceneHeading') throw new Error('episode has no scene')
  runtime.session.setSceneLocationRef(heading.sceneId, locationId as never)
  return episodeId
}

test('按剧集筛选场地总览，并与场地清单共享筛选', async () => {
  const runtime = createTestRuntime()
  seedEpisodeAtLocation(runtime, '第二集', 'location_002')
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <LocationsView />
    </AppRuntimeContext.Provider>,
  )

  await screen.findByText('旧货码头')
  expect(screen.getByTestId('entity-card-location_001')).toBeInTheDocument()
  expect(screen.getByTestId('entity-card-location_002')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const option = await screen.findByRole('option', { name: '第二集' })
  fireEvent.mouseMove(option)
  fireEvent.click(option)

  await waitFor(() =>
    expect(screen.queryByTestId('entity-card-location_001')).not.toBeInTheDocument(),
  )
  expect(screen.getByTestId('entity-card-location_002')).toBeInTheDocument()

  // 切到清单，筛选状态保持。
  fireEvent.click(screen.getByRole('tab', { name: '场地清单' }))
  const table = screen.getByRole('table')
  expect(within(table).getByText('茶馆后门')).toBeInTheDocument()
  expect(within(table).queryByText('旧货码头')).not.toBeInTheDocument()
})

test('筛选到没有场地的剧集时总览与清单都显示空状态', async () => {
  const runtime = createTestRuntime()
  createEpisode(runtime.session, { title: '空集' })
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <LocationsView />
    </AppRuntimeContext.Provider>,
  )

  await screen.findByText('旧货码头')
  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const empty = await screen.findByRole('option', { name: '空集' })
  fireEvent.mouseMove(empty)
  fireEvent.click(empty)

  expect(await screen.findByText('《空集》暂无场地')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('tab', { name: '场地清单' }))
  expect(await screen.findByText('《空集》暂无场地')).toBeInTheDocument()
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run apps/web/test/locations-view.test.tsx`
Expected: 两个新用例 FAIL — 找不到 role=combobox、name「按剧集筛选」。

- [ ] **Step 3: 实现筛选**

修改 `apps/web/src/views/LocationsView.tsx`：

imports 追加：

```tsx
import { EpisodeFilter, ALL_EPISODES, type EpisodeFilterValue } from '../components/EpisodeFilter.js'
```

组件内、`const [creating, setCreating] = useState(false)` 之后追加：

```tsx
const [episodeFilter, setEpisodeFilter] = useState<EpisodeFilterValue>(ALL_EPISODES)
```

在 `stats` memo 之后追加：

```tsx
const episodes = useMemo(
  () =>
    session.getEpisodeIds().map((id) => ({
      id,
      title: session.getEpisodeTitle(id) ?? '未命名',
    })),
  // version is the invalidation signal for episode metadata.
  [session, version],
)

// 选中的剧集可能在写作页被删除：自动回退「全部剧集」。
useEffect(() => {
  if (episodeFilter === ALL_EPISODES) return
  if (episodes.some((episode) => episode.id === episodeFilter)) return
  setEpisodeFilter(ALL_EPISODES)
}, [episodeFilter, episodes])

const visibleLocations = useMemo(() => {
  if (episodeFilter === ALL_EPISODES) return locations
  return locations.filter(
    (location) =>
      stats.locations
        .get(location.id)
        ?.scenes.some((scene) => scene.episodeId === episodeFilter) ?? false,
  )
}, [locations, stats, episodeFilter])

const filteredEpisodeTitle =
  episodeFilter === ALL_EPISODES
    ? undefined
    : (episodes.find((episode) => episode.id === episodeFilter)?.title ?? '该集')
```

`items` memo 中 `locations.map(...)` 改为 `visibleLocations.map(...)`，依赖改为：

```tsx
[visibleLocations, stats, assetStore, imageGen, stateForRef]
```

页头同样改成右侧分组：

```tsx
<div className="relative flex items-center justify-between border-b border-border px-6 py-3">
  <TabsList className="absolute left-1/2 -translate-x-1/2 rounded-full border border-border/60 p-0.5">
    {/* 原样保留两个 TabsTrigger */}
  </TabsList>
  <div className="ml-auto flex items-center gap-2">
    <EpisodeFilter
      episodes={episodes}
      value={episodeFilter}
      onValueChange={setEpisodeFilter}
    />
    <Button size="sm" onClick={createLocation}>
      <Plus data-icon="inline-start" />
      新建场地
    </Button>
  </div>
</div>
```

总览内容区改为：

```tsx
<TabsContent value="overview" className="flex-1 overflow-auto p-6">
  {filteredEpisodeTitle !== undefined ? (
    <p className="text-sm text-muted-foreground">《{filteredEpisodeTitle}》暂无场地</p>
  ) : (
    <EntityCardGrid items={items} onEdit={(item) => setEditingId(item.id)} onUpload={uploadImage} />
  )}
</TabsContent>
```

清单内容区改为（行数据取 `visibleLocations`，空态区分筛选/未筛选）：

```tsx
<TabsContent value="list" className="flex-1 overflow-auto p-6">
  {visibleLocations.length === 0 ? (
    <p className="text-sm text-muted-foreground">
      {filteredEpisodeTitle !== undefined
        ? `《${filteredEpisodeTitle}》暂无场地`
        : EMPTY_HINT}
    </p>
  ) : (
    <EntityListTable
      rows={visibleLocations.map((location) => ({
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
  )}
</TabsContent>
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run apps/web/test/locations-view.test.tsx`
Expected: PASS（原有 + 新增用例全绿）。

- [ ] **Step 5: 提交**

```bash
git add apps/web/src/views/LocationsView.tsx apps/web/test/locations-view.test.tsx
git commit --only apps/web/src/views/LocationsView.tsx apps/web/test/locations-view.test.tsx -m "feat(web): filter locations by episode across overview and list"
```

---

### Task 4: 全量验证

**Files:** 无新增。

- [ ] **Step 1: 跑本次相关测试**

Run:

```bash
npx vitest run apps/web/test/episode-filter.test.tsx apps/web/test/characters-view.test.tsx apps/web/test/locations-view.test.tsx
```

Expected: 全部 PASS，无 unhandled error。

- [ ] **Step 2: 跑 Web 类型检查**

Run: `pnpm --filter @dreamloom/web lint`
Expected: 退出码 0。

- [ ] **Step 3: 检查工作区**

Run: `git status --short`
Expected: 只有本次 5 个文件已提交；其他既有改动仍保持原状（未被本次提交包含）。

---

## Self-Review

- **Spec coverage:** 角色筛选（Task 2）、场地总览+清单共享筛选（Task 3）、筛选器组件与无剧集防御（Task 1）、空状态（Task 2/3）、电影集删除回退（Task 2/3 的 effect）、徽章保持全剧（Task 2 测试断言）、道具不参与（未改 PropsView）。
- **Placeholder scan:** 无 TBD/TODO；每个代码步骤都有完整代码。
- **Type consistency:** `EpisodeFilterValue`、`ALL_EPISODES`、`EpisodeFilterOption` 在 Task 1 定义，Task 2/3 按同名引用；筛选数据均使用 `stats.characters/locations` 与 `EntitySceneRef.episodeId`。
