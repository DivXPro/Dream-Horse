# 选项弹层（Option Popover）设计

## 背景与目标

结构化标题编辑中，凡需要「从选项中选择」的输入，目前直接把显示内容原地替换成原生表单控件：

- 场景标题的内景/外景（`I/O`）与时段：原地换成 `<select>`
  （`SceneHeadingView.tsx`）。
- 场景标题的地点、角色 cue 的角色：原地换成 `EntityPickerInput`
  （input + `<datalist>`，`heading-editor/EntityPickerInput.tsx`）。

本次改造：编辑态下显示内容保持段落文本样式不变，**在其所在位置下方弹出选项框**
进行选择，交互对齐 Laper。

已确认的决策：

| 决策点 | 结论 |
| --- | --- |
| 组件库 | **Base UI**（`@base-ui/react`，MUI 团队的 unstyled 原语库；后续可与 shadcn 风格的 Base UI 注册表结合） |
| 样式方案 | 不用 Tailwind；弹层样式写入现有纯 CSS `packages/screenplay-react/src/styles.css` |
| 改造范围 | 全部四处：场景标题 I/O、时段、地点，角色 cue 的角色 |
| 固定选项（I/O、时段） | Base UI `Select`，trigger 保持现有段落文本外观 |
| 实体（地点、角色） | Base UI `Combobox`，**搜索输入框在弹层内部**（input-inside-popup）+ 字典选项 + 输入新名直接创建（仿 Laper） |
| 弹层挂载位置 | 弹层 DOM **portal 到 document.body**，不属于渲染内容；NodeView 的 focusout/blur 逻辑把焦点落入 `.dl-option-popup` 视为未离开（`popup-focus.ts` 的 `isInternalFocusTarget`） |
| 关键约束：不在编辑器内产生 DOM 变更 | 内联输入框方案（input 在标题里）会让 Base UI focus manager 把 aria-hidden 递归打到编辑器每个块上，PM domObserver 受理后 reconcile 并重建后续 node view、重置其 React 编辑态（表现为「第 2、3 场的选择框打不开」）。input-inside-popup 下避免集不含编辑器内元素，编辑器 DOM 零变更 |
| `EntityPickerInput` | 废弃删除 |

## 交互语义

### 打开与关闭

- 点击场景标题/角色 cue 中的对应文本段 → 进入编辑态，弹层在该段下方打开。
- 弹层 DOM portal 到 document.body；`SceneHeadingView`/`CharacterCueView` 的
  `focusout`/editor `blur` 处理统一经 `isInternalFocusTarget` 判断——焦点落在
  wrapper 内或任何打开的 `.dl-option-popup` 内都视为未离开，不会误关编辑态。

### 固定选项（I/O、时段）

- 点击选项或 `Enter` → 立即应用并关闭弹层，退出该字段编辑态。
- `Esc` → 取消，不修改值。

### 实体（地点、角色）

- 弹层顶部为搜索输入框，随输入过滤字典选项；下方为匹配的实体列表。
- 点击某选项 → 应用该实体（`{ id }`）并关闭。
- 输入的名字无匹配时按 `Enter`（或点击「创建」项）→ 以新名字创建
  （`{ name }`，由调用方 upsert 进字典）并关闭。
- 点击弹层外部 → **提交当前输入**（空输入按现有 null 保护逻辑处理）并关闭。
- `Esc` → 取消，恢复打开前的值。
- 沿用现有语义：trim 后精确匹配已有条目时优先复用 `{ id }`，不重复建实体；
  角色/地点不接受 null 的保护逻辑（`SceneHeadingView.handleLocationChange`、
  `CharacterCueEditor` 中的同名保护）保留不变。

### 值显示

- 非编辑态的显示完全不变（现有的 `dl-heading-segment` 按钮文本）。
- 编辑态下 trigger 继承段落字体样式，视觉上仍是标题文本的一部分；搜索
  输入框在弹层内顶部，弹层浮于字段下方。

## 组件

### 依赖

`packages/screenplay-react` 新增 dependency：`@base-ui/react`
（`pnpm --filter @dreamloom/screenplay-react add @base-ui/react`）。

### `SceneHeadingView.tsx`

- I/O、时段两处 `<select>` 替换为 `OptionSelect`（Base UI `Select`）：
  - `Select.Trigger` 渲染为与 `dl-heading-segment` 同外观的文本段；
  - `Select.Popup`/`Select.Positioner` 经默认 Portal 挂到 document.body，
    定位到 trigger 下方（`alignItemWithTrigger: false`）。
  - `onValueChange` 即现有 `apply({ intExt })` / `apply({ timeOfDay })`。
  - 时段的「当前值不在预设选项中」兜底（`timeOptions` 动态追加）保留。
- 地点 `EntityPickerInput` 替换为新的 `EntityCombobox`。

### `EntityCombobox.tsx`（新文件，替代 `EntityPickerInput.tsx`）

`packages/screenplay-react/src/extensions/heading-editor/EntityCombobox.tsx`，
props 在 `EntityPickerInput` 基础上增加 `onClose` 与 `defaultOpen`：

- trigger 为段落文本外观的按钮（显示当前值），点击后弹层在下方打开；
  **搜索输入框在弹层内部**（Base UI Combobox 的 input-inside-popup 模式），
  弹层列字典条目；输入无匹配时提供「创建『xxx』」项。
- `defaultOpen`：场景标题传 true（点击字段即打开）；角色 cue 不传
  （光标进入 cue 即挂载编辑器，不应自动弹；点击 trigger 才打开）。
- `Combobox.Popup` 传 `finalFocus={false}`：关闭时焦点不归位 trigger，
  焦点掉落触发 wrapper focusout 自然结束编辑态。
- `onChange` 语义与现状一致：`{ id }` 选已有、`{ name }` 新建、`null` 清空
  （调用方按 null 保护逻辑处理）；点弹层外部提交当前输入，Esc 取消。

### `screenplay-nodes.ts`

- 两个结构化 node view 增加 `ignoreMutation` 选项
  （`ignoreNonContentMutation`）：凡不涉及 contentDOM（原始文本）的 DOM
  变更——包括 focus 进入内部控件产生的 selection 记录、弹层在 wrapper 上
  打的标记属性——一律让 ProseMirror 忽略，杜绝 reconcile 重建 node view
  重置编辑态这一类问题。

### `CharacterCueEditor.tsx`

- 角色字段的 `EntityPickerInput` 换成 `EntityCombobox`，其余逻辑不变。

### 样式（`styles.css`）

- 新增弹层样式：`dl-select-popup` / `dl-combobox-popup` 等——浅色面板、
  细边框、圆角、阴影、选项 hover/高亮态；宽度跟随 trigger 或取内容自适应。
- trigger/输入框样式对齐 `dl-heading-segment`（继承字体、无边框背景）。

## 数据流

点击文本段 → `setEditingField(...)` 进入编辑态 → 弹层打开（DOM 在 body，
焦点判断经 `isInternalFocusTarget`）
→ 选择/输入 → `onChange`/`apply(...)` → 更新节点 attrs → PM 事务 →
LoroSyncPlugin 同步 → 撤销由 LoroUndoPlugin 覆盖（与现状一致）。

## 边界与错误处理

- 弹层内 `Esc`/点外部只结束当前字段编辑，不产生节点事务（取消路径）。
- 实体创建沿用 trim + 精确匹配复用逻辑；空输入按调用方 null 保护处理。
- 字典条目多时按输入过滤；未输入时全量列出（条目量小，不做虚拟滚动）。
- 弹层挂在 body、不属于渲染内容：打开/关闭不改变标题行布局（e2e 用
  boundingBox 断言守护）；弹层不得在编辑器 DOM 内产生任何属性/结构变更
  （e2e 用「第 2、3 场地点可正常打开选择框」的回归用例守护）。

## 测试

- 更新 `packages/screenplay-react/src/test/heading-editor.test.tsx`：
  `EntityPickerInput` 的 datalist 断言改为 `EntityCombobox` 的
  「过滤选项 / 选已有条目得 `{ id }` / 输新名得 `{ name }` / 空输入得 `null`」。
- 更新 e2e `packages/screenplay-react/playground/e2e/structured-heading.spec.ts`：
  原地 `select` 的断言（如 `page.locator('.dl-scene-heading select')`）改为
  「点击文本段 → 弹层出现 → 点选项应用 → 弹层关闭」。
- 补充 e2e：`Esc` 取消不改值、点外部提交当前输入。
