# 场次块三段连续输入设计

## 背景与目标

新建空 `sceneHeading` 时，`SceneHeadingView` 通过连续输入会话按格式顺序打开三个字段：
选择会提交并推进，中间字段 Tab 会跳过且不提交。后续修正明确末项行为及手动编辑的
caret 位置：

- 连续流程末项选择或 Enter 后，应插入剧本次序中的下一块 `action`，而不是新场次。
- 末项 Tab 应恢复块类型循环，将当前 `sceneHeading` 原地转换为 `action`，不新建块。
- 既有场次手动编辑仍不新建块，但末项选择或 Enter 后 caret 应位于当前标题尾部。

已确认的决策：

| 决策点 | 结论 |
| --- | --- |
| 流程入口 | 新建空场次自动进入连续输入 |
| 字段顺序 | 好莱坞 `内/外 → 地点 → 时段`；亚洲 `地点 → 时段 → 内/外` |
| 中间字段选择 | 提交该字段并进入下一字段 |
| 中间字段 Tab | 只跳过，不提交当前值、未确认高亮项或地点草稿 |
| 连续流程末项选择 / Enter | 保存末项，在当前场次后插入空 `action`，caret 进入新块 |
| 连续流程末项 Tab | 不保存末项，当前 `sceneHeading` 原地转换为 `action`，不新增块 |
| 既有场次末项选择 / Enter | 保存并关闭，不新建块；caret 移到当前标题尾部 |
| 既有场次末项 Tab | 按原块类型循环，将当前 `sceneHeading` 转换为 `action` |
| Esc / 点击外部 | 终止连续流程，不新建块；此前已经确认的字段保留 |
| Shift+Tab | 不新增行为，维持现状 |

## 实现方式

采用 **`SceneHeadingView` 统一拥有连续输入流程**，选择器只报告明确的用户意图。
末项收尾复用现有 ProseMirror/Tiptap 块命令，不直接操作 DOM 焦点。

备选方案及取舍：

1. **按编辑模式分别收尾，复用现有块命令（采用）**：连续末项选择调用
   `insertNextBlock()`，末项 Tab 调用 `cycleBlockType()`，手动提交关闭后恢复标题尾部
   caret。语义与既有剧本块映射一致。
2. **给 `insertNextScene` 增加目标类型参数**：命令名称与行为不一致，还需单独处理
   Tab 的原地转换，排除。
3. **直接操作 DOM 焦点和选区**：容易与 ProseMirror 文档选区不同步，排除。

## 组件与职责

### `SceneHeadingView.tsx`

保留 `editingField`、连续队列和字段 generation 防串扰机制：

- 新建块消费 `autoEditBlock` 标记后建立连续会话，顺序与三个字段的视觉顺序一致。
- 中间字段 `onChange` 成功应用后推进到下一字段。
- 连续末项 `onChange` 后的关闭调用现有 `insertNextBlock()`；在 `sceneHeading` 上它的
  既定映射就是插入空 `action`，并将 caret 移入新块。
- 中间字段 Tab 不调用 `apply`，只推进；地点草稿不会写入字段或字典。
- 连续末项 Tab 不调用 `apply`，关闭当前编辑并调用 `cycleBlockType()`；在当前场次上
  按原映射原地转换为 `action`。手动末项未传 `onTab`，继续由全局 popup Tab 监听执行
  同一命令。
- 手动点击既有场次字段时不建立连续会话。手动提交关闭后不新建块，使用最新节点位置
  和 `node.nodeSize` 将 ProseMirror selection 移到 `pos + node.nodeSize - 1`，并聚焦编辑器。
- Esc、外部点击和旧字段的延迟/重复关闭仍按现有规则处理，不触发任何末项动作。

### `OptionSelect.tsx` / `EntityCombobox.tsx`

保持现有 picker 契约：

- `onTab` 可选；弹层携带 `data-tab-skip` 时，全局 `popupTabCycle` 放行，由 NodeView
  决定中间跳过或末项转换。
- Tab 不触发 `onChange`，也不提交 Combobox 草稿。
- 连续流程 `commitOnOutsidePress=false`，外部点击丢弃草稿并终止；手动编辑保持
  outside-commit。
- Enter、点击选项、Esc 的既有语义不变。

### 编辑器命令

- 连续末项选择复用 `insertNextBlock()`，不修改其 `sceneHeading → action` 映射。
- 末项 Tab 复用 `cycleBlockType()`，不修改其 `sceneHeading → action` 原地转换和派生
  文本清理规则。
- 删除不再使用的 `insertNextScene` 命令、类型声明和专属测试，避免留下错误的公开入口。
- 所有文档变更继续走 ProseMirror/Loro 事务，不引入 server 写操作或数据库改动。

## 数据流

### 中间字段

`选择值 → onChange → applySceneHeadingFields 更新当前节点 → 关闭当前弹层 → 下一字段`

`Tab → picker 阻止默认行为且不提交 → NodeView 推进到下一字段`

### 连续流程末项选择 / Enter

`确认末项 → 更新当前场次 → insertNextBlock → 当前场次后插入空 action → caret 进入 action`

不标记 `autoEditBlock`，因此新 action 不打开任何 picker。

### 末项 Tab

`Tab → 不提交末项 → cycleBlockType → 当前 sceneHeading 原地转换为 action`

不新增块；手动编辑由全局 popup Tab 监听执行，连续编辑由 NodeView 显式执行。

### 既有场次手动提交

`确认末项 → 更新当前场次 → 关闭弹层 → selection 移到当前标题末尾 → 聚焦编辑器`

不插入或转换任何块。

## 边界与错误处理

- 中间 Tab 跳过的字段保持原值，不能使用当前高亮项或草稿补齐。
- 此前已选择字段不因后续 Esc 或点击外部而回滚；末项 Tab 的类型转换则遵循既有整块
  转换语义。
- 末项 `insertNextBlock()` 或 `cycleBlockType()` 失败时不假装成功；保留当前已提交字段并
  结束编辑，不额外操作其他块。
- 连续流程中间字段禁止全局 `popupTabCycle` 抢先转换；末项转换只能由明确的末项路径触发。
- 既有场次手动编辑不自动串联、不新建块；普通场次尾部 caret 的 Tab/Enter/Backspace 行为不变。
- 外部注入 picker 的可选 props 与 `data-tab-skip` 契约保持不变。

## 测试与验收

### Vitest / Testing Library

更新 `auto-edit.test.tsx`、`heading-editor.test.tsx`、`tab-cycle.test.ts` 和注入 picker 测试：

1. 连续完成末项后新增空 `action`，不是 `sceneHeading`；caret 在新 action，无 picker。
2. 中间字段 Tab 不保存高亮项或地点草稿，仍按格式顺序推进。
3. 连续末项 Tab 不提交末项、不增加块数，当前块从 `sceneHeading` 原地变为 `action`。
4. 既有场次手动末项选择后块数不变，caret 位于 `headingPos + nodeSize - 1`。
5. Esc 和点击外部不建块，已确认字段保留；旧字段重复关闭不串扰。
6. 亚洲格式按 `地点 → 时段 → 内/外` 推进，末项规则相同。
7. 普通场次 caret 上的 Tab 仍按原规则转换为 action。
8. 删除 `insertNextScene` 后类型检查通过，无残留调用。

### Playwright

更新 `scene-heading-continuous.spec.ts` 并运行相关回归：

- 全键盘完成新建场次后，断言下一块为空 action、无新场次、无 picker，可直接输入动作文本。
- 中间地点草稿按 Tab 不保存；末项 Tab 断言场次数不增、当前块原地转为 action。
- 既有场次手动末项选择后，按 Enter 应利用标题尾部 caret 插入 action，验证 caret 不在头部。
- Esc 关闭弹层后不新增块；既有结构化编辑、Enter 和 placeholder 回归保持通过。

### 回归验证

运行 `script-react` 单元测试、类型检查、构建、相关 Playwright 和应用级写作流程；最终用
真实浏览器分别验证连续末项选择、连续末项 Tab、既有场次末项 caret 三条路径。

## 非目标

- 不支持 Shift+Tab 反向推进。
- 不让既有场次手动编辑自动串联或新建块。
- 不改变普通块 Tab 类型循环、Enter 下一块映射或撤销架构。
- 不新增地点模糊匹配、字典管理或服务端 API。
