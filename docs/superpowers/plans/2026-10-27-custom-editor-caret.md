# Custom Editor Caret Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render all script-editor carets with one browser-independent visual style while preserving ProseMirror selection and input behavior.

**Architecture:** Replace the structured-only extension with one editor-caret extension. It emits a node decoration for structured blocks and a zero-width widget at collapsed text selections in ordinary textblocks; shared CSS hides native carets and styles both rendering paths.

**Tech Stack:** Tiptap 3, ProseMirror decorations, TypeScript, CSS, Vitest, Playwright.

## Global Constraints

- Do not change document content, selection semantics, input handling, or picker behavior.
- Ordinary text uses a widget; structured blocks keep their visible-end pseudo-element caret.
- Only collapsed top-level text selections display an insertion caret.
- Legacy nonempty transitions are ordinary text; empty and kind-ed transitions are structured.
- Add no dependencies and do not poll with timers.

---

### Task 1: Unified caret decoration

**Files:**
- Create: `packages/script-react/src/extensions/editor-caret.ts`
- Delete: `packages/script-react/src/extensions/structured-block-caret.ts`
- Modify: `packages/script-react/src/extensions/script-commands.ts`
- Modify: `packages/script-react/src/test/structured-block-caret.test.tsx`

**Interfaces:**
- Produces `EditorCaretExtension: Extension` and `.dl-text-caret` widget elements.
- Keeps `.dl-structured-block-caret` node decoration for existing structured presentation.

- [ ] **Step 1: Add failing ordinary-text tests**

Extend the existing editor fixture tests with assertions equivalent to:

```tsx
it.each([0, 2, 4])('renders one widget at ordinary text offset %i', async (offset) => {
  const { editor, element } = createEditor()
  const { pos } = block(editor, 'caret_action')
  editor.commands.setTextSelection(pos + 1 + offset)
  await nextTick()
  expect(editor.view.dom.querySelectorAll('.dl-text-caret')).toHaveLength(1)
  expect(blockDom(editor, 'caret_action').classList.contains('dl-structured-block-caret')).toBe(false)
  editor.destroy()
  element.remove()
})

it('uses a widget for legacy transitions and no widget for structured blocks', async () => {
  const { editor, element } = createEditor()
  selectEnd(editor, 'caret_legacy')
  await nextTick()
  expect(editor.view.dom.querySelectorAll('.dl-text-caret')).toHaveLength(1)
  for (const blockId of ['caret_heading', 'caret_cue', 'caret_transition', 'caret_blank_transition']) {
    selectEnd(editor, blockId)
    await nextTick()
    expect(editor.view.dom.querySelectorAll('.dl-text-caret')).toHaveLength(0)
  }
  editor.destroy()
  element.remove()
})
```

Use the action text `雨落下。`; offsets 0, 2, and 4 cover its start, middle, and end. Add an empty action and verify one widget. Select `雨落` and verify zero widgets for a non-collapsed range.

- [ ] **Step 2: Verify the new tests fail**

Run: `npx vitest run packages/script-react/src/test/structured-block-caret.test.tsx`
Expected: FAIL because `.dl-text-caret` does not exist.

- [ ] **Step 3: Implement the combined extension**

Create `editor-caret.ts` with the existing structured predicate and this decoration behavior:

```ts
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

const STRUCTURED_CARET_BLOCKS = new Set(['sceneHeading', 'characterCue'])

function textCaret(): HTMLElement {
  const caret = document.createElement('span')
  caret.className = 'dl-text-caret'
  caret.contentEditable = 'false'
  return caret
}

export const EditorCaretExtension = Extension.create({
  name: 'editorCaret',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('editorCaret'),
        props: {
          decorations(state) {
            const { selection } = state
            if (!selection.empty || selection.$from.depth !== 1) return null
            const node = selection.$from.parent
            const from = selection.$from.before(1)
            const structured =
              STRUCTURED_CARET_BLOCKS.has(node.type.name) ||
              (node.type.name === 'transition' &&
                (node.attrs.kind !== null || node.content.size === 0))
            if (structured) {
              return DecorationSet.create(state.doc, [
                Decoration.node(from, from + node.nodeSize, {
                  class: 'dl-structured-block-caret',
                }),
              ])
            }
            return DecorationSet.create(state.doc, [
              Decoration.widget(selection.from, textCaret, {
                side: -1,
                key: `dl-text-caret-${selection.from}`,
              }),
            ])
          },
        },
      }),
    ]
  },
})
```

Register `EditorCaretExtension` in place of `StructuredBlockCaretExtension` and remove the old module.

- [ ] **Step 4: Verify decoration tests**

Run: `npx vitest run packages/script-react/src/test/structured-block-caret.test.tsx`
Expected: PASS.

### Task 2: Shared visual style and native-caret suppression

**Files:**
- Modify: `packages/script-react/src/styles.css`
- Modify: `packages/script-react/playground/e2e/structured-block-caret.spec.ts`

**Interfaces:**
- Produces shared styling for `.dl-text-caret` and the three structured pseudo-elements.
- Native `caret-color` is transparent only inside `.dl-editor-pane .ProseMirror`.

- [ ] **Step 1: Add failing Chromium assertions**

Add an ordinary-action case to the Playwright spec. Click an action, then assert:

```ts
const nativeColor = await page.locator('.ProseMirror').evaluate(
  (el) => getComputedStyle(el).caretColor,
)
expect(nativeColor).toBe('rgba(0, 0, 0, 0)')
const caret = page.locator('.dl-text-caret')
await expect(caret).toHaveCount(1)
const style = await caret.evaluate((el) => ({
  width: getComputedStyle(el).width,
  height: getComputedStyle(el).height,
  borderLeftWidth: getComputedStyle(el).borderLeftWidth,
  animationDuration: getComputedStyle(el).animationDuration,
  animationTimingFunction: getComputedStyle(el).animationTimingFunction,
}))
expect(style).toEqual({
  width: '0px',
  height: '16px',
  borderLeftWidth: '1px',
  animationDuration: '1s',
  animationTimingFunction: 'steps(1)',
})
```

Derive the expected height from the playground's computed font size if it differs from 16px. Assert the same duration and timing as structured carets rather than introducing a second animation.

- [ ] **Step 2: Verify Chromium assertions fail**

Run: `npx playwright test packages/script-react/playground/e2e/structured-block-caret.spec.ts`
Expected: FAIL because `.dl-text-caret` has no style and the root native caret is not transparent.

- [ ] **Step 3: Share the CSS**

Set `.dl-editor-pane .ProseMirror { caret-color: transparent; }`. Remove the structured-only native suppression rule. Add `.dl-text-caret` to the existing visible-caret declaration and blur selector so both rendering paths use exactly these shared declarations:

```css
display: inline-block;
width: 0;
height: 1em;
border-left: 1px solid var(--dl-text-color, #171a19);
vertical-align: text-bottom;
pointer-events: none;
animation: dlStructuredCaretBlink 1s step-end infinite;
```

Rename the keyframes to `dlEditorCaretBlink` and update both consumers. Keep `content: ''` only in the pseudo-element rule; the widget must not receive generated content.

- [ ] **Step 4: Run focused verification**

Run: `npx vitest run packages/script-react/src/test/structured-block-caret.test.tsx && npx playwright test packages/script-react/playground/e2e/structured-block-caret.spec.ts packages/script-react/playground/e2e/block-placeholder.spec.ts packages/script-react/playground/e2e/block-spacing.spec.ts`
Expected: PASS.

- [ ] **Step 5: Run package verification**

Run: `pnpm --filter @dreamloom/script-react lint && pnpm --filter @dreamloom/script-react test && pnpm --filter @dreamloom/script-react build`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/script-react/src/extensions/editor-caret.ts packages/script-react/src/extensions/structured-block-caret.ts packages/script-react/src/extensions/script-commands.ts packages/script-react/src/styles.css packages/script-react/src/test/structured-block-caret.test.tsx packages/script-react/playground/e2e/structured-block-caret.spec.ts
git commit -m "feat(script): use custom caret throughout editor"
```
