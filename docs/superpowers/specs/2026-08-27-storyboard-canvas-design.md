# Storyboard 画布与镜头表设计

> **Goal:** 在已有分镜板（场次纵向/镜头横向）基础上，参照 Laper 补齐分镜功能的另外两个视图：按场次的自由拖拽「画布」（具体编辑面）和只读「镜头表」，三视图通过分镜页顶部标签切换并互相联动跳转。

> **前置:** `docs/superpowers/specs/2026-08-26-storyboard-design.md`（已实现：Shot schema、Workspace CRDT 存储、StoryboardView 分镜板、ShotCard、ShotEditDrawer、`storyboard_shot` 资产类型）。

---

## Background & Constraints

- Laper 分镜页有三个视图标签：**分镜板**（总览）、**画布**（按场次自由画布，具体编辑）、**镜头表**（按场次分组的表格）。本次三视图做齐。
- 画布形态决策：**自由拖拽 + 坐标持久化**（卡片可拖拽摆放，坐标存 CRDT，「整理画布」一键恢复网格）。
- 字段决策：维持现有 Shot 字段（景别/角度/运动/焦段/时长/描述/参考图），**不加** Laper 的「场面调度」「备注」。
- 镜头表为只读 + 点击定位，**不做**导出、列显隐、排序设置。
- 不做：自动分镜（AI）、生成（AI 按钮延续禁用占位）。

### Laper 交互调研摘要（2026-08-27）

- 分镜板点击镜头卡 → 跳转画布对应场次。
- 画布：点状网格背景，卡片自由拖拽；顶部「上一场/下一场」「整理画布」「新增镜头」；右侧「本场剧本」查看该场原文。
- 画布卡片：图区（占位「尚无分镜图」+ 上传图标）、标签行（SHOT xx、景别、角度、运动、焦段）、描述行内编辑（@角色高亮）、底部「生成」+「更多」（上传图片/删除）。
- 镜头表：按场次分组可折叠（`01 - EXT.1 (3)`），列：分镜图/镜号/景别/角度/运动/焦段/时长/镜头描述；点行跳画布。

---

## Data Model

### Shot 扩展

```ts
// packages/script-core/src/schema.ts — ShotSchema 增加两个可选字段
/** Canvas position relative to the scene's canvas origin. Absent = auto grid slot. */
canvasX: z.number().optional()
canvasY: z.number().optional()
```

- 坐标是**该场画布内**的相对坐标（画布按场次，无跨场坐标系）。
- 向后兼容：旧数据无此字段，读取时走派生网格位。
- 不写坐标的镜头按 `order` 派生网格位置（见 Layout 算法）。

### WorkspaceSession API 扩展

```ts
// packages/script-core/src/workspace.ts
/** Persist a shot's canvas position (drag end). */
moveShotOnCanvas(shotId: ShotId, x: number, y: number): void
/** Clear canvasX/canvasY for every shot in the scene (整理画布). */
resetSceneCanvas(sceneId: SceneId): void
```

- 两者均通过 `session.transaction` 单次提交。
- `moveShotOnCanvas` 不改变 `order`；拖拽只影响画布位置，镜头顺序仍由 ←/→ 按钮维护。

---

## Architecture

```
ScriptView
└── 分镜 sub-nav → StoryboardPage (新增容器)
    ├── ViewTabs: 分镜板 | 画布 | 镜头表
    ├── StoryboardView (现有，场次纵向/镜头横向)
    ├── StoryboardCanvasView (新，按场次)
    │   ├── CanvasToolbar (上一场/下一场、场名、整理画布、新增镜头、本场剧本)
    │   ├── CanvasViewport (点状网格、平移缩放、拖拽)
    │   │   └── CanvasShotCard[]
    │   └── SceneScriptPanel (本场剧本侧栏，可开合)
    ├── ShotTableView (新，只读)
    └── ShotEditDrawer (现有，复用)
```

### Key Files

- `apps/web/src/views/StoryboardPage.tsx` — 分镜页容器：视图标签 + 选中场次状态 + 跳转联动。
- `apps/web/src/views/StoryboardCanvasView.tsx` — 画布视图。
- `apps/web/src/components/CanvasShotCard.tsx` — 画布镜头卡（含行内描述编辑）。
- `apps/web/src/views/ShotTableView.tsx` — 镜头表。
- `packages/script-core/src/schema.ts` / `workspace.ts` — 坐标字段与 API。

---

## Layout & Styling

### 视图切换条

- 分镜页顶部居中，样式参考 Laper：圆角胶囊分段控件（分镜板 / 画布 / 镜头表），当前项高亮。

### 画布（StoryboardCanvasView）

- **按场次**：顶部工具栏显示当前场（场号 + 内外/地点/日夜），「上一场」「下一场」循环切换；当前场来自分镜板跳转或工具栏切换。
- **视口**：点状网格背景（radial-gradient 点阵或背景图），支持平移（拖空白区）与缩放（滚轮），复用关系图谱的 graph-viewport 屏幕空间增量模式（避免 CTM 换算抖动）。
- **卡片定位**：`canvasX/canvasY` 存在时用绝对定位；缺失时按派生网格位：`col = index % 3, row = floor(index / 3)`，卡片宽 320px，横向 gap 40px，纵向 gap 40px，原点 (40, 40)。
- **拖拽**：卡片标题/图区按下拖动，屏幕空间增量换算到画布坐标（除以缩放系数），松手时 `moveShotOnCanvas` 一次落库。拖动中只更新本地 state，不连续写 CRDT。
- **整理画布**：`resetSceneCanvas(sceneId)` 清坐标 → 全部回到派生网格。
- **新增镜头**：`order = 该场镜头数`，无坐标（落派生网格末位），打开 ShotEditDrawer 新建模式。

### 画布卡片（CanvasShotCard）

参考 Laper 画布卡片，比分镜板 ShotCard 更丰富：

- 顶部条：左侧「分镜」灰色标签，右侧「镜头」绿点标签（Laper 样式）。
- 图区：有图显示图；无图显示「尚无分镜图」占位 + 左下角上传图标按钮。
- 标签行：`SHOT 01`（场内序号，画布按场，用 `shotOrder+1` 两位补齐）+ 景别/角度/运动/焦段 pill。
- 描述：默认只读多行文本；点击进入行内编辑（textarea，失焦或 Cmd/Ctrl+Enter 保存，Esc 取消）。**不做** contenteditable + @角色芯片。
- 底部：「生成」按钮（禁用，title「AI 生成即将上线」）+「更多」菜单（上传图片 / 删除）。
- 点击卡片头部（SHOT 标签区）打开 ShotEditDrawer 编辑全部字段；删除仍走抽屉内 删除 → 确认删除。

### 本场剧本侧栏（SceneScriptPanel）

- 工具栏「本场剧本」按钮开合右侧面板。
- 内容：从 script projection 取当前场的剧本 block 原文，只读渲染。

### 镜头表（ShotTableView）

- 按场次分组的表格，组头可折叠：`场号 - 内外.地点 日夜 (镜头数)`。
- 列：分镜图（缩略图或占位图标）、镜号（01-01）、景别、角度、运动、焦段、时长、镜头描述（截断）。
- 点击行 → 切换到画布视图并定位该场（该镜头卡片高亮/滚动入视野）。
- 只读，无编辑、无导出。

### 联动

- 分镜板点击镜头卡 → 切到画布 + 选中该场（替代现有点击开抽屉的行为；编辑仍可经画布卡片头部或更多菜单进入）。
- 镜头表点击行 → 切到画布 + 选中该场 + 高亮该镜头。

---

## Persistence & Sync

- 坐标写入沿用 `session.transaction`，随 workspace snapshot/updates 同步。
- 拖拽中不落库；松手一次提交，避免 CRDT 写入风暴。
- 旧 snapshot 无 `canvasX/canvasY` 字段正常读取（optional）。

---

## Testing Strategy

1. **Schema**：`canvasX/canvasY` 可选字段解析；旧数据无字段通过。
2. **Workspace API**：`moveShotOnCanvas` 持久化坐标；`resetSceneCanvas` 清该场全部坐标且不动其他场；不写 `order`。
3. **画布视图**：派生网格位置计算；拖拽松手写坐标（模拟 pointer 事件）；整理画布复位；上一场/下一场切换；新增镜头落网格末位。
4. **行内描述编辑**：点击进入编辑、失焦保存到 CRDT、Esc 取消。
5. **镜头表**：按场分组渲染、折叠、点行跳转画布。
6. **联动**：分镜板点卡 → 画布对应场；镜头表点行 → 画布高亮镜头。
7. **迁移**：旧 snapshot（shots 无坐标）正常渲染。

---

## Open Questions / Decisions

1. **描述行内编辑用 textarea 而非 contenteditable**：@角色芯片是剧本编辑器的重资产，画布场景收益低。已定。
2. **拖拽不改 order**：画布拖拽只摆位置，顺序仍由 ←/→ 按钮维护（与分镜板一致）。已定。
3. **镜头表只读**：Laper 镜头表行可点跳画布但不行内编辑；我们同样只读。已定。
4. **画布按场次而非全集**：与 Laper 一致，坐标系简化，单场卡片量级适合自由画布。已定。
