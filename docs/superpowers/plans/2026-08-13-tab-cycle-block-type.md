# Tab 切换剧本元素类型实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在剧本编辑器中按 `Tab` 按 Laper 规则切换/推进剧本元素类型（规格：`docs/superpowers/specs/2026-08-13-tab-cycle-block-type-design.md`）。

**Architecture:** 新增 Tiptap 扩展 `screenplay-tab-cycle.ts`：一个命令 `cycleBlockType()` 承载全部规则（action 特例 + 映射表 + `wn` 记忆），`addKeyboardShortcuts()` 绑定 `Tab`。扩展在 `createScreenplayExtensions()` 中装配。测试走 vitest + jsdom，直接调用命令/派发 keydown 验证。

**Tech Stack:** Tiptap v3（`@tiptap/core`）、vitest（workspace project `screenplay-react`，jsdom 环境）、pnpm。

## Global Constraints

- 只处理 `Tab`；**不实现** `Shift+Tab`。
- **不实现**转换后自动打开选择器弹窗（Laper 有，本版本明确排除）。
- 原地转换保留原 `blockId`；插入新块用 `createId('block')`。
- 转入 `sceneHeading` 时必须给新 `sceneId: createId('scene')` 及默认属性（`intExt: 'INT'`、`locationId: null`、`timeOfDay: ''`、`status: 'draft'`）。
- `wn` 存扩展 storage（每编辑器实例一份），不持久化；只在「转换落到 action」时写入、在「空 action 按 Tab」时消费（读后清空）。
- 所有命令在**仓库根目录**执行；单测文件过滤用 `pnpm vitest run tab-cycle`，全量回归用 `pnpm vitest run`。
- 遵循现有代码风格：扩展写法参照 `packages/screenplay-react/src/extensions/screenplay-commands.ts`，测试写法参照 `packages/screenplay-react/src/test/editor.test.ts`。

---

### Task 1: 扩展骨架 + 非 action 块的原地转换

**Files:**
- Create: `packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts`
- Modify: `packages/screenplay-react/src/extensions/screenplay-commands.ts`（`createScreenplayExtensions` 返回数组，第 174-186 行附近）
- Test: `packages/screenplay-react/src/test/tab-cycle.test.ts`（新建）

**Interfaces:**
- Consumes: `createId`、`SCREENPLAY_BLOCK_TYPES`、`ScreenplayBlockType`（均来自 `@dreamloom/screenplay-core`）；Tiptap `Extension`、`CommandProps`（来自 `@tiptap/core`）。
- Produces:
  - `ScreenplayTabCycleExtension()` — 无参数 Tiptap 扩展工厂，Task 3 会为它补 `Tab` 键绑定。
  - 命令 `editor.commands.cycleBlockType(): boolean` — Task 2 会扩展其 action 分支。
  - 测试辅助函数 `posOfBlock(editor, blockId): number`、`blockById(editor, blockId)`、`setCursorInBlock(editor, blockId): number`（定义在测试文件内，Task 2 复用）。

- [ ] **Step 1: 写失败测试**

创建 `packages/screenplay-react/src/test/tab-cycle.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/screenplay-core'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createWorkspaceSession(seedFeatureFilm())
  return createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
}

function posOfBlock(editor: Editor, blockId: string): number {
  let pos = -1
  editor.state.doc.descendants((node, nodePos) => {
    if (pos !== -1) return false
    if (node.attrs.blockId === blockId) {
      pos = nodePos
      return false
    }
    return true
  })
  if (pos === -1) throw new Error(`block not found: ${blockId}`)
  return pos
}

function blockById(editor: Editor, blockId: string): PMNode | null {
  let found: PMNode | null = null
  editor.state.doc.descendants((node) => {
    if (found) return false
    if (node.attrs.blockId === blockId) {
      found = node
      return false
    }
    return true
  })
  return found
}

function setCursorInBlock(editor: Editor, blockId: string): number {
  const pos = posOfBlock(editor, blockId)
  editor.commands.setTextSelection(pos + 1)
  return pos
}

describe('Tab 切换剧本元素类型', () => {
  it('converts a characterCue to action in place, keeping text and blockId', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_003') // characterCue 林萧
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_003')
    expect(node?.type.name).toBe('action')
    expect(node?.textContent).toBe('林萧')
    editor.destroy()
  })

  it('converts a transition to sceneHeading with fresh scene defaults', async () => {
    const editor = createEditor()
    await nextTick()

    editor.commands.insertContent({
      type: 'transition',
      attrs: { blockId: 'block_t1' },
      content: [{ type: 'text', text: '切至：' }],
    })
    setCursorInBlock(editor, 'block_t1')
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_t1')
    expect(node?.type.name).toBe('sceneHeading')
    expect(node?.textContent).toBe('切至：')
    expect(node?.attrs.sceneId).toMatch(/^scene_/)
    expect(node?.attrs.intExt).toBe('INT')
    expect(node?.attrs.locationId).toBeNull()
    expect(node?.attrs.timeOfDay).toBe('')
    expect(node?.attrs.status).toBe('draft')
    editor.destroy()
  })

  it('converts a sceneHeading to action in place (scene removed)', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_001') // sceneHeading
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_001')
    expect(node?.type.name).toBe('action')
    expect(node?.textContent).toBe('内景. 旧货码头 - 夜')
    editor.destroy()
  })

  it('converts a note to action in place', async () => {
    const editor = createEditor()
    await nextTick()

    editor.commands.insertContent({
      type: 'note',
      attrs: { blockId: 'block_n1', visibility: 'normal' },
      content: [{ type: 'text', text: '备注' }],
    })
    setCursorInBlock(editor, 'block_n1')
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_n1')
    expect(node?.type.name).toBe('action')
    expect(node?.textContent).toBe('备注')
    editor.destroy()
  })

  it('cycles parenthetical and dialogue into each other', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_009') // parenthetical 低声
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_009')?.type.name).toBe('dialogue')
    expect(blockById(editor, 'block_009')?.textContent).toBe('低声')

    setCursorInBlock(editor, 'block_010') // dialogue 再会。
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_010')?.type.name).toBe('parenthetical')
    expect(blockById(editor, 'block_010')?.textContent).toBe('再会。')
    editor.destroy()
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm vitest run tab-cycle`
Expected: FAIL — `editor.commands.cycleBlockType is not a function`（命令尚不存在）。

- [ ] **Step 3: 实现扩展并装配**

创建 `packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts`：

```ts
import { Extension } from '@tiptap/core'
import type { CommandProps } from '@tiptap/core'
import { SCREENPLAY_BLOCK_TYPES, createId } from '@dreamloom/screenplay-core'
import type { ScreenplayBlockType } from '@dreamloom/screenplay-core'

// Laper 对齐的 Tab 映射（非 action 块，原地转换）：
// transition → sceneHeading → action；characterCue/note → action；
// parenthetical ↔ dialogue。action 的特例（空块走 wn 记忆、有内容插入
// 空 action 行）在 Task 2 加入。
const TAB_CYCLE: Partial<Record<ScreenplayBlockType, ScreenplayBlockType>> = {
  transition: 'sceneHeading',
  sceneHeading: 'action',
  characterCue: 'action',
  note: 'action',
  parenthetical: 'dialogue',
  dialogue: 'parenthetical',
}

// 原地转换只换类型：保留原 blockId，目标类型的特有属性显式取默认值
// （Tiptap setNode 用 attrs 覆盖，不给的键会沿用 schema 默认值，但 blockId
// 的默认值是 null，必须显式保留）。
function attrsForTabTarget(target: ScreenplayBlockType, blockId: string) {
  switch (target) {
    case 'sceneHeading':
      return {
        blockId,
        sceneId: createId('scene'),
        intExt: 'INT',
        locationId: null,
        timeOfDay: '',
        status: 'draft',
      }
    case 'characterCue':
      return { blockId, characterId: null }
    case 'note':
      return { blockId, visibility: 'normal' }
    default:
      return { blockId }
  }
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    screenplayTabCycle: {
      cycleBlockType: () => ReturnType
    }
  }
}

export const ScreenplayTabCycleExtension = () =>
  Extension.create({
    name: 'screenplayTabCycle',
    addStorage() {
      // wn：上一次「转换落到 action」时的原类型（Laper 的 wn 记忆）。
      // 空 action 按 Tab 时消费：wn === 'characterCue' → transition，
      // 否则 → characterCue。
      return { wn: null as ScreenplayBlockType | null }
    },
    addCommands() {
      return {
        cycleBlockType:
          () =>
          ({ state, chain }: CommandProps) => {
            const { $from } = state.selection
            if ($from.depth < 1) return false
            const node = $from.node(1)
            const type = node.type.name as ScreenplayBlockType
            if (!(SCREENPLAY_BLOCK_TYPES as readonly string[]).includes(type)) return false
            if (type === 'action') return false // action 特例在 Task 2 实现

            const target = TAB_CYCLE[type]
            if (!target) return false

            if (target === 'action') this.storage.wn = type

            return chain()
              .setNode(target, attrsForTabTarget(target, node.attrs.blockId as string))
              .focus()
              .run()
          },
      }
    },
  })
```

修改 `packages/screenplay-react/src/extensions/screenplay-commands.ts`：

- 文件顶部 import 区加入：

```ts
import { ScreenplayTabCycleExtension } from './screenplay-tab-cycle.js'
```

- `createScreenplayExtensions()` 的返回数组中加入（放在 `ScreenplayCommandsExtension(options)` 之后、`LoroBridgeExtension(...)` 之前）：

```ts
    ScreenplayTabCycleExtension(),
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm vitest run tab-cycle`
Expected: PASS（5 个用例全绿）。

- [ ] **Step 5: Commit**

```bash
git add packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts \
        packages/screenplay-react/src/extensions/screenplay-commands.ts \
        packages/screenplay-react/src/test/tab-cycle.test.ts
git commit -m "feat: add screenplay Tab-cycle extension with in-place block conversion"
```

---

### Task 2: action 特例（有内容插入空行；空块走 wn 记忆）

**Files:**
- Modify: `packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts`（`cycleBlockType` 命令实现）
- Test: `packages/screenplay-react/src/test/tab-cycle.test.ts`（追加 describe 内用例）

**Interfaces:**
- Consumes: Task 1 的 `ScreenplayTabCycleExtension()`、`cycleBlockType()` 命令、测试辅助 `posOfBlock`/`blockById`/`setCursorInBlock`。
- Produces: 完整的 `cycleBlockType()`（含 action 两个分支），供 Task 3 绑定 `Tab` 键。

- [ ] **Step 1: 追加失败测试**

在 `packages/screenplay-react/src/test/tab-cycle.test.ts` 的 `describe('Tab 切换剧本元素类型', ...)` 内追加：

```ts
  it('inserts an empty action below a non-empty action and moves the cursor into it', async () => {
    const editor = createEditor()
    await nextTick()

    const childCountBefore = editor.state.doc.childCount
    setCursorInBlock(editor, 'block_002') // action，有文本
    editor.commands.cycleBlockType()

    expect(editor.state.doc.childCount).toBe(childCountBefore + 1)

    const json = editor.getJSON()
    const idx = json.content?.findIndex((b) => b.attrs?.blockId === 'block_002') ?? -1
    expect(json.content?.[idx]?.type).toBe('action')
    const inserted = json.content?.[idx + 1]
    expect(inserted?.type).toBe('action')
    expect(inserted?.content).toBeUndefined() // 空块
    expect(inserted?.attrs?.blockId).toBeTruthy()
    expect(inserted?.attrs?.blockId).not.toBe('block_002')

    // 光标在新块内
    const { $from } = editor.state.selection
    expect($from.node(1).attrs.blockId).toBe(inserted?.attrs?.blockId)

    // 原行内容不变
    expect(blockById(editor, 'block_002')?.textContent).toBe(
      '雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。',
    )
    editor.destroy()
  })

  it('converts an empty action to characterCue when wn is empty', async () => {
    const editor = createEditor()
    await nextTick()

    editor.commands.insertContent({ type: 'action', attrs: { blockId: 'block_a1' } })
    setCursorInBlock(editor, 'block_a1')
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_a1')
    expect(node?.type.name).toBe('characterCue')
    expect(node?.attrs.characterId).toBeNull()
    editor.destroy()
  })

  it('converts an empty action to transition right after a characterCue became action (wn memory)', async () => {
    const editor = createEditor()
    await nextTick()

    // characterCue 林萧 → action（写入 wn='characterCue'）
    setCursorInBlock(editor, 'block_003')
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_003')?.type.name).toBe('action')

    // 清空该块文本
    const pos = posOfBlock(editor, 'block_003')
    const size = blockById(editor, 'block_003')?.content.size ?? 0
    editor
      .chain()
      .setTextSelection({ from: pos + 1, to: pos + 1 + size })
      .deleteSelection()
      .run()
    expect(blockById(editor, 'block_003')?.content.size).toBe(0)

    // 空 action 按 Tab → transition（wn 记忆）
    setCursorInBlock(editor, 'block_003')
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_003')?.type.name).toBe('transition')
    editor.destroy()
  })

  it('converts an empty action to characterCue right after a sceneHeading became action', async () => {
    const editor = createEditor()
    await nextTick()

    // sceneHeading → action（wn='sceneHeading'，非 characterCue）
    setCursorInBlock(editor, 'block_001')
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_001')?.type.name).toBe('action')

    // 清空该块文本
    const pos = posOfBlock(editor, 'block_001')
    const size = blockById(editor, 'block_001')?.content.size ?? 0
    editor
      .chain()
      .setTextSelection({ from: pos + 1, to: pos + 1 + size })
      .deleteSelection()
      .run()

    setCursorInBlock(editor, 'block_001')
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_001')?.type.name).toBe('characterCue')
    editor.destroy()
  })
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm vitest run tab-cycle`
Expected: 新增 4 个用例 FAIL（action 分支未实现：空 action 不变、有内容 action 不插入），Task 1 的 5 个用例仍 PASS。

- [ ] **Step 3: 补全 action 分支**

在 `packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts` 中，把 `cycleBlockType` 命令实现替换为（`if (type === 'action') return false` 一行被完整分支取代，其余不变）：

```ts
        cycleBlockType:
          () =>
          ({ state, chain }: CommandProps) => {
            const { $from } = state.selection
            if ($from.depth < 1) return false
            const node = $from.node(1)
            const type = node.type.name as ScreenplayBlockType
            if (!(SCREENPLAY_BLOCK_TYPES as readonly string[]).includes(type)) return false

            // action 特例（对齐 Laper）：
            // - 有内容：下方插入空 action 行，光标移入，不触碰 wn。
            // - 空块：消费 wn —— 刚从 characterCue 转来 → transition，否则 → characterCue。
            if (type === 'action') {
              if (node.content.size > 0) {
                const insertPos = $from.after(1)
                return chain()
                  .insertContentAt(insertPos, {
                    type: 'action',
                    attrs: { blockId: createId('block') },
                  })
                  .setTextSelection(insertPos + 1)
                  .focus()
                  .run()
              }
              const target: ScreenplayBlockType =
                this.storage.wn === 'characterCue' ? 'transition' : 'characterCue'
              this.storage.wn = null
              return chain()
                .setNode(target, attrsForTabTarget(target, node.attrs.blockId as string))
                .focus()
                .run()
            }

            const target = TAB_CYCLE[type]
            if (!target) return false

            if (target === 'action') this.storage.wn = type

            return chain()
              .setNode(target, attrsForTabTarget(target, node.attrs.blockId as string))
              .focus()
              .run()
          },
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm vitest run tab-cycle`
Expected: PASS（9 个用例全绿）。

- [ ] **Step 5: Commit**

```bash
git add packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts \
        packages/screenplay-react/src/test/tab-cycle.test.ts
git commit -m "feat: handle Tab on action blocks (insert below, wn memory)"
```

---

### Task 3: Tab 键绑定 + 全量回归

**Files:**
- Modify: `packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts`（加 `addKeyboardShortcuts`）
- Test: `packages/screenplay-react/src/test/tab-cycle.test.ts`（追加 1 个用例）

**Interfaces:**
- Consumes: Task 2 的完整 `cycleBlockType()` 命令。
- Produces: `Tab` 键触发 `cycleBlockType()`——特性对用户可用。

- [ ] **Step 1: 追加失败测试**

在 `packages/screenplay-react/src/test/tab-cycle.test.ts` 的 `describe(...)` 内追加：

```ts
  it('binds the Tab key to cycleBlockType', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_009') // parenthetical
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    )

    expect(blockById(editor, 'block_009')?.type.name).toBe('dialogue')
    editor.destroy()
  })
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm vitest run tab-cycle`
Expected: 新用例 FAIL（`block_009` 仍是 `parenthetical`，Tab 未绑定），其余 9 个用例 PASS。

- [ ] **Step 3: 绑定 Tab 键**

在 `packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts` 的 `Extension.create({ ... })` 中，`addStorage()` 之后、`addCommands()` 之前加入：

```ts
    addKeyboardShortcuts() {
      return {
        Tab: () => this.editor.commands.cycleBlockType(),
      }
    },
```

- [ ] **Step 4: 运行测试确认通过**

Run: `pnpm vitest run tab-cycle`
Expected: PASS（10 个用例全绿）。

- [ ] **Step 5: 全量回归 + 类型检查**

Run: `pnpm vitest run`
Expected: 全部 workspace 项目（`screenplay-core`、`screenplay-react`）测试通过，无回归。

Run: `pnpm --filter @dreamloom/screenplay-react lint`
Expected: `tsc --noEmit` 无错误。

- [ ] **Step 6: Commit**

```bash
git add packages/screenplay-react/src/extensions/screenplay-tab-cycle.ts \
        packages/screenplay-react/src/test/tab-cycle.test.ts
git commit -m "feat: bind Tab key to screenplay block type cycling"
```
