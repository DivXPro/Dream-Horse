# Structured Block Caret Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a blinking caret at the visible end of a focused scene heading, character cue, or structured transition without changing document content.

**Architecture:** A ProseMirror decoration marks the structured block containing the collapsed text selection. CSS draws the caret in the existing formatted overlays, while each React node view exposes its existing picker state through `data-picker-open` to suppress the caret during selection.

**Tech Stack:** TypeScript, Tiptap 3, ProseMirror decorations, React 19, CSS, Vitest, Testing Library.

## Global Constraints

- Support scene headings, character cues, and structured transitions only; legacy plain-text transitions keep their native caret.
- Never insert caret characters into the document or add block background highlighting.
- Hide the caret for non-collapsed selections, editor blur, and open pickers.
- Preserve existing click-to-edit, blank-area caret placement, and readonly-input behavior.
- Use pnpm and the existing Vitest projects; add no dependencies.

---

### Task 1: Selection decoration

**Files:**
- Create: `packages/script-react/src/extensions/structured-block-caret.ts`
- Create: `packages/script-react/src/test/structured-block-caret.test.tsx`
- Modify: `packages/script-react/src/extensions/script-commands.ts:22,205-217`

**Interfaces:**
- Produces: `StructuredBlockCaretExtension: Extension`, applying the `dl-structured-block-caret` node class.
- Consumes: existing `createScriptExtensions()` registration and top-level script textblocks.

- [ ] **Step 1: Write failing decoration tests**

Create a test helper that mounts `createScriptEditor`, inserts one empty scene heading, cue, structured transition, legacy transition, and action, then resolves each top-level block by `blockId`. Add tests equivalent to:

```tsx
it('decorates only the supported structured block containing the collapsed selection', async () => {
  const { editor, positions } = createEditor()
  for (const blockId of ['caret_heading', 'caret_cue', 'caret_transition']) {
    selectEnd(editor, blockId)
    await nextTick()
    expect(blockDom(editor, blockId).classList.contains('dl-structured-block-caret')).toBe(true)
    for (const otherId of ['caret_heading', 'caret_cue', 'caret_transition']) {
      if (otherId !== blockId) {
        expect(blockDom(editor, otherId).classList.contains('dl-structured-block-caret')).toBe(false)
      }
    }
  }
  for (const blockId of ['caret_legacy', 'caret_action']) {
    selectEnd(editor, blockId)
    await nextTick()
    expect(blockDom(editor, blockId).classList.contains('dl-structured-block-caret')).toBe(false)
  }
  editor.destroy()
})

it('removes the decoration for a non-collapsed selection', async () => {
  const { editor } = createEditor()
  selectEnd(editor, 'caret_heading')
  await nextTick()
  const { from } = editor.state.selection
  editor.commands.setTextSelection({ from: from - 1, to: from })
  await nextTick()
  expect(blockDom(editor, 'caret_heading').classList.contains('dl-structured-block-caret')).toBe(false)
  editor.destroy()
})
```

The inserted scene heading must contain text so the non-collapsed selection remains inside it. The structured transition must use `attrs: { blockId: 'caret_transition', kind: 'cut-to' }`; the legacy transition must use `kind: null` and text content.

- [ ] **Step 2: Run the tests and confirm the class assertions fail**

Run: `npx vitest run packages/script-react/src/test/structured-block-caret.test.tsx`
Expected: FAIL because `dl-structured-block-caret` is never present.

- [ ] **Step 3: Implement and register the extension**

Create the extension using the existing `BlockPlaceholderExtension` pattern:

```ts
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

const STRUCTURED_CARET_BLOCKS = new Set(['sceneHeading', 'characterCue'])

export const StructuredBlockCaretExtension = Extension.create({
  name: 'structuredBlockCaret',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('structuredBlockCaret'),
        props: {
          decorations(state) {
            const { selection } = state
            if (!selection.empty || selection.$from.depth !== 1) return null
            const node = selection.$from.parent
            const structured =
              STRUCTURED_CARET_BLOCKS.has(node.type.name) ||
              (node.type.name === 'transition' && node.attrs.kind !== null)
            if (!structured) return null
            const from = selection.$from.before(1)
            return DecorationSet.create(state.doc, [
              Decoration.node(from, from + node.nodeSize, {
                class: 'dl-structured-block-caret',
              }),
            ])
          },
        },
      }),
    ]
  },
})
```

Import `StructuredBlockCaretExtension` in `script-commands.ts` and add it immediately after `BlockPlaceholderExtension` in the returned extension array.

- [ ] **Step 4: Run the focused tests**

Run: `npx vitest run packages/script-react/src/test/structured-block-caret.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit the decoration**

```bash
git add packages/script-react/src/extensions/structured-block-caret.ts packages/script-react/src/extensions/script-commands.ts packages/script-react/src/test/structured-block-caret.test.tsx
git commit -m "feat(script): mark focused structured blocks"
```

### Task 2: Visible caret and picker suppression

**Files:**
- Modify: `packages/script-react/src/styles.css:235-499`
- Modify: `packages/script-react/src/extensions/SceneHeadingView.tsx:326-333`
- Modify: `packages/script-react/src/extensions/CharacterCueView.tsx:117-123`
- Modify: `packages/script-react/src/extensions/TransitionView.tsx:116-123`
- Test: `packages/script-react/src/test/structured-block-caret.test.tsx`

**Interfaces:**
- Consumes: `dl-structured-block-caret` from Task 1 and existing `editingField` / `editing` React states.
- Produces: `data-picker-open=""` on a node-view wrapper only while its picker is active; CSS selectors `.dl-structured-block-caret:not(:has([data-picker-open])) ...::after`.

- [ ] **Step 1: Add failing DOM and CSS tests**

Extend the test file to assert all three wrappers expose picker state and the shared CSS draws and hides the caret:

```tsx
it('marks scene, cue, and transition pickers only while editing', async () => {
  const { editor } = createEditor()
  await nextTick()
  fireEvent.click(blockDom(editor, 'caret_heading').querySelector('.dl-heading-segment')!)
  await nextTick()
  expect(blockDom(editor, 'caret_heading')).toHaveAttribute('data-picker-open')
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  await nextTick()
  expect(blockDom(editor, 'caret_heading')).not.toHaveAttribute('data-picker-open')

  fireEvent.click(blockDom(editor, 'caret_cue').querySelector('.dl-heading-segment')!)
  await nextTick()
  expect(blockDom(editor, 'caret_cue')).toHaveAttribute('data-picker-open')
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  await nextTick()
  expect(blockDom(editor, 'caret_cue')).not.toHaveAttribute('data-picker-open')

  fireEvent.click(blockDom(editor, 'caret_transition').querySelector('.dl-heading-segment')!)
  await nextTick()
  expect(blockDom(editor, 'caret_transition')).toHaveAttribute('data-picker-open')
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  await nextTick()
  expect(blockDom(editor, 'caret_transition')).not.toHaveAttribute('data-picker-open')
  editor.destroy()
})

it('styles a blinking visible-end caret and hides it on blur or picker open', () => {
  const caretStart = css.indexOf(
    '.dl-structured-block-caret:not(:has([data-picker-open])) .dl-heading-tail::after,',
  )
  expect(caretStart).toBeGreaterThanOrEqual(0)
  const caret = css.slice(css.indexOf('{', caretStart), css.indexOf('}', caretStart))
  expect(caret).toContain('animation:')
  expect(caret).toContain('border-left:')
  expect(css).toContain(
    '.dl-structured-block-caret:not(:has([data-picker-open])) .dl-cue-formatted::after',
  )
  expect(css).toContain(
    '.dl-structured-block-caret:not(:has([data-picker-open])) .dl-transition-formatted::after',
  )
  const blurStart = css.indexOf(
    '.ProseMirror:not(:focus) .dl-structured-block-caret .dl-heading-tail::after,',
  )
  expect(blurStart).toBeGreaterThanOrEqual(0)
  expect(css.slice(css.indexOf('{', blurStart), css.indexOf('}', blurStart))).toContain(
    'visibility: hidden',
  )
})
```

- [ ] **Step 2: Run tests and confirm picker attributes and CSS selectors are missing**

Run: `npx vitest run packages/script-react/src/test/structured-block-caret.test.tsx`
Expected: FAIL on missing `data-picker-open` and missing CSS selectors.

- [ ] **Step 3: Expose existing picker states**

Add a wrapper attribute in each node view, without introducing new state:

```tsx
// SceneHeadingView
data-picker-open={editingField !== null ? '' : undefined}

// CharacterCueView and TransitionView
data-picker-open={editing ? '' : undefined}
```

- [ ] **Step 4: Draw the caret in the formatted overlays**

Add a shared keyframes rule and pseudo-element styling. Keep the scene tail clickable and place the cue caret after the existing colon:

```css
@keyframes dlStructuredCaretBlink {
  0%, 45% { opacity: 1; }
  50%, 95% { opacity: 0; }
  100% { opacity: 1; }
}

.dl-structured-block-caret:not(:has([data-picker-open])) .dl-heading-tail::after,
.dl-structured-block-caret:not(:has([data-picker-open])) .dl-cue-formatted::after,
.dl-structured-block-caret:not(:has([data-picker-open])) .dl-transition-formatted::after {
  content: '';
  display: inline-block;
  width: 0;
  height: 1em;
  border-left: 1px solid var(--dl-text-color, #171a19);
  vertical-align: text-bottom;
  pointer-events: none;
  animation: dlStructuredCaretBlink 1.1s step-end infinite;
}

.ProseMirror:not(:focus) .dl-structured-block-caret .dl-heading-tail::after,
.ProseMirror:not(:focus) .dl-structured-block-caret .dl-cue-formatted::after,
.ProseMirror:not(:focus) .dl-structured-block-caret .dl-transition-formatted::after {
  visibility: hidden;
}
```

If the inline pseudo-element changes visible text spacing, use `position: absolute` with the existing overlay/tail geometry rather than adding layout width; do not move the visible labels.

- [ ] **Step 5: Run focused and regression tests**

Run: `npx vitest run packages/script-react/src/test/structured-block-caret.test.tsx packages/script-react/src/test/heading-editor.test.tsx packages/script-react/src/test/transition-editor.test.tsx packages/script-react/src/test/picker-injection.test.tsx packages/script-react/src/test/cue-pick-continue.test.tsx`
Expected: PASS.

- [ ] **Step 6: Run package verification**

Run: `pnpm --filter @dreamloom/script-react lint && pnpm --filter @dreamloom/script-react test && pnpm --filter @dreamloom/script-react build`
Expected: all commands PASS.

- [ ] **Step 7: Commit the visible caret**

```bash
git add packages/script-react/src/styles.css packages/script-react/src/extensions/SceneHeadingView.tsx packages/script-react/src/extensions/CharacterCueView.tsx packages/script-react/src/extensions/TransitionView.tsx packages/script-react/src/test/structured-block-caret.test.tsx
git commit -m "feat(script): show caret in focused structured blocks"
```
