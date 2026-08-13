# Tab 切换剧本元素类型设计

## 目标与边界

在剧本编辑器中按 `Tab` 切换当前块的剧本元素类型：

- 当前块**为空**（无文本内容）→ 直接把该块转换为目标类型。
- 当前块**有内容** → 当前行保持不变，在其下方插入一个目标类型的空块，
  光标移入新块开头。

已确认的决策：

| 决策点 | 结论 |
| --- | --- |
| 实现方式 | 新增 Tiptap 扩展（`addKeyboardShortcuts` + 命令），不改 PM 插件层 |
| 映射规则 | 上下文相关（类 Final Draft），见下表 |
| Shift+Tab | **不支持**，只处理 `Tab` |
| 有内容时新行类型 | 映射的下一个类型 |
| 空 sceneHeading 按 Tab | 转为 action（等于删除该空场景，接受此行为） |
| note 上按 Tab | 拦截按键，不改动文档（避免焦点跳出编辑器） |
| NodeView 表单内焦点 | 不劫持，Tab 走原生焦点移动 |

## 类型映射

`Tab` 的目标类型：

| 当前类型 | Tab → |
| --- | --- |
| sceneHeading | action |
| action | characterCue |
| characterCue | parenthetical |
| parenthetical | dialogue |
| dialogue | action |
| transition | sceneHeading |
| note | （不参与，按键被拦截但无操作） |

## 组件

### `screenplay-tab-cycle.ts`（新文件）

`packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts`，
导出 `ScreenplayTabCycleExtension`（无参数）：

- 模块级常量 `TAB_CYCLE: Partial<Record<ScreenplayBlockType, ScreenplayBlockType>>`
  承载上表映射（`note` 无条目）。
- `addKeyboardShortcuts()` 注册 `Tab` → `cycleBlockType()`。
- 命令 `cycleBlockType()`（注册进 Tiptap `Commands` 接口）：
  1. 取光标所在顶层块；无映射条目（`note`）→ 返回 `true`（拦截，无操作）。
  2. 块为空（`node.content.size === 0`）→ `setNode(targetType)`：
     保留原 `blockId`，类型特有属性回默认值（`characterCue.characterId → null`、
     `note.visibility → 'normal'`；`sceneHeading` 的 `sceneId`/`intExt` 等仅在
     转入 sceneHeading 时由默认值承担——见「转入 sceneHeading」）。
  3. 块有内容 → 在当前块后插入 `{ type: targetType, attrs: { blockId: createId('block') } }`
     空块，光标移到新块开头。

### 转入 `sceneHeading` 的特殊处理

`transition → sceneHeading` 时，sceneHeading 需要 `sceneId` 等属性。空块转换
（情形 2）直接给新 `sceneId: createId('scene')` 及其余默认值（`intExt: 'INT'`、
`locationId: null`、`timeOfDay: ''`、`status: 'draft'`）；插入新行（情形 3）
同样带这套默认属性。这与投影层「场景是 sceneHeading 块的派生投影」的架构一致，
无需调用 `createScene` 会话命令。

### 装配

在 `createScreenplayExtensions()`（`screenplay-commands.ts`）返回数组中加入
`ScreenplayTabCycleExtension()`。

## 数据流

`Tab` 按键 → Tiptap keyboard shortcut → `cycleBlockType()` → 一个 PM 事务
（转换或插入）→ LoroSyncPlugin 同步到 Loro 文档 → 撤销由 LoroUndoPlugin 覆盖
（一次 undo 回退整个 Tab 操作）。

## 边界与错误处理

- 光标不在任何已知剧本块内（理论上不会发生，文档只含剧本块）→ 返回 `false`，
  不拦截按键。
- `note` 块：返回 `true` 拦截，无操作。
- NodeView（`sceneHeading`/`characterCue` 的 React 表单）输入框内焦点：
  PM keymap 不触发，Tab 为原生焦点移动，不干预。

## 测试

扩展 `packages/screenplay-react/src/test/editor.test.ts`（vitest）：

- 空 action 按 Tab → 变 characterCue，`blockId` 不变。
- 有内容的 action 按 Tab → 原行不变，下方新增空 characterCue，光标在新块。
- 有内容的 dialogue 按 Tab → 下方新增 action（映射回绕）。
- transition 按 Tab → sceneHeading（带新 `sceneId`）。
- 空 sceneHeading 按 Tab → action（空场景被移除）。
- note 按 Tab → 文档无变化，按键被拦截。
