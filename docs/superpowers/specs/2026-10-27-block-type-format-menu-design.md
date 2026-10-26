# 块类型图标与格式下拉菜单

## 目标

在块左侧的六点拖拽 handle 前增加当前块类型图标，并与 handle 一样仅在 hover 当前块时显示。点击类型图标打开格式下拉菜单，仅转换该块；圈选文本时不再显示原气泡格式栏。

## 交互

- 左侧顺序为类型图标、六点拖拽 handle，两者复用现有 hover 显隐与延迟隐藏逻辑。
- 类型图标使用现有 Lucide 映射，并提供格式名称 `title` 和中文 `aria-label`；无注入图标的消费者显示格式名首字作为回退。
- 点击类型按钮不改变拖拽行为，向编辑器发出包含 `blockId`、文档位置和按钮矩形的事件。
- 菜单列出八种格式，使用“图标 + 中文名 + 当前格式 radio 选中态”。选择后仅转换事件对应的块并关闭菜单。
- 删除原有圈选文本触发气泡的显示、定位和隐藏逻辑，不再出现气泡格式栏。

## 实现

### 通用 `script-react`

- `block-drag-handle.ts` 新增独立类型按钮，与 drag handle 一起 attach、position、hide 和 destroy；点击发出 `dl-block-format-menu` 事件。
- `BlockDragStyles` 增加 `typeIcon?: (type: ScriptBlockType) => string` 与可选 `typeHandle` 样式，注册合并规则沿用现有 blockDrag。
- `FormatPanel.tsx` 改为事件驱动：读取目标块和按钮位置，通过现有 `formatPanel` 注入点提供 `open`、`anchor`、`onOpenChange`、`blockTypes`、`current` 和 `convert`。转换前重新定位到目标块，避免误改之前的选区。
- CSS 增加类型按钮的绝对定位、z-index、hover 显隐和主题一致的外观。

### 应用 `apps/web`

- 提取共享 Lucide 映射，使用 `renderToStaticMarkup` 为类型按钮生成 SVG。
- `ScriptFormatPanel` 改为受控 `DropdownMenu`：使用按钮矩形对应的隐藏定位 trigger，菜单内容使用 `DropdownMenuRadioGroup/RadioItem`。
- `main.tsx` 同时注册 `formatPanel` 和 `blockDrag.typeIcon`。

## 验证

- drag handle 测试：hover 时类型按钮与六点按钮同时显示，类型 SVG 正确，隐藏和销毁同步。
- FormatPanel 测试：圈选文本不出现气泡；点击类型按钮出现菜单；只转换目标块并关闭。
- 应用组件测试：八种 radio 菜单项、当前格式 `aria-checked`、点击转换和 light/dark 样式。
- 运行相关测试、类型检查、构建和全仓测试；浏览器验证 hover、菜单、转换和两种主题。
