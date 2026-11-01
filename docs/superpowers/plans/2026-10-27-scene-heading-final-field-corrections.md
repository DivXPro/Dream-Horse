# 场次块末项行为修正 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修正连续末项选择、末项 Tab 和既有场次手动提交后的块行为与 caret 位置。

**Architecture:** `SceneHeadingView` 继续拥有连续队列和字段 generation。末项选择复用 `insertNextBlock()` 创建 action，末项 Tab 复用 `cycleBlockType()` 原地转换；手动提交关闭后单独恢复 ProseMirror 标题尾部 selection。删除不再使用的 `insertNextScene`。

**Tech Stack:** React 19、Tiptap/ProseMirror、Base UI、TypeScript、Vitest、Testing Library、Playwright。

## Global Constraints

- 连续末项选择/Enter：保存末项，在当前场次后插入空 `action`，caret 进入新块，不打开 picker。
- 连续末项 Tab：不保存末项，当前 `sceneHeading` 原地转换为 `action`，不新增块。
- 既有场次手动末项选择/Enter：不新建块，caret 移到当前标题尾部。
- 中间 Tab 仍只跳过，不提交高亮项或地点草稿；Esc/外部点击、防重复关闭和注入 picker 契约不变。
- 不改变普通块 Tab 类型循环、Enter 下一块映射、Backspace 或撤销架构。
- 删除 `insertNextScene` 及其类型声明、实现、专属测试和全部调用。
- 不新增依赖、server 写操作或数据库改动；保留用户主工作区已有未提交改动。

---

### Task 1: 连续末项选择创建 action，末项 Tab 原地转换

**Files:**
- Modify: `packages/script-react/src/extensions/SceneHeadingView.tsx:119-246`
- Modify: `packages/script-react/src/extensions/script-tab-cycle.ts:68-76,201-224`
- Test: `packages/script-react/src/test/auto-edit.test.tsx`
- Test: `packages/script-react/src/test/picker-injection.test.tsx`
- Test: `packages/script-react/src/test/tab-cycle.test.ts:277-328`

**Interfaces:**
- Consumes: 现有 `insertNextBlock()`、`cycleBlockType()` 和连续队列 `autoQueueRef`。
- Produces: 末项选择/Tab 的新语义；不再存在 `editor.commands.insertNextScene()`。

- [ ] **Step 1: 将连续选择与 Tab 测试改为新期望并确认 RED**

在 `auto-edit.test.tsx` 的连续选择用例中，把末项后的断言改为：

```tsx
expect(oldSegments).toEqual(['外', '旧货码头', '夜'])
expect(editor.state.doc.childCount).toBe(childCount + 1)
const inserted = editor.state.doc.lastChild!
expect(inserted.type.name).toBe('action')
expect(inserted.textContent).toBe('')
expect(editor.state.selection.$from.node(1)).toBe(inserted)
expect(popupOpen()).toBe(false)
editor.destroy()
```

将 Tab 用例重命名为 `Tab skips middle fields and converts the current heading on the last field`，末项断言改为：

```tsx
const originalBlockId = original().attrs.blockId
const childCount = editor.state.doc.childCount
fireEvent.keyDown(night, { key: 'Tab' })
await nextTick()
await nextTick()
expect(original().type.name).toBe('action')
expect(original().attrs.blockId).toBe(originalBlockId)
expect(original().textContent).toBe('')
expect(editor.state.doc.childCount).toBe(childCount)
expect(editor.state.doc.lastChild?.type.name).not.toBe('sceneHeading')
expect(popupOpen()).toBe(false)
editor.destroy()
```

在 `picker-injection.test.tsx` 的重复关闭用例末尾，将“fresh scene block”断言改为：

```tsx
expect(editor.state.doc.childCount).toBe(childCount + 1)
expect(editor.state.doc.lastChild?.type.name).toBe('action')
expect(editor.view.dom.querySelector('[data-testid="stub-select"]')).toBeNull()
editor.destroy()
unregister()
```

Run: `npx vitest run packages/script-react/src/test/auto-edit.test.tsx packages/script-react/src/test/picker-injection.test.tsx`
Expected: FAIL；当前实现仍创建 sceneHeading 并打开下一 picker。

- [ ] **Step 2: 分离末项选择与末项 Tab 的收尾命令**

`advanceContinuousField` 的末项分支改为：

```tsx
closeHandledRef.current = true
setEditingField(null)
return editor.commands.insertNextBlock()
```

`handleFieldTab` 改为显式区分中间和末项：

```tsx
const handleFieldTab = (gen: number) => {
  if (gen !== fieldGenRef.current) return
  const remaining = autoQueueRef.current
  if (remaining === null) return
  closeHandledRef.current = true
  if (remaining.length === 0) {
    autoQueueRef.current = null
    appliedRef.current = false
    setEditingField(null)
    editor.commands.cycleBlockType()
    return
  }
  advanceContinuousField()
}
```

同步更新函数附近注释：末项选择创建 action，末项 Tab 原地转换；不得再描述为创建新场次。

- [ ] **Step 3: 更新末项失败测试，覆盖 insertNextBlock 的 range 拒绝路径**

将 `ends the flow and keeps committed fields when the final scene insertion fails` 重命名为 `ends the flow and keeps committed fields when final action insertion fails`。把 `moveSelectionOutsideHeading` 重命名为 `createRangeSelection`（注册和 `off` 处同步改名），并在最后一次 apply 的 update 中制造 range selection：

```tsx
const createRangeSelection = () => {
  editor.off('update', createRangeSelection)
  editor.commands.setTextSelection({ from: originalPos + 1, to: originalPos + 2 })
}
```

删除该用例中“selection 位于 action”的断言，保留已提交字段、块数不变、popup 关闭及无新 picker 的断言。`insertNextBlock` 对非空 selection 返回 false，正是本用例要覆盖的失败路径。

- [ ] **Step 4: 删除 insertNextScene 及专属测试**

从 `script-tab-cycle.ts` 删除：

```tsx
insertNextScene: () => ReturnType
```

以及 `addCommands()` 中完整的 `insertNextScene` 实现和上方注释。从 `tab-cycle.test.ts` 删除整个：

```tsx
describe('insertNextScene 在当前场次后插入空场次', () => {
  // 包含原插入、非场次拒绝、range 拒绝三个用例的完整 describe
})
```

同时删除该文件仅为这些用例保留的 `autoEditBlockKey` import；其他测试仍使用的 helper 不得删除。

Run: `npx vitest run packages/script-react/src/test/auto-edit.test.tsx packages/script-react/src/test/picker-injection.test.tsx packages/script-react/src/test/tab-cycle.test.ts`
Expected: PASS。

Run: `pnpm --filter @dreamloom/script-react lint`
Expected: 无 `insertNextScene` 残留或类型错误。

- [ ] **Step 5: Commit**

```bash
git add packages/script-react/src/extensions/SceneHeadingView.tsx packages/script-react/src/extensions/script-tab-cycle.ts packages/script-react/src/test/auto-edit.test.tsx packages/script-react/src/test/picker-injection.test.tsx packages/script-react/src/test/tab-cycle.test.ts
git commit -m "fix(script): correct final scene heading actions"
```

---

### Task 2: 手动提交恢复标题尾部 caret 并更新端到端行为

**Files:**
- Modify: `packages/script-react/src/extensions/SceneHeadingView.tsx:222-271`
- Test: `packages/script-react/src/test/heading-editor.test.tsx`
- Test: `packages/script-react/playground/e2e/scene-heading-continuous.spec.ts`
- Test: `apps/web/e2e/app-flow.spec.ts:76-82`

**Interfaces:**
- Consumes: Task 1 的连续末项语义、现有 `getPos()` 和 `editor.state.doc.nodeAt(pos)`。
- Produces: 手动提交关闭后 `selection.from === headingPos + currentNode.nodeSize - 1`；E2E 与应用流程使用自动创建的 action。

- [ ] **Step 1: 添加手动末项 caret 失败测试**

在 `heading-editor.test.tsx` 的 `SceneHeadingView segments` describe 中加入：

```tsx
it('places the caret at the heading end after a manual last-field pick', async () => {
  const { editor, heading } = await mountHeadingView()
  const childCount = editor.state.doc.childCount
  act(() => {
    fireEvent.click(heading.querySelectorAll('.dl-heading-segment')[2]!)
  })
  await nextTick()
  const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
    (item) => item.textContent === '日',
  ) as HTMLElement
  act(() => {
    fireEvent.pointerDown(option)
    fireEvent.click(option)
  })
  await nextTick()

  const headingPos = findFirstNodePos(editor, 'sceneHeading')
  const currentNode = editor.state.doc.nodeAt(headingPos)!
  expect(currentNode.attrs.timeOfDay).toBe('日')
  expect(editor.state.doc.childCount).toBe(childCount)
  expect(editor.state.selection.from).toBe(headingPos + currentNode.nodeSize - 1)
  editor.destroy()
})
```

Run: `npx vitest run packages/script-react/src/test/heading-editor.test.tsx`
Expected: 新用例 FAIL；当前 selection 仍是打开字段时的 `headingPos + 1`。

- [ ] **Step 2: 在手动提交关闭后恢复最新标题尾部 selection**

在 `SceneHeadingView` 的 `placeCaretInside` 附近增加：

```tsx
const placeCaretAtEnd = () => {
  const pos = getPos()
  if (pos === undefined) return
  const currentNode = editor.state.doc.nodeAt(pos)
  if (!currentNode) return
  editor.chain().setTextSelection(pos + currentNode.nodeSize - 1).focus().run()
}
```

将 `handleFieldClose` 改为区分手动提交和其他关闭：

```tsx
const handleFieldClose = (gen: number) => {
  if (gen !== fieldGenRef.current) return
  if (closeHandledRef.current) return
  closeHandledRef.current = true
  if (appliedRef.current) {
    if (advanceContinuousField()) return
    const manual = autoQueueRef.current === null
    autoQueueRef.current = null
    appliedRef.current = false
    setEditingField(null)
    if (manual) placeCaretAtEnd()
    return
  }
  autoQueueRef.current = null
  setEditingField(null)
}
```

连续末项失败时 `advanceContinuousField` 已清空队列和 `appliedRef`，不会误入手动 caret 路径；Esc/外部点击也不会移动 caret。

Run: `npx vitest run packages/script-react/src/test/heading-editor.test.tsx packages/script-react/src/test/auto-edit.test.tsx packages/script-react/src/test/picker-injection.test.tsx`
Expected: PASS。

- [ ] **Step 3: 更新连续输入 E2E**

在 `scene-heading-continuous.spec.ts` 的第一个用例中，末项 Enter 后改为：

```tsx
await expect(page.locator('.dl-scene-heading')).toHaveCount(initialCount + 1)
await expect(current.locator('.dl-scene-heading-formatted')).toHaveText('内. 新码头 - 夜')
await expect(popup).toHaveCount(0)
const nextBlock = current.locator('xpath=../following-sibling::*[1]')
await expect(nextBlock).toHaveAttribute('data-block-type', 'action')
await page.keyboard.type('新动作')
await expect(nextBlock).toHaveText('新动作')
```

删除该用例原来针对“下一场次首 picker”的断言和后续 Escape 段；既有 Esc 用例继续覆盖取消。

将第二个用例重命名为 `Tab skips middle fields and converts the current heading on the last field`。在末项 Tab 前记录：

```tsx
const blocks = page.locator('[data-block-type]')
const blockCount = await blocks.count()
const actionCount = await page.locator('[data-block-type="action"]').count()
```

末项 Tab 后改为：

```tsx
await expect(page.locator('.dl-scene-heading')).toHaveCount(initialCount)
await expect(blocks).toHaveCount(blockCount)
await expect(page.locator('[data-block-type="action"]')).toHaveCount(actionCount + 1)
await expect(popup).toHaveCount(0)
```

这些计数共同证明原场次被转换，而不是新建 action 或 sceneHeading。

- [ ] **Step 4: 添加既有场次手动末项 caret 的 E2E**

在同一文件追加：

```tsx
test('manual last-field selection leaves the caret at the current heading end', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const heading = page.locator('.dl-scene-heading').first()
  await heading.locator('.dl-heading-segment').last().click()
  await page.locator('.dl-option-popup').first().getByRole('option', { name: '日', exact: true }).click()

  const positions = await page.evaluate(() => {
    const editor = (window as unknown as {
      __dlGetEditor: () => {
        state: {
          selection: { from: number }
          doc: {
            descendants: (callback: (node: {
              type: { name: string }
              nodeSize: number
            }, pos: number) => void) => void
          }
        }
      }
    }).__dlGetEditor()
    let headingEnd = -1
    editor.state.doc.descendants((node, pos) => {
      if (headingEnd === -1 && node.type.name === 'sceneHeading') {
        headingEnd = pos + node.nodeSize - 1
      }
    })
    return { from: editor.state.selection.from, headingEnd }
  })
  expect(positions.from).toBe(positions.headingEnd)
})
```

Run: `npx playwright test packages/script-react/playground/e2e/scene-heading-continuous.spec.ts`
Expected: 3 个用例 PASS。

- [ ] **Step 5: 更新应用级写作流程以使用自动创建的 action**

将 `apps/web/e2e/app-flow.spec.ts` 中“场尾 Enter → 空 action”段改为：

```tsx
// 连续末项选择已在场次后创建空 action，caret 已在其中；直接写动作，
// 再用 Enter 创建下一空 action。
await page.keyboard.type('测试角色推门而入。')
await page.keyboard.press('Enter')
await page.keyboard.press('Tab')
await expect(page.locator('.dl-option-popup').first()).toBeVisible()
```

删除原来的 `newHeading.locator('.dl-heading-tail').click()` 和第一次 `Enter`，避免重复创建空 action。

- [ ] **Step 6: 运行完整回归**

Run: `pnpm --filter @dreamloom/script-react test`
Run: `pnpm --filter @dreamloom/script-react lint`
Run: `pnpm --filter @dreamloom/script-react build`
Run: `npx playwright test packages/script-react/playground/e2e/scene-heading-continuous.spec.ts packages/script-react/playground/e2e/structured-heading.spec.ts packages/script-react/playground/e2e/placeholder-heading.spec.ts packages/script-react/playground/e2e/enter-next.spec.ts`
Expected: 全部通过。

应用级验证优先运行 `pnpm test:e2e:app -- app-flow.spec.ts`。若临时数据目录不存在，先执行 `mkdir -p /tmp/dreamloom-e2e-data`，再运行 `npx playwright test -c playwright.app.config.ts app-flow.spec.ts`；若 8787/5173 已被其他工作区占用，不停止用户进程，明确记录应用级验证受阻，不得以 playground 结果冒充应用级通过。

- [ ] **Step 7: 用内置浏览器验证三条原始路径**

在 playground 分别验证：
1. 新建场次末项 Enter 后出现空 action 且可直接输入。
2. 新建场次末项 Tab 后当前块原地变为 action，块总数不增加。
3. 既有场次手动选择末项后 caret 位于标题尾部，不新增块。

- [ ] **Step 8: Commit**

```bash
git add packages/script-react/src/extensions/SceneHeadingView.tsx packages/script-react/src/test/heading-editor.test.tsx packages/script-react/playground/e2e/scene-heading-continuous.spec.ts apps/web/e2e/app-flow.spec.ts
git commit -m "fix(script): restore caret after heading edits"
```
