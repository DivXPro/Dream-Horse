# 场景标题与角色 cue 结构化编辑设计

## 目标与边界

解决场景标题「编辑时（原文）与渲染时（格式化）位置不一致」的问题：把标题/角色 cue
的编辑从**自由文本**（`contentDOM` 显示原文）改为**结构化字段输入**——内/外、时间用
`select`，地点/角色用「文本输入 + 字典 select」复合组件。编辑态显示的字段即渲染的字段，
位置天然一致。

已确认的决策：

| 决策点 | 结论 |
| --- | --- |
| 编辑形态 | 场景标题完全结构化：I/O select + 地点复合 + 时间 select；角色 cue 角色复合 |
| 时间输入 | `select`（固定枚举：日/夜/黄昏/黎明/清晨/午后） |
| I/O select | 选项「内/外/内外」→ `intExt: INT/EXT/INT_EXT` |
| 地点/角色复合 | 文本输入（新建入字典 + 引用）或从外部字典 select（直接引用 id） |
| 字典联动 | 联动外部 `EntityDictionary`（`locationId`/`characterId` 引用） |
| 改动范围 | 场景标题 + 角色 cue 一起 |
| NodeView | 从纯 TS 类改为 **React NodeView**（`ReactNodeViewRenderer`） |
| 语义树 `text` | 由字段重建为**渲染形式**：`内. 旧货码头仓库 - 夜`（幂等渲染） |

硬约束：

- 编辑/渲染/数据三者的内/外标记与地点/时间文本完全一致，位置不跳变。
- 结构化编辑不改动 `format.ts` 的渲染输出（好莱坞 `内. {地点} - {时间}`、
  亚洲 `{地点} {时间} 内`、角色 cue 亚洲冒号）。
- 不改动「文档块引用 + 外部字典」架构（刚完成的实体外部化）。
- 未进入编辑态时，标题/角色 cue 的显示保持不变（格式化覆盖层）。

## 编辑交互

### 场景标题编辑态

```
[内 | 外 | 内外]   ← I/O select，映射 intExt
[地点复合输入]      ← 文本 + 从字典选，写 locationId
[日/夜/黄昏/黎明/清晨/午后] ← 时间 select，写 timeOfDay
```

### 角色 cue 编辑态

```
[角色复合输入]      ← 文本 + 从字典选，写 characterId
```

### 复合输入（地点/角色通用）

- 输入新文本 → `dictionary.upsertLocation/upsertCharacter({ id, name, createdAt })`
  创建实体，并写块引用（`locationId` / `characterId`）。
- 从 select 选已有条目 → 直接写引用 id。
- select 建议来源：`EntityDictionary.getLocations()/getCharacters()`（读接口）。

## 数据流

编辑字段变更（React 组件 `onChange`）→ dispatch 一个 PM 事务，在一个 `transaction`
内：

1. 更新块 attrs：`intExt` / `locationId` / `timeOfDay` / `characterId`。
2. 新地点/角色文本：先 `dictionary.upsert*`（外部字典，不参与 Loro undo），再写引用。
3. 重建 `text`（数据层，渲染形式）：
   - 场景标题：`{中文短标记}. {地点名} - {时间}`，如 `内. 旧货码头仓库 - 夜`
     —— 地点名来自复合输入的结果：选中字典条目用 `dictionary.getLocation(id)?.name`，
     新建时用用户输入的文本；时间来自时间 select。
   - 角色 cue：`{角色名}` —— 同地点规则（字典条目名或新建输入文本）。

`text` 为渲染形式后，渲染函数须幂等：

- `parseHeadingFields` 需支持短标记 `内./外./内外.` 解析（当前只支持
  `内景|外景|内外景|INT.|EXT.|INT/EXT.`），使 `renderSceneHeadingText(text, format)`
  对重建后的 text 幂等。

## NodeView 重构（React）

- `SceneHeadingNodeView` / `CharacterCueNodeView` 从纯 TS 类改为 React 组件
  （`ReactNodeViewRenderer`）。
- 编辑态渲染结构化组件（I/O select、时间 select、复合输入）；非编辑态保持
  当前格式化覆盖层显示（`formattedSpan`）。
- `contentDOM` 保留（PM 定位/聚焦所需）；编辑态被结构化 UI 承载，不依赖
  contentDOM 的自由文本输入。

## 新组件/常量

- 编辑组件：`SceneHeadingEditor`（I/O select + 地点复合 + 时间 select）、
  `CharacterCueEditor`（角色复合）。
- 固定枚举常量：`TIME_OF_DAY_OPTIONS = ['日','夜','黄昏','黎明','清晨','午后']`、
  `INT_EXT_OPTIONS = ['内','外','内外']`。
- 复合输入组件 `EntityPickerInput`（文本输入 + 字典建议 select），地点/角色复用。

## 渲染（保持不变）

- `renderSceneHeadingText`：好莱坞 `内. {地点} - {时间}`；亚洲 `{地点} {时间} 内`。
- `renderCharacterCueText`：亚洲格式角色名追加 `：`。

## 应用位置

- `packages/screenplay-react/src/extensions/screenplay-nodes.ts`（React 化 + 编辑组件）
- `packages/screenplay-react/src/editor/format.ts`（`parseHeadingFields` 支持短标记）
- `packages/screenplay-react/src/components/` 或 extensions 下新增编辑组件
- `packages/screenplay-core` 不需要改（实体字典/块引用架构不变）

## 测试与验收

| 层级 | 验收 |
| --- | --- |
| 单测 `format.test.ts` | `parseHeadingFields('内. 旧货码头仓库 - 夜')` 解析成功；`renderSceneHeadingText` 对重建 text 幂等 |
| NodeView/编辑组件 | 编辑态渲染 I/O select + 时间 select + 地点复合；字段变更更新 attrs 与 text；新建地点进字典并写引用 |
| E2E | 点击标题进入编辑 → 用 select 改内/外 → 失焦后渲染与编辑显示一致（无位置跳变）；新建角色进字典 |
| 回归 | 未编辑的标题渲染不变；导出文本为渲染形式 |

## 非目标

- 不做地点的模糊匹配/联想（复合输入仅精确文本 + 字典建议）。
- 不做角色/地点的删除、合并。
- 不改 `apps/web` 的编辑体验（复用 `ScriptEditor` 即自动获得新编辑组件）。
- 不做富文本样式（加粗/颜色）编辑。
