# 世界观卡片布局与编辑样式调整设计

## 目标

在保留 dnd-kit 拖拽、动画、持久化、Agent/SSE 和删除二次确认的前提下，将世界观卡片调整为每行两列、名称只读、隐藏拖拽图标、正文无显性输入框外观的编辑块，并简化新建流程为只录入名称。

## 已确认交互

- 桌面端每行固定 2 列，窄屏降为 1 列。
- 名称使用只读标题，不提供卡片内名称编辑。
- 隐藏 `GripVertical`，整个标题行作为拖拽手柄，并保留键盘排序能力。
- 正文继续使用 `Textarea`，但去除边框、背景、阴影和传统输入框视觉；显示为普通文字块。
- 聚焦正文时只保留轻微焦点提示，不恢复输入框外观。
- 新建 Sheet 只包含“设定名称”；保存时 `content: ''`，之后直接在卡片中补充正文。
- 删除仍为右上角 hover/focus 显示的 `Trash2`，并保留 AlertDialog 二次确认。

## 组件调整

### `WorldSettingCardGrid`

将当前自动填充列改为 `grid-cols-1 md:grid-cols-2`，保留 `rectSortingStrategy`、DndContext、DragOverlay 和间距。拖拽仍按显示顺序更新连续 `sortOrder`。

### `WorldSettingCard`

- 用 `CardTitle` 展示 `setting.name`，删除名称 `Input`、名称草稿及 `saveName`。
- `CardHeader` 整体绑定 `useSortable` 的 attributes/listeners，使用 `cursor-grab active:cursor-grabbing`，不再渲染手柄图标。
- 标题行保留可访问的拖拽名称和键盘操作；删除按钮的指针按下不启动拖拽。
- 正文保留单一 `content` 草稿，失焦时仅在内容变化时调用 `onChange({ ...setting, content })`，保留 ID、名称、sortOrder 和 createdAt。
- 外部 Store 更新在正文未聚焦时同步；聚焦期间不覆盖用户草稿。
- `Textarea` 使用透明背景、无边框、无阴影、无水平/垂直装饰的样式，文本颜色和排版与卡片普通正文一致；placeholder 为“补充这个世界观设定…”。
- 删除按钮继续绝对定位于右上角，hover/focus 显示并触发 `onDelete(setting)`，不直接删除 Store。

### `WorldSettingEditSheet`

仅用于新建，因此删除 `setting` prop 和编辑分支。表单只保留名称输入，保存创建 `{ id, name: name.trim(), content: '', sortOrder: 下一连续值, createdAt }`。名称为空仍禁止保存，取消仍不写入。

`WorldviewView` 新建调用同步改为不含 `setting` 的 Sheet API；已有条目编辑、重排和删除路径不变。

## 异常与兼容性

- 空白正文允许保存，满足新建后先空着的需求。
- 未修改正文时失焦不写 Store。
- 拖拽取消、原位置或无效目标不写 Store。
- 名称只读不影响 Agent 对名称的局部更新；Agent 更新后，未聚焦卡片显示新名称。
- 不修改 DTO、Server、数据库、Agent 工具或持久化通道。

## 测试与验收

- 卡片不再渲染名称输入框，名称以标题展示。
- 标题行拥有拖拽监听器，正文与删除按钮不启动拖拽；不存在 GripVertical 图标。
- 正文失焦保存、未变不写、空白允许、元数据保留和外部更新同步。
- 新建 Sheet 只有名称字段，创建后 `content === ''`；取消不创建。
- 桌面网格为 `md:grid-cols-2`，窄屏为 `grid-cols-1`。
- 删除 hover/focus 样式与二次确认保持不变。
- 运行 Web 聚焦测试、`pnpm lint`、`pnpm build`、`pnpm test`。
- 真实浏览器验证两列布局、只读标题、隐藏手柄、正文无输入框外观、名称-only 新建、拖拽与刷新持久化。
