# 角色 / 场地总览按剧集筛选 — 设计

日期：2026-11-01
状态：已确认（角色 + 场地；列表过滤、徽章保持全剧口径）

## 背景与目标

角色总览、场地总览目前直接展示全剧实体，无法回答「这一集里出现了谁 / 用了哪些场地」。实体统计已经按集保存了出场记录（`CharacterStats.scenes` / `LocationStats.scenes` 的 `EntitySceneRef` 携带 `episodeId`），但视图层没有暴露筛选入口。

目标：在角色、场地的总览页提供「按剧集筛选」，只看某一集实际出场的对象；筛选状态在场地页的总览与清单两个页签之间共享。

## 范围

- 角色总览（`CharactersView`）
- 场地总览 + 场地清单（`LocationsView`）
- 道具总览不参与：`Prop` 在 schema 中没有剧集 / 场次关联，文本匹配属于启发式，不在本次范围。

## 交互设计

### 筛选器位置

放在两个视图页头右侧、「新建角色 / 新建场地」按钮左侧。页头 tabs 保持绝对居中，右侧用 `ml-auto` 的 flex 容器分组，与 `ProductionView` 的控件排布一致。

### 选项与默认值

- 受控 Select，`aria-label="按剧集筛选"`。
- 选项：`全部剧集` + `session.getEpisodeIds()` 顺序的各集标题（`getEpisodeTitle`，空标题回退「未命名」）。
- 默认 `全部剧集`；无剧集时不渲染筛选器（当前会话不变量至少一集，仍做防御）。
- 单选，不写 URL，不跨页面持久化。

### 过滤规则

以全剧统计（`computeWorkspaceEntityStats`）为唯一数据源，纯派生：

- 角色：`stats.characters.get(id)?.scenes.some(ref => ref.episodeId === filter)`
- 场地：`stats.locations.get(id)?.scenes.some(ref => ref.episodeId === filter)`

选中某集时只保留命中对象；`全部剧集` 时保留全部，行为与现状完全一致。

**统计徽章保持全剧口径**（用户确认）：卡片上的场 / 句、场 / 人数仍显示全剧汇总，不随筛选变化。

### 页签行为

- 角色页：筛选只作用于「总览」；「关系图谱」仍是全剧关系，不筛选。
- 场地页：筛选状态提升到视图层，「总览」与「场地清单」共用；切换页签不重置。

### 空状态

- 角色总览筛选后为空：显示「《集标题》暂无出场角色」。
- 场地总览筛选后为空：显示「《集标题》暂无场地」。
- 场地清单筛选后为空：显示「《集标题》暂无场地」；未筛选且无场地时沿用原文案「暂无场地，点击新建场地开始整理」。
- 角色页未筛选且无角色时维持现状（空网格），不新增文案。

### 边界情况

| 情况 | 行为 |
|---|---|
| 当前筛选的剧集被删除 | 下次渲染回退「全部剧集」并同步 state，避免残留不存在的 episodeId |
| 剧集没有场次 / 没有出场角色 | 显示对应空状态文案 |
| 实体在全剧统计里没有出场记录 | 任何具体剧集筛选下都不显示 |
| 重命名剧集 | 筛选值不变，触发器文案随标题更新 |
| 新建 / 删除实体、编辑剧本 | 现有 `version` 订阅已触发重算，筛选结果自动刷新 |

## 技术设计

### 新增组件

`apps/web/src/components/EpisodeFilter.tsx`

```ts
export type EpisodeFilterValue = EpisodeId | 'all'

type EpisodeFilterProps = {
  episodes: readonly { id: EpisodeId; title: string }[]
  value: EpisodeFilterValue
  onValueChange: (value: EpisodeFilterValue) => void
}
```

- 内部基于 `@/components/ui/select`，`SelectTrigger size="sm"`，触发器展示当前集标题或「全部剧集」。
- `all` 用常量 `ALL_EPISODES = 'all'` 表示，与 `ProductionView` 的哨兵值写法一致。
- Base UI 的 `onValueChange` 可能给 `null`，组件内忽略 `null`。

### 视图改动

`CharactersView`
- `const [episodeFilter, setEpisodeFilter] = useState<EpisodeFilterValue>(ALL_EPISODES)`
- 由 `session.getEpisodeIds()` 派生 episodes 列表（现有 `version` 已随 session 变化重算）。
- 派生 `visibleCharacters`；`items` 只对 `visibleCharacters` 映射，统计徽章仍读全剧 `stats`。
- 页头新增筛选器；总览内容区在筛选命中 0 时渲染空状态文案。

`LocationsView`
- 同样持有 `episodeFilter`，在页头渲染筛选器。
- `visibleLocations` 同时供总览 `items` 与清单 `rows` 使用。
- 清单的空态判断从 `locations.length` 改为 `visibleLocations.length`，并区分是否处于筛选中。

### 数据流

```
session (Loro) ──version bump──▶ stats = computeWorkspaceEntityStats(session)
                                      │
episodeFilter ────────────────────────┼──▶ visible ids ──▶ cards / list rows
                                      │
                              (徽章仍读全剧 stats)
```

无新表、无 schema 变更、无服务端改动、无新依赖。

## 测试

新增 `apps/web/test/episode-filter.test.tsx`
- 渲染「全部剧集」+ 各集标题；切换选项触发回调；触发器展示当前标题。

`apps/web/test/characters-view.test.tsx` 追加
- 造第二集并让「老周」出场：筛第二集只剩老周；切回全部两角色都在；筛选空集显示「暂无出场角色」；徽章数值不因筛选改变。

`apps/web/test/locations-view.test.tsx` 追加
- 第二集只出现「茶馆后门」：筛第二集后总览卡片与清单表格都只剩它；切回全部恢复；空集文案。

验证命令
- `npx vitest run apps/web/test/episode-filter.test.tsx apps/web/test/characters-view.test.tsx apps/web/test/locations-view.test.tsx`
- `pnpm --filter @dreamloom/web lint`

## 非目标

- 道具按剧集筛选。
- 多选筛选、按角色 / 场地名称搜索、组合筛选。
- 筛选状态持久化到 URL 或本地存储。
- 改变全剧统计口径或服务端统计结果。
- 关系图谱按集过滤（关系本身没有剧集归属）。
