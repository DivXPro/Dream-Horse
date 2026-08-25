# 剧本分集设计

**日期**:2026-08-25
**状态**:已确认(用户口头批准设计)
**关联**:`docs/superpowers/specs/2026-08-24-app-shell-entities-design.md`(应用壳与实体管理)

## 目标

让一份剧本支持多"集"(episode)：新建、切换、重命名、删除，人物/场地统计按全剧汇总。

## 现状

- 数据模型已就绪：Loro workspace 内有共享 mergeable `episodes` map，存 `{ episodeId, title }` 元数据；每集的块树存在独立的 `scriptKey(episodeId)` LoroMap(`workspace.ts:76`)。
- 读取 API 已有:`session.getEpisodeIds()`、`session.getEpisodeTitle(episodeId)`(`workspace.ts:294,311`)。
- **缺口**:无创建/重命名/删除命令；应用层五处硬编码 `EPISODE_ID = 'episode_001'`(ScriptView、ScriptInfoPanel、CharactersView、LocationsView、EntityEditDrawer)；路由无参数。

## 设计

### 1. 核心命令(script-core)

新增 `episode-commands.ts`(或并入 `commands.ts`，计划阶段定):

```ts
createEpisode(session, { title? }): EpisodeId
renameEpisode(session, { episodeId, title }): void
deleteEpisode(session, { episodeId }): void  // 最后一集抛错拒绝
```

- **id 规则**:`episode_XXX` 三位顺延（取现有 id 最大编号 +1)，与 fixture 的 `episode_001` 一致；块/场 id 用现有 `randomSuffix()` 风格生成，避免与 fixture 的确定性 id 冲突。
- **新集初始内容**：一个空 sceneHeading 块（新 sceneId,`intExt`/`locationId`/`timeOfDay` 为空，`status: 'draft'`)+ 一个空 action 块。保证编辑器打开即合法、大纲显示"场 1"、空块 placeholder 正常。
- **deleteEpisode**：删除 `episodes` meta 条目 + 该集整个 script map;**仅剩一集时抛错**（命令层守卫，不只 UI 禁用）。实体行（人物/场地）不动——它们是全剧级，删除集只是统计缩水，无级联。
- 全部走 `session.transaction(...)` 单事务，持久化/同步/序号分配链路与普通编辑一致，服务端零改动。

### 2. 选中集状态(apps/web)

- 路由扩展:`AppRoute` 的 `script` 分支加可选 `episodeId`;`#/script` → 第一集（`getEpisodeIds()[0]`),`#/script/<episodeId>` → 指定集。hash 中 episodeId 不存在时回退第一集。
- `navigate` 加可选 episodeId 参数；`useHashRoute` 解析 `#/script/xxx`。
- ScriptView、ScriptOutline、ScriptInfoPanel 全部从路由取 episodeId，删除各自顶部的 `EPISODE_ID` 常量。
- 删除当前集后跳转到剩余的第一集。

### 3. 统计口径(script-core + apps/web)

- 新增 `computeWorkspaceEntityStats(session): EntityStats`：遍历 `getEpisodeIds()` 对每集跑现有单集统计逻辑并合并——`sceneCount`/`lineCount` 求和，`scenes` 列表按集拼接；`EntitySceneRef` 增加 `episodeId` 字段（便于后续按集分组展示）。
- 现有 `computeEntityStats(session, episodeId)` 保留（编辑器内单集口径仍可能使用）;`computeWorkspaceEntityStats` 复用其单趟 O(n) 逻辑，不重复实现口径。
- CharactersView、LocationsView、EntityEditDrawer 三处改用 `computeWorkspaceEntityStats`。

### 4. 界面(ScriptView 左侧栏)

SUB_NAV 上方加"集"区块，组件 `EpisodeSwitcher`:

- 当前集标题 + 下拉列表（shadcn Select 或 DropdownMenu，随现有组件库已有项）列出所有集，点击切换（写 hash);
- 操作：新建集（即时创建并切换，标题默认`第 N 集`)、重命名（就地输入当前集标题）、删除（确认后执行；仅剩一集时按钮禁用且命令层同样拒绝）;
- 样式与侧栏现有语言一致（`text-sm`、`border-border` 等）。

### 边界情况

| 情况 | 行为 |
|---|---|
| 删除当前选中集 | 跳转剩余第一集 |
| 删除最后一集 | 命令抛错；UI 按钮禁用 |
| hash 指向不存在的 episodeId | 回退第一集 |
| 新集的实体选择器 | 字典是全剧级，直接可用 |
| 种子/首启 | 不变，fixture 仍只建 `episode_001` |
| 离线/同步 | 集元数据在 mergeable map 内，多副本收敛语义与既有 episodes 容器一致 |

### 测试

- **核心**:CRUD 命令测试；最后一集删除守卫；新集结构可被 `createScriptEditor` 打开且投影含 1 个空场；`computeWorkspaceEntityStats` 两集合并口径（场次数求和、scenes 拼接带 episodeId)。
- **应用**：路由参数解析与回退；ScriptView 随路由切集；EpisodeSwitcher 交互（新建/重命名/删除禁用态）。
- **e2e**(`playwright.app.config.ts` 主流）:`#/script` 新建集 → 输入内容 → 切回第一集 → 内容各自保持 → 删除第二集 → 回到第一集。

### 非目标

- 分"章"(episode 与 scene 之间不加层级);
- 集排序/拖拽调整顺序；
- 按集筛选实体统计（全剧汇总是唯一口径）;
- 导出文本的跨集合并（`renderEpisodeText` 仍按单集）。
