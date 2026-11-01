# 场次块三段连续输入 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新建空场次后，可通过选择或 Tab 连贯完成内/外、地点、时段，并在末项后自动创建下一场次。

**Architecture:** `SceneHeadingView` 持有连续输入队列并统一处理提交、跳过和取消；内置 picker 通过可选 `onTab` 回调报告跳过意图。末项通过新的 `insertNextScene` 编辑器命令插入空 `sceneHeading`，再用现有 `autoEditBlock` 本地事务标记打开新块首字段。

**Tech Stack:** React 19、Tiptap/ProseMirror、Base UI Select/Combobox、TypeScript、Vitest、Testing Library、Playwright。

## Global Constraints

- Tab 只跳过，不提交当前值、未确认高亮项或地点草稿。
- 好莱坞顺序为 `内/外 → 地点 → 时段`；亚洲顺序为 `地点 → 时段 → 内/外`。
- 末项选择后保存并新建空场次；末项 Tab 不保存但仍新建空场次。
- Esc / 点击外部终止流程且不新建块；此前已确认字段保留。
- 既有场次手动单字段编辑、普通 caret 的 Tab 类型转换、Enter 和 Backspace 行为不变。
- 不新增依赖、裸 SQL、server 写操作或数据库改动。
- 外部注入 picker 的新增回调必须可选，不破坏现有组件类型与行为。

---

### Task 1: Picker 报告 Tab 跳过且全局插件放行

**Files:**
- Modify: `packages/script-react/src/extensions/heading-editor/OptionSelect.tsx`
- Modify: `packages/script-react/src/extensions/heading-editor/EntityCombobox.tsx`
- Modify: `packages/script-react/src/extensions/script-tab-cycle.ts:141-161`
- Test: `packages/script-react/src/test/heading-editor.test.tsx`

**Interfaces:**
- Consumes: 现有 `OptionSelectProps`、`EntityComboboxProps` 和 `.dl-option-popup` 全局 Tab 监听。
- Produces: 两个 props 均增加 `onTab?: () => void`；带该回调的 popup 带 `data-tab-skip`，全局 `popupTabCycle` 不处理其 Tab。

- [ ] **Step 1: 写两个失败测试**

在 `heading-editor.test.tsx` 增加 `OptionSelect` 导入，并加入：

```tsx
import { OptionSelect } from '../extensions/heading-editor/OptionSelect.js'

describe('picker Tab skip intent', () => {
  it('OptionSelect reports Tab without selecting the focused option', async () => {
    const onChange = vi.fn()
    const onClose = vi.fn()
    const onTab = vi.fn()
    render(
      <OptionSelect
        options={[{ value: 'INT', label: '内' }, { value: 'EXT', label: '外' }]}
        value=""
        ariaLabel="内景/外景"
        onChange={onChange}
        onClose={onClose}
        onTab={onTab}
        placeholder="内/外"
      />,
    )
    await nextTick()
    const ext = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === '外',
    ) as HTMLElement
    fireEvent.keyDown(ext, { key: 'Tab' })
    expect(onTab).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('EntityCombobox reports Tab without committing its draft', () => {
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const onChange = vi.fn()
    const onClose = vi.fn()
    const onTab = vi.fn()
    render(
      <EntityCombobox
        dictionary={dictionary}
        kind="locations"
        value={null}
        onChange={onChange}
        onClose={onClose}
        onTab={onTab}
        placeholder="地点"
        defaultOpen
      />,
    )
    fireEvent.change(popupInput(), { target: { value: '未保存地点' } })
    fireEvent.keyDown(popupInput(), { key: 'Tab' })
    expect(onTab).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(dictionary.getLocations()).toHaveLength(2)
  })
})
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `npx vitest run packages/script-react/src/test/heading-editor.test.tsx`
Expected: 两个新用例 FAIL，`onTab` 尚未被调用。

- [ ] **Step 3: 给两个 picker 增加可选回调与跳过关闭保护**

在两个组件的 props 类型和解构中增加：

```tsx
onTab?: () => void
```

从 React 导入 `KeyboardEvent` 类型。`OptionSelect` 增加：

```tsx
const tabSkippedRef = useRef(false)
const handleTabKeyDown = (event: KeyboardEvent<HTMLElement>) => {
  if (event.key !== 'Tab' || event.shiftKey || !onTab) return
  event.preventDefault()
  event.stopPropagation()
  tabSkippedRef.current = true
  onTab()
}
```

给 `Select.Popup` 增加：

```tsx
data-tab-skip={onTab ? '' : undefined}
onKeyDown={handleTabKeyDown}
```

其 `onOpenChange` 改为跳过 Tab 导致的关闭，避免重复 `onClose`：

```tsx
onOpenChange={(next) => {
  setOpen(next)
  if (next) return
  if (tabSkippedRef.current) {
    tabSkippedRef.current = false
    return
  }
  onClose()
}}
```

`EntityCombobox` 使用同样的 `tabSkippedRef` 和 `handleTabKeyDown`，给 `Combobox.Popup` 增加相同两个属性，并在 `onOpenChange` 的关闭分支最前面加入：

```tsx
if (tabSkippedRef.current) {
  tabSkippedRef.current = false
  return
}
```

这样 Tab 由父级推进字段，Combobox 不会进入 `close(true)` 提交草稿。

- [ ] **Step 4: 让全局 popup Tab 监听放行**

在 `popupTabCycle` 的 `onKeyDown` 中，将目标判断改为：

```tsx
const target = event.target as HTMLElement | null
const popup = target?.closest?.('.dl-option-popup')
if (!popup || popup.hasAttribute('data-tab-skip')) return
event.preventDefault()
this.editor.commands.cycleBlockType()
```

- [ ] **Step 5: 运行 picker 测试与既有 popup Tab 回归**

Run: `npx vitest run packages/script-react/src/test/heading-editor.test.tsx packages/script-react/src/test/tab-cycle.test.ts`
Expected: PASS；未传 `onTab` 的 picker 和全局 Tab 行为不变。

- [ ] **Step 6: Commit**

```bash
git add packages/script-react/src/extensions/heading-editor/OptionSelect.tsx packages/script-react/src/extensions/heading-editor/EntityCombobox.tsx packages/script-react/src/extensions/script-tab-cycle.ts packages/script-react/src/test/heading-editor.test.tsx
git commit -m "feat(script): report tab skips from heading pickers"
```

---

### Task 2: 新增当前场次后的空场次命令

**Files:**
- Modify: `packages/script-react/src/extensions/script-tab-cycle.ts:68-76,164-196`
- Test: `packages/script-react/src/test/tab-cycle.test.ts`

**Interfaces:**
- Consumes: `defaultAttrsForType('sceneHeading', blockId)`、`createId`、`tagAutoEditBlock`。
- Produces: Tiptap 命令 `editor.commands.insertNextScene(): boolean`；仅在 caret 位于 `sceneHeading` 时插入并标记下一块。

- [ ] **Step 1: 写命令失败测试**

在 `tab-cycle.test.ts` 导入 `autoEditBlockKey`，并加入：

```tsx
import { autoEditBlockKey } from '../extensions/auto-edit.js'

it('inserts an empty scene after the current heading and tags it for auto edit', async () => {
  const editor = createEditor()
  await nextTick()
  const childCount = editor.state.doc.childCount
  setCursorInBlock(editor, 'block_001')

  expect(editor.commands.insertNextScene()).toBe(true)

  expect(editor.state.doc.childCount).toBe(childCount + 1)
  const inserted = editor.state.doc.child(1)
  expect(inserted.type.name).toBe('sceneHeading')
  expect(inserted.textContent).toBe('')
  expect(inserted.attrs.blockId).toMatch(/^block_/)
  expect(inserted.attrs.blockId).not.toBe('block_001')
  expect(inserted.attrs.sceneId).toMatch(/^scene_/)
  expect(inserted.attrs.intExt).toBe('INT')
  expect(inserted.attrs.locationId).toBeNull()
  expect(inserted.attrs.timeOfDay).toBe('')
  expect(editor.state.selection.$from.node(1)).toBe(inserted)
  expect(autoEditBlockKey.getState(editor.state)?.blockId).toBe(inserted.attrs.blockId)
  editor.destroy()
})
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `npx vitest run packages/script-react/src/test/tab-cycle.test.ts`
Expected: FAIL，`insertNextScene` 不是已注册命令。

- [ ] **Step 3: 注册并实现命令**

在 `scriptTabCycle` 的 Commands 声明中增加：

```tsx
insertNextScene: () => ReturnType
```

在 `addCommands()` 中增加：

```tsx
insertNextScene:
  () =>
  ({ state, chain }: CommandProps) => {
    const { selection } = state
    if (!selection.empty || selection.$from.depth < 1) return false
    if (selection.$from.node(1).type.name !== 'sceneHeading') return false
    const insertPos = selection.$from.after(1)
    const newBlockId = createId('block')
    return chain()
      .insertContentAt(insertPos, {
        type: 'sceneHeading',
        attrs: defaultAttrsForType('sceneHeading', newBlockId),
      })
      .setTextSelection(insertPos + 1)
      .command(({ tr }) => {
        tagAutoEditBlock(tr, newBlockId)
        return true
      })
      .focus()
      .run()
  },
```

- [ ] **Step 4: 验证命令与原有 Tab/Enter 测试**

Run: `npx vitest run packages/script-react/src/test/tab-cycle.test.ts packages/script-react/src/test/enter-next-block.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/script-react/src/extensions/script-tab-cycle.ts packages/script-react/src/test/tab-cycle.test.ts
git commit -m "feat(script): add insert next scene command"
```

---

### Task 3: 场次块编排选择、Tab 与末项建块

**Files:**
- Modify: `packages/script-react/src/extensions/SceneHeadingView.tsx:119-231,387-437`
- Test: `packages/script-react/src/test/auto-edit.test.tsx`
- Test: `packages/script-react/src/test/heading-editor.test.tsx`

**Interfaces:**
- Consumes: picker 的 `onTab?: () => void` 和 `editor.commands.insertNextScene()`。
- Produces: 新建场次完整连续输入；手动单字段编辑行为不变。

- [ ] **Step 1: 更新选择流程测试，要求末项创建下一块**

将 `auto-edit.test.tsx` 中现有“walks I/O → location → time”用例的末尾改为：

```tsx
const childCount = editor.state.doc.childCount
pickOption('夜')
await nextTick()
await nextTick()

const oldSegments = Array.from(heading.querySelectorAll('.dl-heading-segment')).map(
  (segment) => segment.textContent,
)
expect(oldSegments).toEqual(['外', '旧货码头', '夜'])
expect(editor.state.doc.childCount).toBe(childCount + 1)
const inserted = editor.state.doc.lastChild!
expect(inserted.type.name).toBe('sceneHeading')
expect(inserted.textContent).toBe('')
const headingsAfter = editor.view.dom.querySelectorAll('.dl-scene-heading')
const nextHeading = headingsAfter[headingsAfter.length - 1] as HTMLElement
expect(nextHeading.querySelector('[aria-label="内景/外景"]')).not.toBeNull()
expect(popupOpen()).toBe(true)
editor.destroy()
```

- [ ] **Step 2: 添加 Tab 全程不提交的失败测试**

在同一测试文件中，复用该文件已有的 `createEditor`、`caretInto`、`pickOption` 和 `nextTick`，添加独立用例；创建场次的前置操作必须完整写出：

```tsx
it('Tab advances without applying values or a location draft, then creates another scene', async () => {
  const { dictionary, editor } = createEditor()
  await nextTick()
  act(() => {
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'transition',
      attrs: { blockId: 'block_transition' },
      content: [{ type: 'text', text: '切至：' }],
    })
  })
  await nextTick()
  caretInto(editor, 'transition')
  act(() => {
    editor.commands.insertNextBlock()
  })
  await nextTick()
  await nextTick()

  const originalPos = editor.state.doc.childCount - 1
  const original = () => editor.state.doc.child(originalPos)
  const ext = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
    (item) => item.textContent === '外',
  ) as HTMLElement
  fireEvent.keyDown(ext, { key: 'Tab' })
  await nextTick()
  await nextTick()
  expect(original().attrs.intExt).toBe('INT')
  expect(original().textContent).toBe('')
  expect(document.body.querySelector('.dl-entity-combobox-input')).not.toBeNull()

  fireEvent.change(popupInput(), { target: { value: '未保存地点' } })
  fireEvent.keyDown(popupInput(), { key: 'Tab' })
  await nextTick()
  await nextTick()
  expect(original().attrs.locationId).toBeNull()
  expect(original().textContent).toBe('')
  expect(dictionary.getLocations()).toHaveLength(2)

  const night = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
    (item) => item.textContent === '夜',
  ) as HTMLElement
  const childCount = editor.state.doc.childCount
  fireEvent.keyDown(night, { key: 'Tab' })
  await nextTick()
  await nextTick()
  expect(original().attrs.timeOfDay).toBe('')
  expect(editor.state.doc.childCount).toBe(childCount + 1)
  expect(editor.state.doc.lastChild?.type.name).toBe('sceneHeading')
  expect(editor.state.doc.lastChild?.textContent).toBe('')
  expect(popupOpen()).toBe(true)
  editor.destroy()
})
```

在该文件增加与 `heading-editor.test.tsx` 相同的 `popupInput` 查询 helper：

```tsx
const popupInput = () =>
  document.body.querySelector('.dl-entity-combobox-input') as HTMLInputElement
```

- [ ] **Step 3: 运行测试并确认失败**

Run: `npx vitest run packages/script-react/src/test/auto-edit.test.tsx`
Expected: 更新后的末项用例 FAIL（未建块）；Tab 用例 FAIL（未推进或错误转换块）。

- [ ] **Step 4: 实现统一推进函数**

在 `SceneHeadingView` 中，用下面的逻辑替换现有 `handleFieldClose`，并新增 `handleFieldTab`：

```tsx
const advanceContinuousField = () => {
  const remaining = autoQueueRef.current
  if (remaining === null) return false
  autoQueueRef.current = null
  appliedRef.current = false
  if (remaining.length > 0) {
    closeHandledRef.current = false
    setEditingField(remaining[0]!)
    autoQueueRef.current = remaining.slice(1)
    return true
  }
  closeHandledRef.current = true
  setEditingField(null)
  editor.commands.insertNextScene()
  return true
}

const handleFieldClose = () => {
  if (closeHandledRef.current) return
  closeHandledRef.current = true
  if (appliedRef.current && advanceContinuousField()) return
  autoQueueRef.current = null
  appliedRef.current = false
  setEditingField(null)
}

const handleFieldTab = () => {
  if (autoQueueRef.current === null) return
  closeHandledRef.current = true
  advanceContinuousField()
}
```

`remaining === []` 表示当前是连续流程的末项；`null` 表示手动单字段编辑，二者不能混用。

- [ ] **Step 5: 把 Tab 回调只传给连续流程的三个 picker**

给内/外、地点、时段三个内置或注入 picker 都增加：

```tsx
onTab={autoQueueRef.current !== null ? handleFieldTab : undefined}
```

不要给手动编辑建立空队列；`openField` 继续将 `autoQueueRef.current` 设为 `null`。同步更新 `handleFieldClose` 附近注释，使其描述“提交推进、Tab 跳过、末项建块、取消终止”的新行为。

- [ ] **Step 6: 运行连续输入与手动编辑回归**

Run: `npx vitest run packages/script-react/src/test/auto-edit.test.tsx packages/script-react/src/test/heading-editor.test.tsx packages/script-react/src/test/picker-injection.test.tsx`
Expected: PASS；既有手动编辑测试仍只关闭当前字段，不新增块。

- [ ] **Step 7: 补亚洲格式顺序测试**

在 `auto-edit.test.tsx` 添加：

```tsx
it('uses location → time → I/O order for the asian format', async () => {
  const { session, editor } = createEditor()
  session.setPreferredFormat('asian')
  await nextTick()
  act(() => {
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'transition',
      attrs: { blockId: 'block_transition' },
      content: [{ type: 'text', text: '切至：' }],
    })
  })
  await nextTick()
  caretInto(editor, 'transition')
  act(() => {
    editor.commands.insertNextBlock()
  })
  await nextTick()
  await nextTick()
  expect(document.body.querySelector('.dl-entity-combobox-input')).not.toBeNull()

  fireEvent.keyDown(popupInput(), { key: 'Tab' })
  await nextTick()
  await nextTick()
  expect(document.body.querySelector('[aria-label="时段"]')).not.toBeNull()

  const day = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
    (item) => item.textContent === '日',
  ) as HTMLElement
  fireEvent.keyDown(day, { key: 'Tab' })
  await nextTick()
  await nextTick()
  expect(document.body.querySelector('[aria-label="内景/外景"]')).not.toBeNull()
  editor.destroy()
})
```

Run: `npx vitest run packages/script-react/src/test/auto-edit.test.tsx`
Expected: PASS。

- [ ] **Step 8: Commit**

```bash
git add packages/script-react/src/extensions/SceneHeadingView.tsx packages/script-react/src/test/auto-edit.test.tsx packages/script-react/src/test/heading-editor.test.tsx
git commit -m "feat(script): chain scene heading field input"
```

---

### Task 4: 浏览器端到端验收与全量回归

**Files:**
- Create: `packages/script-react/playground/e2e/scene-heading-continuous.spec.ts`
- Verify: `packages/script-react/src/extensions/SceneHeadingView.tsx`
- Verify: `packages/script-react/src/extensions/heading-editor/OptionSelect.tsx`
- Verify: `packages/script-react/src/extensions/heading-editor/EntityCombobox.tsx`

**Interfaces:**
- Consumes: 完整连续输入行为、playground `insertBlock` hook。
- Produces: 可重复运行的真实键盘/鼠标验收场景。

- [ ] **Step 1: 新建 Playwright 用例**

创建文件，完整加入：

```tsx
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { insertBlock } from './test-hooks.js'

async function createBlankHeading(page: Page) {
  await insertBlock(page, 'insertAction')
  await page.locator('p[data-block-type="action"]').filter({ hasText: /^\s*$/ }).first().click()
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  await page.keyboard.press('Escape')
  const cueOverlay = page.locator('.dl-character-cue .dl-cue-formatted').last()
  const cueBox = await cueOverlay.boundingBox()
  await cueOverlay.click({ position: { x: cueBox!.width - 8, y: cueBox!.height / 2 } })
  await page.keyboard.press('Tab')
  await page.locator('p[data-block-type="action"]').filter({ hasText: /^\s*$/ }).first().click()
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('p[data-block-type="transition"]').last().click()
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-option-popup').first()).toBeVisible()
}

test('selecting all three fields creates another blank scene and opens its first picker', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const initialCount = await page.locator('.dl-scene-heading').count()
  await createBlankHeading(page)
  const current = page.locator('.dl-scene-heading').nth(initialCount)
  const popup = page.locator('.dl-option-popup').first()

  await popup.locator('.dl-option-item', { hasText: '外' }).click()
  await popup.locator('.dl-option-item', { hasText: '旧货码头' }).click()
  await popup.locator('.dl-option-item', { hasText: '夜' }).click()

  await expect(page.locator('.dl-scene-heading')).toHaveCount(initialCount + 2)
  await expect(current.locator('.dl-scene-heading-formatted')).toHaveText('外. 旧货码头 - 夜')
  const next = page.locator('.dl-scene-heading').nth(initialCount + 1)
  await expect(next.locator('[aria-label="内景/外景"]')).toBeVisible()
  await expect(popup).toBeVisible()
})

test('Tab skips unconfirmed values and the last Tab creates another scene', async ({ page }) => {
  await page.goto('/?scenario=feature-film')
  const initialCount = await page.locator('.dl-scene-heading').count()
  await createBlankHeading(page)
  const current = page.locator('.dl-scene-heading').nth(initialCount)
  const popup = page.locator('.dl-option-popup').first()

  await popup.locator('.dl-option-item', { hasText: '外' }).focus()
  await page.keyboard.press('Tab')
  const locationInput = popup.locator('.dl-entity-combobox-input')
  await expect(locationInput).toBeFocused()
  await locationInput.fill('未保存地点')
  await page.keyboard.press('Tab')
  await expect(current.locator('[aria-label="时段"]')).toBeVisible()

  await popup.locator('.dl-option-item', { hasText: '夜' }).focus()
  await page.keyboard.press('Tab')
  await expect(page.locator('.dl-scene-heading')).toHaveCount(initialCount + 2)
  await expect(current.locator('.dl-heading-segment')).toHaveText(['内/外', '地点', '时段'])
  await expect(current).toHaveAttribute('data-block-type', 'scene-heading')
  const next = page.locator('.dl-scene-heading').nth(initialCount + 1)
  await expect(next.locator('[aria-label="内景/外景"]')).toBeVisible()
})
```

- [ ] **Step 2: 运行新 E2E 并修复真实浏览器问题**

Run: `npx playwright test packages/script-react/playground/e2e/scene-heading-continuous.spec.ts`
Expected: 两个用例 PASS；若失败，保留失败 trace，先确认是事件顺序、焦点还是定位问题，不改低测试断言来掩盖未保存或误建块。

- [ ] **Step 3: 运行相关 E2E 回归**

Run: `npx playwright test packages/script-react/playground/e2e/structured-heading.spec.ts packages/script-react/playground/e2e/placeholder-heading.spec.ts packages/script-react/playground/e2e/enter-next.spec.ts packages/script-react/playground/e2e/scene-heading-continuous.spec.ts`
Expected: 全部 PASS；既有单字段编辑、Esc、Enter 和空块占位行为不回归。

- [ ] **Step 4: 运行 script-react 标准验证**

Run: `pnpm --filter @dreamloom/script-react test`
Run: `pnpm --filter @dreamloom/script-react lint`
Run: `pnpm --filter @dreamloom/script-react build`
Expected: 三条命令均退出 0。

- [ ] **Step 5: 用桌面内置浏览器走一次原始场景**

启动 playground 后，用 Kimi Code Desktop 内置浏览器打开 `http://127.0.0.1:4173/?scenario=feature-film`：新建空场次，选择“外”，输入一个未确认的新地点后按 Tab，确认地点未保存且进入时段，再按 Tab，确认出现下一空场次并自动打开内/外选项。最后 Esc，确认不再新增块。

- [ ] **Step 6: Commit**

```bash
git add packages/script-react/playground/e2e/scene-heading-continuous.spec.ts
git commit -m "test(script): cover continuous scene heading input"
```
