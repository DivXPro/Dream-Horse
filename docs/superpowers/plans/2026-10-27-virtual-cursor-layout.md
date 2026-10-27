# Virtual Cursor Compatible Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Use unmodified prosemirror-virtual-cursor for ordinary and structured script blocks by making raw selection geometry match visible formatted text.

**Architecture:** Register the package plugin and remove local caret decorations. In each structured NodeView, an inline-block formatted layer determines an inner wrapper's size while transparent absolute NodeViewContent overlays it with right-aligned raw text, putting the raw end selection at the visible end.

**Tech Stack:** ProseMirror, Tiptap, React, prosemirror-virtual-cursor, CSS, Vitest, Playwright.

## Global Constraints

- Do not fork or patch the package and do not change script document data or persistence.
- Preserve picker behavior, blank-area selection, legacy transitions, and ordinary text layout.
- Keep unrelated typography and paper-style working-tree changes out of commits.

---

### Task 1: Package and scene-heading proof

**Files:**
- Modify: `packages/script-react/package.json`, `pnpm-lock.yaml`
- Create: `packages/script-react/src/extensions/virtual-cursor.ts`
- Modify: `packages/script-react/src/extensions/script-commands.ts`
- Modify: `packages/script-react/src/extensions/SceneHeadingView.tsx`
- Modify: `packages/script-react/src/styles.css`
- Modify: `packages/script-react/playground/e2e/structured-block-caret.spec.ts`

**Interfaces:**
- `VirtualCursorExtension: Extension` wraps `createVirtualCursor()` without custom positioning.
- `.dl-structured-content` is the shrink-to-content positioning wrapper.

- [ ] **Step 1: Install and register the package**

Run: `pnpm --filter @dreamloom/script-react add prosemirror-virtual-cursor@0.4.2`

Create an extension whose `addProseMirrorPlugins()` returns `[createVirtualCursor()]`, register it in place of `EditorCaretExtension`, and import the package's public CSS from the top of `styles.css`:

```css
@import 'prosemirror-virtual-cursor/style/virtual-cursor.css';
```

- [ ] **Step 2: Add a failing scene geometry test**

Use Playwright to click `.dl-heading-tail` and assert the package cursor's right edge matches the formatted content's right edge within 1px. The formatted content must exclude `.dl-heading-tail`:

```ts
const cursor = page.locator('.prosemirror-virtual-cursor')
const formatted = heading.locator('.dl-scene-heading-formatted')
const [cursorRight, formattedRight] = await Promise.all([
  cursor.evaluate((el) => el.getBoundingClientRect().right),
  formatted.evaluate((el) => el.getBoundingClientRect().right),
])
expect(Math.abs(cursorRight - formattedRight)).toBeLessThanOrEqual(1)
```

Run the spec and confirm the current raw-text geometry fails this assertion.

- [ ] **Step 3: Refactor the scene DOM**

Wrap `NodeViewContent` and `.dl-scene-heading-formatted` in `.dl-structured-content`. Move `.dl-heading-tail` outside that inner wrapper but keep it inside `.dl-scene-heading-area` with its existing click handler.

Give the inner wrapper `position: relative; display: inline-block`. Make formatted content `display: inline-block` in normal flow. Give raw content `position: absolute; inset: 0; text-align: right; pointer-events: none; z-index: 1`; its React content child remains inline.

- [ ] **Step 4: Verify the scene proof**

Run the scene Playwright test and confirm the package cursor aligns with visible content, the native caret is transparent, and clicking the tail still moves selection to the raw heading end.

### Task 2: Cue, transition, and local-caret removal

**Files:**
- Modify: `packages/script-react/src/extensions/CharacterCueView.tsx`
- Modify: `packages/script-react/src/extensions/TransitionView.tsx`
- Modify: `packages/script-react/src/styles.css`
- Modify: `packages/script-react/src/test/structured-block-caret.test.tsx`
- Modify: `packages/script-react/playground/e2e/structured-block-caret.spec.ts`
- Delete: `packages/script-react/src/extensions/editor-caret.ts`

**Interfaces:**
- Cue and transition use the same `.dl-structured-content` wrapper and raw-overlay CSS as scene.
- `.prosemirror-virtual-cursor` is the only insertion-caret element.

- [ ] **Step 1: Add failing cue and transition geometry tests**

For each block, measure the package cursor's right edge against the visible formatted layer. Cover blank transition, nonempty character cue, and Asian cue colon. Assert no `.dl-text-caret` or structured pseudo caret remains.

- [ ] **Step 2: Refactor cue and transition DOM**

Add `.dl-structured-content` around raw content and formatted content. Keep `.dl-cue-area` and `.dl-transition-area` as full-width click containers; the inner wrapper alone shrinks to visible text. Keep colon and CONT'D markup unchanged.

- [ ] **Step 3: Remove local caret code and share package styling**

Delete `editor-caret.ts`, `.dl-text-caret` styles, structured pseudo carets and their negative layout margin. Use package CSS plus project overrides:

```css
.dl-editor-pane .ProseMirror {
  --prosemirror-virtual-cursor-color: var(--dl-text-color, #171a19);
}
.ProseMirror .prosemirror-virtual-cursor {
  border-left-width: 1px;
}
.ProseMirror-focused .prosemirror-virtual-cursor-animation {
  animation: dlEditorCaretBlink 1s step-end infinite;
  animation-delay: 0s;
}
.ProseMirror:has([data-picker-open]) .prosemirror-virtual-cursor,
.ProseMirror:not(:focus) .prosemirror-virtual-cursor {
  visibility: hidden;
}
```

Update unit tests to assert one package widget for collapsed selections and zero for non-collapsed selections; remove assertions for the deleted local decoration class.

- [ ] **Step 4: Run focused verification**

Run: `npx vitest run packages/script-react/src/test/structured-block-caret.test.tsx && npx playwright test packages/script-react/playground/e2e/structured-block-caret.spec.ts packages/script-react/playground/e2e/block-placeholder.spec.ts`
Expected: PASS.

### Task 3: Full verification and commit

- [ ] **Step 1: Run package verification**

Run: `pnpm --filter @dreamloom/script-react lint && pnpm --filter @dreamloom/script-react test && pnpm --filter @dreamloom/script-react build`
Expected: PASS.

- [ ] **Step 2: Exercise real interactions**

Verify ordinary typing, arrow movement, range selection, Chinese text input, structured blank-area clicks, picker open/close, Asian cue colon, and no duplicate caret. Do not modify user documents; use the playground.

- [ ] **Step 3: Commit only this feature**

Stage the package manifest/lockfile, virtual-cursor extension, registration, three NodeViews, caret tests, plan, and only caret/layout-related CSS hunks. Run `git diff --cached --check`, inspect the staged diff, then commit:

```bash
git commit -m "feat(script): adopt virtual cursor for all blocks"
```
