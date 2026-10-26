# 文字聚焦后格式菜单修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 文字聚焦后点击类型图标仍能打开格式菜单。

**Architecture:** 保留现有 handle 与菜单事件，仅让 handle 的 update 在真实文档变化时清空 hover 状态。

**Tech Stack:** TypeScript、ProseMirror、Vitest。

## Global Constraints

- focus/selection 更新不得清空 `hoveredPos`；真实文档变化继续隐藏 handle。
- 不修改菜单事件、转换或拖拽逻辑，不自动 commit、pull 或 push。

---

### Task 1: 按文档变化隐藏 handle

**Files:**
- Modify: `packages/script-react/src/extensions/block-drag-handle.ts`
- Test: `packages/script-react/src/test/block-drag-handle.test.ts`

**Interfaces:**
- Consumes: ProseMirror `PluginView.update(view, prevState)`。
- Produces: `hoveredPos` 仅在 `doc` 变化时清空。

- [x] **Step 1: Write the failing regression test**

创建编辑器并显示类型按钮，注册 `BLOCK_FORMAT_MENU_EVENT` 监听，执行：

```ts
editor.commands.focus()
typeHandle.click()
expect(onFormatMenu).toHaveBeenCalledTimes(1)
```

- [x] **Step 2: Verify the test fails**

Run: `npx vitest run --project script-react packages/script-react/src/test/block-drag-handle.test.ts -t 'opens the format menu after'`

Expected: FAIL，监听器调用次数为 0。

- [x] **Step 3: Apply the minimal fix**

改为：

```ts
update(_view: EditorView, prevState: EditorState) {
  this.ensureAttached()
  if (!this.dragged && this.editor.state.doc !== prevState.doc) this.hideHandle()
}
```

- [x] **Step 4: Run focused and regression tests**

Run: `npx vitest run --project script-react packages/script-react/src/test/block-drag-handle.test.ts`
Run: `npx vitest run --project script-react packages/script-react/src/test/format-panel.test.tsx`
Run: `pnpm --filter @dreamloom/script-react lint && pnpm test`

Expected: 聚焦后菜单事件发出一次；handle、菜单和全仓测试全部通过。
