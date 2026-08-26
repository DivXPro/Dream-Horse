# Storyboard 分镜板设计

> **Goal:** 在 DreamLoom 中为每场戏提供可编辑的分镜板：场次纵向排列、场次下镜头横向排列，参考 Laper 的镜头卡片样式；镜头元数据随 Workspace CRDT 同步，图片资产走现有 assetStore 上传，AI 生成作为后续扩展点。

---

## Background & Constraints

- Laper 的分镜数据也存在 Loro CRDT 中（页面加载 `loro_wasm_bg` WASM，且 `/projects/detail` 只返回元数据），因此 DreamLoom 应沿用现有 `WorkspaceSession` 的 CRDT 机制，而不是新建 server entity 表。
- DreamLoom 当前 `WorkspaceSession` 已管理 episode/scene/script-block，新增 shot 属于同一文档生命周期。
- 布局要求与 Laper 相反：Laper 的「分镜板」是场次横向列、镜头纵向堆叠；我们需要 **场次纵向行、镜头横向排列**。

---

## Data Model

### Shot

```ts
export type ShotId = Branded<string, 'ShotId'>

export type Shot = {
  id: ShotId
  episodeId: EpisodeId
  sceneId: SceneId
  /** Display order within the scene. */
  order: number
  /** Human-readable shot number, e.g. "01-01". */
  number: string
  /** 景别，e.g. "中近景 (MCU)". */
  framing?: string
  /** 机位，e.g. "平视". */
  angle?: string
  /** 运动，e.g. "固定". */
  movement?: string
  /** 焦距，e.g. "50mm". */
  lens?: string
  /** Estimated duration in milliseconds. */
  durationMs?: number
  /** 镜头描述 / 提示词。 */
  description: string
  /** Reference image asset id. */
  assetId?: AssetId
  createdAt: number
}
```

### CRDT Storage

Shots 作为 `WorkspaceSnapshot` 的一部分，以 `Map<ShotId, Shot>` 或按 scene 分组的结构存于 Loro document。

推荐结构：

```ts
// packages/script-core/src/schema.ts
export const WorkspaceSnapshotSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  episodes: z.record(EpisodeIdSchema, EpisodeSnapshotSchema),
  // NEW
  shots: z.record(ShotIdSchema, ShotSchema),
})
```

- `shots` 是扁平 map，通过 `sceneId` / `episodeId` 字段过滤。
- 读取时按 `sceneId` 分组并按 `order` 排序。
- 新增/删除/重排通过 `session.transaction` 批量写入，Loro 负责 diff/sync。

### Migration

- 旧 snapshot 没有 `shots` 字段，读取时默认空对象 `{}`。
- 不需要 server schema 迁移，因为 shots 在 workspace snapshot JSON 内。

---

## Architecture

```
ScriptView
└── Sub-nav: 剧本 / 大纲 / 节拍 / 分镜 / 场次
    └── 分镜 active → StoryboardView
        ├── StoryboardHeader (视图标题 + 全局操作)
        ├── SceneStrip[] (纵向排列)
        │   ├── SceneHeader (场次信息 + 新增镜头)
        │   └── ShotRow (横向滚动)
        │       └── ShotCard[]
        └── ShotEditDrawer (新增/编辑镜头)
```

### Key Files

- `apps/web/src/views/StoryboardView.tsx` — 主视图。
- `apps/web/src/components/SceneStrip.tsx` — 单个场次纵向区块。
- `apps/web/src/components/ShotCard.tsx` — 镜头卡片。
- `apps/web/src/components/ShotEditDrawer.tsx` — 镜头编辑抽屉。
- `packages/script-core/src/schema.ts` — Shot / WorkspaceSnapshot 类型扩展。
- `packages/script-core/src/workspace.ts` — CRDT 读写 API (`getShots`, `upsertShot`, `deleteShot`, `moveShot`).
- `packages/script-core/src/commands.ts` — 可选命令封装。

---

## Layout & Styling

参考 Laper，但做布局反转：

### Scene Strip

- 整页垂直滚动，每个场次占一行。
- 行内结构：
  - 左侧/顶部 `SceneHeader`：场号、内外、地点、日/夜、镜头数量。
  - 下方 `ShotRow`：横向 flex，overflow-x auto，gap 合理。

### Shot Card

参考 Laper 画布视图：

- 固定宽度（如 `w-64`），圆角卡片，白色背景，细边框/阴影。
- 顶部图片区：
  - 有图时显示图片。
  - 无图时显示占位图 + "上传图片" 按钮。
- 图片区下方：
  - `SHOT 01-01` 样式镜号。
  - 标签行：`中近景 (MCU)`、`平视`、`固定`、`50mm`。
  - 描述文本，多行截断。
  - 悬停/点击显示更多操作（编辑、删除）。

### Empty State

- 无场次：提示当前剧集暂无场次。
- 场次下无镜头：显示 "暂无镜头，点击新增"。

---

## Interactions

| 操作 | 行为 |
| --- | --- |
| 点击「新增镜头」 | 打开 `ShotEditDrawer`，sceneId 预填，number 自动递增。 |
| 点击 ShotCard | 打开 `ShotEditDrawer` 编辑该镜头。 |
| 上传图片 | 调用 `assetStore.upload(file, 'storyboard_shot')`，返回 `assetId` 写入 shot。 |
| 删除镜头 | AlertDialog 确认，确认后从 CRDT 删除并重新计算同场镜头 order。 |
| 重排镜头 | 卡片上提供 ←/→ 按钮（MVP 先不做拖拽），移动后更新 order。 |
| 切换剧集 | 沿用 `ScriptView` 顶部的 episode switcher，分镜随剧集刷新。 |

### Shot Numbering

- `number = `${sceneOrder + 1}-${shotOrder + 1}``，例如场次 1 的第 1 个镜头为 `01-01`。
- sceneOrder 来自现有 `Scene.order`。
- 当镜头增删/重排时重新渲染 number，不持久化 number 字段（可选持久化以支持自定义）。

---

## Routing

沿用现有 `ScriptView` 的子导航。`ScriptView.tsx` 中当前禁用的 `分镜` tab 改为 active，点击时渲染 `StoryboardView`。

URL 保持不变：`#/script/<episodeId>`，子视图状态由 `ScriptView` 内部 `subView` 状态管理。

---

## Persistence & Sync

- 写操作统一通过 `session.transaction((doc) => { ... })`。
- `WorkspaceSession` 的 Loro document 变更后，`session.subscribe` 通知视图刷新。
- 现有 `persistence.flush()` 会把完整 snapshot + updates 同步到 server，shots 随剧本文档一起落库。
- 不需要新增 server DB 表。

---

## AI Generation Extension Point

本次不做生成，但预留接口：

```ts
// packages/script-core/src/ai.ts 或 workspace.ts
interface StoryboardAI {
  generateShotImage(shotId: ShotId, prompt: string): Promise<AssetId>
}
```

- `ShotEditDrawer` 中放置禁用的「生成」按钮或占位文案。
- 后续接入 `creative_task` / `generation_job` 体系时替换实现。

---

## Testing Strategy

1. **CRDT API 单元测试**：`getShotsByScene`、`upsertShot`、`deleteShot`、`moveShot` 在 Loro doc 上的行为。
2. **视图渲染测试**：`StoryboardView` 正确按场次分组、按 order 排序、空态处理。
3. **交互测试**：新增/编辑/删除镜头后 UI 与 CRDT 状态同步。
4. **上传测试**：图片上传后 `assetId` 写入 shot，卡片显示图片。
5. **迁移测试**：旧 workspace snapshot 无 `shots` 字段时正常读取。

---

## Open Questions / Decisions

1. **Shot number 是否持久化？** 推荐不持久化，由 sceneOrder + shotOrder 实时计算；未来如需自定义再存。
2. **是否支持跨场次移动镜头？** MVP 不支持，仅支持同场次内重排。
3. **图片 asset type？** 使用 `'storyboard_shot'` 以便后续按类型筛选/清理。
4. **是否保留 Laper 的「画布/镜头表」双视图？** MVP 只做分镜板一种视图，但组件拆分要便于后续扩展。
