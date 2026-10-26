# 文字聚焦后格式菜单无法打开修复

## 根因

`BlockDragHandleView.update()` 在 focus、selection 和文档变化时都会调用 `hideHandle()`，导致 `hoveredPos` 被清空。文字聚焦后点击类型图标时，`onTypeClick` 因 `hoveredPos === null` 提前返回，菜单事件不会发出。

## 方案

让 `update(view, prevState)` 只在 `view.state.doc !== prevState.doc` 时隐藏 handle。focus 和 selection 更新保留当前块与类型按钮；插入、删除、转换和拖拽等真实文档变化继续走现有隐藏逻辑。

不修改菜单事件、转换或拖拽逻辑。

## 验证

- `block-drag-handle.test.ts` 回归测试：先显示类型按钮，再让编辑器文字聚焦并点击，断言 `dl-block-format-menu` 事件发出一次。
- 运行 block drag handle、FormatPanel、script-react 和全仓测试，以及类型检查。
