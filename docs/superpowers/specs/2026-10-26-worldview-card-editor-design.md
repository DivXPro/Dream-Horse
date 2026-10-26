# 世界观卡片编辑器设计

## 目标

将现有世界观条目列表升级为可直接编辑、可通过标题行拖拽排序的卡片网格，并使用 `dnd-kit` 提供顺滑的拖拽动画和键盘可访问性。保留新建设定、官方模板、持久化、Agent/SSE 和删除二次确认能力。

## 已确认交互

- 设定以响应式卡片网格呈现，每张卡片是独立文字块。
- 标题与正文可直接在卡片内编辑；已有条目不再打开编辑 Sheet。
- 编辑使用本地草稿，失焦后保存，避免每次按键都发起服务端写入。
- 标题必须 trim 后非空；空白标题失焦时恢复上一次有效值，不写入非法 DTO。
- 新建仍使用现有 `WorldSettingEditSheet`，只有保存才创建条目。
- 标题行是拖拽手柄，显示 `GripVertical`；标题输入框、正文和删除按钮不绑定拖拽监听器。
- 删除使用右上角 `Trash2` 图标，默认弱化/隐藏，卡片 hover、焦点进入或按钮自身 focus-visible 时显示；点击后沿用现有 AlertDialog 二次确认。
- 移除已有卡片上的“编辑”“上移”“下移”按钮。

## 拖拽方案

新增依赖：

```text
@dnd-kit/core
@dnd-kit/sortable
@dnd-kit/utilities
```

采用以下组件与策略：

- `DndContext` 管理拖动生命周期。
- `PointerSensor` 设置 6px 激活距离，避免点击或选择文字被误判为拖拽。
- `KeyboardSensor` 配合 `sortableKeyboardCoordinates` 支持键盘排序。
- `SortableContext` 使用 `rectSortingStrategy`，匹配响应式网格。
- 每个卡片组件通过 `useSortable({ id })` 获得 transform、transition、listeners 和 attributes；拖拽监听器只挂在标题行的手柄区域。
- `DragOverlay` 展示被拖卡片预览，原卡片降低视觉权重；拖动结束后清理状态。
- `closestCenter` 计算目标，`onDragEnd` 根据 `active.id` 和 `over.id` 重排。
- 使用现有中文界面和 Tailwind 状态类，过渡遵循项目动效规范，不做夸张弹跳或大面积动画。

拖拽只改变顺序，不修改条目的 ID、标题、正文或 `createdAt`。重排后将显示顺序规范化成连续 `sortOrder`，只写入顺序发生变化的条目，沿用现有按 ID 串行持久化与失败收敛。

## 组件边界

- `WorldviewView`：保留模板、新建和删除确认；负责 Store 订阅、模板追加、拖拽结束后的顺序写入。
- 新增 `WorldSettingCard`：负责单张卡片的 `useSortable`、标题行手柄、内联编辑草稿、失焦保存和删除入口。
- 新增 `WorldSettingCardGrid`：负责 `DndContext`、传感器、碰撞检测、`SortableContext` 与 `DragOverlay`，不直接访问 Server。
- `WorldSettingEditSheet`：仅用于新建设定，移除已有条目的编辑调用。
- `worldview/ordering.ts`：复用稳定排序；增加纯 `moveWorldSettingTo(settings, activeId, overId)`，返回连续 `sortOrder`，便于独立测试。

## 状态与异常处理

- 外部 Store 更新且卡片没有正在编辑的对应字段时，卡片显示最新值；正在编辑的草稿不被每次通知强制覆盖。
- 失焦保存保留条目的 `id`、`sortOrder`、`createdAt` 和另一字段的最新值。
- 拖动到原位置、拖放到无效目标或取消拖拽时不写 Store。
- 删除前必须确认；取消不改变数据。
- 拖拽和编辑仍通过 `EntityStore` 写入，继承服务端顺序、失败回滚和 refresh reconciliation，不新增第二套持久化通道。

## 测试与验收

- 纯函数：目标前/后移动、跨网格位置重排、无效目标、连续 `sortOrder`、输入不变性。
- 卡片：标题/正文直接编辑、失焦保存、元数据保留、空白标题恢复、草稿不被无关订阅重置。
- 拖拽：标题手柄可启动，正文/删除不启动；`onDragEnd` 产生正确顺序并只写变化项。
- 删除：图标按钮的可访问名称、hover/focus 样式类、确认删除与取消。
- 回归：新建 Sheet、模板追加、导航计数、现有 Server/Agent/Core 测试不受影响。
- 运行 Web 聚焦测试、`pnpm lint`、`pnpm build`、`pnpm test`。
- 使用真实浏览器检查网格内多位置拖拽、动画、卡片直接编辑、刷新后顺序与内容保持、hover 删除及二次确认。
