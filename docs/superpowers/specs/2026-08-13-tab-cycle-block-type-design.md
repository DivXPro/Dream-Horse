# Tab 切换剧本元素类型设计

## 目标与边界

在剧本编辑器中按 `Tab` 切换/推进当前块的剧本元素类型，规则对齐 Laper
（`screenplay-tab` 插件，从其前端 bundle 源码确认），适配 DreamLoom 的 7 种块类型
（Laper 的 `shot`/`subtitle` 不存在，不参与）。

已确认的决策：

| 决策点 | 结论 |
| --- | --- |
| 实现方式 | 新增 Tiptap 扩展（`addKeyboardShortcuts` + 命令），不改 PM 插件层 |
| 映射规则 | 对齐 Laper（见下） |
| Shift+Tab | **不支持**，只处理 `Tab` |
| 有内容的 action 按 Tab | 下方插入**空 action**（不是其他类型），光标移入 |
| 有内容的非 action 块按 Tab | **原地转换**类型，文本保留 |
| 空 action 按 Tab | `wn` 记忆：刚从 characterCue 转来 → transition，否则 → characterCue |
| 自动打开选择器 | **不做**（Laper 转换到 scene/character/transition 会弹选择器，本版本排除） |
| NodeView 表单内焦点 | 不劫持，Tab 走原生焦点移动 |

## Tab 规则（对齐 Laper）

### 1. action 块

- **有内容**（`node.content.size > 0`）：在当前块下方插入一个空的 `action`
  块（新 `blockId`），光标移到新块开头。当前行不变。
- **为空**：按 `wn` 记忆决定目标——`wn === 'characterCue'` → `transition`，
  否则 → `characterCue`。读出后清空 `wn`。

### 2. 其他块（原地 `setNode` 转换，文本保留）

| 当前类型 | Tab → |
| --- | --- |
| transition | sceneHeading |
| sceneHeading | action |
| characterCue | action |
| note | action |
| parenthetical ↔ dialogue | 两者互切 |
| （空 action 见上） | characterCue / transition（由 `wn` 决定） |

### 3. `wn` 记忆

- 任何转换**落到 action** 时，记录 `wn = 原类型`（如 characterCue→action 记
  `wn='characterCue'`，sceneHeading→action 记 `wn='sceneHeading'`）。
- 空 action 按 Tab 时消费 `wn`（读后清空）。
- 由此形成 Laper 同款循环：
  characterCue → action → transition → sceneHeading → action → characterCue → …
- `wn` 存扩展 storage（每个编辑器实例一份），不持久化。

### 4. 类型特有属性

- 原地转换时保留原 `blockId`，目标类型的特有属性取默认值
  （`characterCue.characterId → null`、`note.visibility → 'normal'`、
  转入 `sceneHeading` 时给新 `sceneId: createId('scene')` 及
  `intExt: 'INT'`、`locationId: null`、`timeOfDay: ''`、`status: 'draft'`）。
- 原地转换使空 `sceneHeading` 变 `action` 时等于删除该空场景——与 Laper 一致，接受。

## 组件

### `screenplay-tab-cycle.ts`（新文件）

`packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts`，
导出 `ScreenplayTabCycleExtension`（无参数）：

- `addStorage()`：`{ wn: ScreenplayBlockType | null }`。
- `addKeyboardShortcuts()` 注册 `Tab` → `cycleBlockType()`。
- 命令 `cycleBlockType()`（注册进 Tiptap `Commands` 接口）：
  1. 取光标所在顶层块；不在已知剧本块内 → 返回 `false` 不拦截。
  2. 当前块是 `action` 且有内容 → 下方插入空 `action`（`createId('block')`），
     光标移入，返回 `true`。
  3. 当前块是 `action` 且为空 → 目标 = `storage.wn === 'characterCue' ? 'transition' : 'characterCue'`，
     读后 `storage.wn = null`。
  4. 其他块 → 按上表取目标。
  5. `setNode(target)`；若 `target === 'action'` 则 `storage.wn = 原类型`。

### 装配

在 `createScreenplayExtensions()`（`screenplay-commands.ts`）返回数组中加入
`ScreenplayTabCycleExtension()`。

## 数据流

`Tab` 按键 → Tiptap keyboard shortcut → `cycleBlockType()` → 一个 PM 事务
（转换或插入）→ LoroSyncPlugin 同步到 Loro 文档 → 撤销由 LoroUndoPlugin 覆盖
（一次 undo 回退整个 Tab 操作）。

## 边界与错误处理

- 光标不在任何已知剧本块内（理论上不会发生）→ 返回 `false`，不拦截按键。
- NodeView（`sceneHeading`/`characterCue` 的 React 表单）输入框内焦点：
  PM keymap 不触发，Tab 为原生焦点移动，不干预。
- `wn` 只在「转换落到 action」时写入、在「空 action 按 Tab」时消费；
  手动通过其他途径（工具栏等）改变块类型不影响 `wn`。

## 测试

扩展 `packages/screenplay-react/src/test/editor.test.ts`（vitest）：

- 有内容的 action 按 Tab → 原行不变，下方新增空 action，光标在新块。
- 空 action 按 Tab（`wn` 为空）→ characterCue，`blockId` 不变。
- characterCue 按 Tab → action；紧接着空 action 按 Tab → transition（`wn` 记忆）。
- transition 按 Tab → sceneHeading（带新 `sceneId`）。
- sceneHeading 按 Tab → action；紧接着空 action 按 Tab → characterCue。
- parenthetical 按 Tab → dialogue；dialogue 按 Tab → parenthetical。
- note 按 Tab → action。
- 有内容的 dialogue 按 Tab → 原地变 parenthetical，文本保留。
