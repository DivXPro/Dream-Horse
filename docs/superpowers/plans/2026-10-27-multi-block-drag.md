# Multi-Block Drag Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move every top-level block covered by a multi-block selection when dragging a handle inside that selection, and remove block borders from the drag ghost.

**Architecture:** Extend the existing block drag plugin to represent a dragged contiguous range rather than one node. Derive that range from the current ProseMirror selection only when the hovered block belongs to it; keep all drag chrome outside the editor document.

**Tech Stack:** TypeScript, Tiptap 3, ProseMirror, Vitest, Playwright, CSS.

## Global Constraints

- Keep the existing single-block behavior when dragging outside a multi-block selection.
- Preserve block order, content, and attributes.
- Do not add dependencies or introduce separate multi-selection state.
- Run changes in an isolated worktree without carrying over unrelated working-tree changes.

---

### Task 1: Multi-block transaction and drag chrome

**Files:**
- Modify: `packages/script-react/src/extensions/block-drag-handle.ts`
- Modify: `packages/script-react/src/styles.css`
- Test: `packages/script-react/src/test/block-drag-handle.test.ts`
- Test: `packages/script-react/playground/e2e/block-drag.spec.ts`

**Interfaces:**
- Consumes: Existing `EditorState`, `TextSelection`, `EditorView`, and registered block-drag chrome styles.
- Produces: `moveBlocksTransaction(state: EditorState, dragPos: number, dragEnd: number, dropPos: number): Transaction | null`; existing `moveBlockTransaction` delegates to it. `createGhostElement` accepts one source or an array of sources.

- [ ] **Step 1: Write failing unit tests for contiguous moves and ghost content**

Add tests that select or identify two adjacent top-level blocks, call `moveBlocksTransaction` with their start/end positions, dispatch the returned transaction, and assert forward/backward order and unchanged `blockId` attributes. Add a no-op assertion for `dropPos` from `dragPos` through `dragEnd`. Create a ghost from two elements and assert that both text values appear in document order.

```ts
const tr = moveBlocksTransaction(editor.state, start, end, docEnd(editor))
editor.view.dispatch(tr!)
expect(blockOrder(editor).slice(-2)).toEqual(before.slice(0, 2))
expect(moveBlocksTransaction(editor.state, start, end, start + 1)).toBeNull()
```

- [ ] **Step 2: Run the unit tests and confirm the new cases fail**

Run: `npx vitest run packages/script-react/src/test/block-drag-handle.test.ts`
Expected: FAIL because `moveBlocksTransaction` is not exported and multi-source ghost behavior is absent.

- [ ] **Step 3: Implement contiguous-range movement**

Add a pure helper that validates the range, deletes `[dragPos, dragEnd)`, maps `dropPos` with association `-1`, inserts the original slice, and places the caret in the moved content. Keep `moveBlockTransaction` as a wrapper using the dragged node's size so current consumers remain compatible.

```ts
export function moveBlocksTransaction(
  state: EditorState,
  dragPos: number,
  dragEnd: number,
  dropPos: number,
): Transaction | null {
  if (dropPos >= dragPos && dropPos <= dragEnd) return null
  const slice = state.doc.slice(dragPos, dragEnd)
  const tr = state.tr.delete(dragPos, dragEnd)
  const insertPos = tr.mapping.map(dropPos, -1)
  tr.insert(insertPos, slice.content)
  const caret = Math.min(insertPos + 1, tr.doc.content.size - 1)
  tr.setSelection(TextSelection.create(tr.doc, Math.max(1, caret)))
  return tr
}
```

- [ ] **Step 4: Derive the drag range from selection and update drag chrome**

Represent the drag as `{ pos, end, doms }`. At `dragstart`, inspect `$from.before(1)` / `$to.before(1)` and the nonempty multi-block selection. If the hovered position is in that selected range, collect every top-level DOM node in the range; otherwise collect only the hovered node. Build the ghost from all collected DOM nodes and create one absolutely positioned shade per source. Use `dragged.end` for self-drop suppression and call `moveBlocksTransaction` on drop. Remove every shade during cleanup and destruction.

```ts
const multiBlock = !selection.empty && selection.$from.before(1) !== selection.$to.before(1)
const selectedStart = multiBlock ? selection.$from.before(1) : blockPos
const selectedEnd = multiBlock
  ? selection.$to.before(1) + state.doc.nodeAt(selection.$to.before(1))!.nodeSize
  : blockPos + node.nodeSize
const useSelection = blockPos >= selectedStart && blockPos < selectedEnd
```

- [ ] **Step 5: Remove ghost borders and outlines**

Change `createGhostElement` to accept `HTMLElement | HTMLElement[]`, clone every source in order, and apply each source width to its clone. In `styles.css`, remove the default border from `.dl-block-drag-ghost` and add rules clearing border and outline on direct clones without changing live editor content.

```css
.dl-block-drag-ghost > * {
  border: none;
  outline: none;
  opacity: 0.55;
}
```

- [ ] **Step 6: Add end-to-end coverage for selection-sensitive dragging**

Add Playwright cases that create a `TextSelection` across two blocks through the exposed editor/test scenario, dispatch a drag from a handle inside and outside the selection, and assert the resulting block order. During the multi-block drag assert two shades and both ghost text values; assert computed ghost border width is `0px`.

- [ ] **Step 7: Run focused tests and static verification**

Run: `npx vitest run packages/script-react/src/test/block-drag-handle.test.ts`
Run: `pnpm --filter @dreamloom/script-react lint`
Run: `pnpm --filter @dreamloom/script-react build`
Run: `npx playwright test packages/script-react/playground/e2e/block-drag.spec.ts`
Expected: all commands PASS.

- [ ] **Step 8: Run the package regression suite**

Run: `pnpm --filter @dreamloom/script-react test`
Expected: PASS with no existing drag, selection, or editor test regressions.
