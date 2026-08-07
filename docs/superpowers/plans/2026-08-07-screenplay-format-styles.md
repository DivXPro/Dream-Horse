# Screenplay Format Styles & Heading Reordering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Match the Hollywood/Asian screenplay typography and scene-heading content presentation to laper.ai's measured rendering: per-format font/weight/indent/alignment styles, format-driven reordering of the heading's structured fields, and a display/edit separation in the editor (formatted heading when blurred, raw text while editing).

**Architecture:** Pure functions in the React package's `format.ts` parse the heading's raw text into fields and re-render them per format; the editor's `SceneHeadingNodeView` toggles between a formatted display span and the raw editable content based on the selection; the outline and export always render the reordered text. `SceneProjection` gains `headingText` so the outline has the raw heading. The `format` prop is synced to `session.preferredFormat` so NodeViews can read the current format from the session.

**Tech Stack:** TypeScript, pnpm/Turbo, Tiptap 3 / ProseMirror NodeView, Vitest, Playwright (existing setup).

## Global Constraints

- Format switching and format-config changes must NOT modify the semantic tree: heading raw text stays the document content; reordering happens only at display time.
- Styles must NOT use CSS `content` to invent screenplay values (the Asian character-cue colon is appended by code).
- Scene numbers stay derived from document structure + config, never stored.
- Only two publishable packages: `@dreamloom/screenplay-core` and `@dreamloom/screenplay-react`.
- Do not modify `docs/laper-reference.md`.
- The Playground imports only public exports.

---

### Task 1: Core — SceneProjection gains headingText

**Files:**
- Modify: `packages/screenplay-core/src/projection.ts`
- Create: `packages/screenplay-core/test/heading-text.test.ts`

**Interfaces:**
- Consumes: `getEpisodeProjection` (existing), `SceneProjection` type.
- Produces: `SceneProjection.headingText: string` — the scene heading block's raw text, derived at projection build time.

- [ ] **Step 1: Write the failing test**

Create `packages/screenplay-core/test/heading-text.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '../src/index.js'

describe('scene projection heading text', () => {
  it('derives the raw heading text of each scene', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const projection = session.getEpisodeProjection('episode_001')
    expect(projection.scenes[0]?.headingText).toBe('内景. 旧货码头仓库 - 夜')
    expect(projection.scenes[1]?.headingText).toBe('外景. 茶馆后门 - 日')
    expect(projection.scenes[2]?.headingText).toBe('内景. 旧货码头仓库 - 黄昏')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @dreamloom/screenplay-core test -- heading-text.test.ts`
Expected: FAIL — `headingText` is undefined.

- [ ] **Step 3: Add headingText to the projection**

In `packages/screenplay-core/src/projection.ts`:
- Add `headingText: string` to the `SceneProjection` type (after `headingBlockId`).
- In `getEpisodeProjection`'s `sceneHeading` branch, add `headingText: block.text,` (the decoded block's raw text).

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm --filter @dreamloom/screenplay-core test -- heading-text.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the full core suite and commit**

Run: `pnpm --filter @dreamloom/screenplay-core test`
Expected: all tests pass.

```bash
git add packages/screenplay-core/src/projection.ts packages/screenplay-core/test/heading-text.test.ts
git commit -m "feat: expose scene heading text in the projection"
```

### Task 2: React — heading parsing, reformatting, and cue colon pure functions

**Files:**
- Modify: `packages/screenplay-react/src/editor/format.ts`
- Modify: `packages/screenplay-react/src/components/ScriptOutline.tsx`
- Modify: `packages/screenplay-react/src/test/format.test.ts`

**Interfaces:**
- Consumes: `SceneProjection.headingText` (Task 1); `IntExt`, `SceneHeadingAttrs`, `ScreenplayFormat`, `ScriptFormatConfig`, `SceneStatus` from core.
- Produces:
  - `export type HeadingFields = { intExt: IntExt; location: string; timeOfDay: string }`
  - `export function parseHeadingFields(rawText: string): HeadingFields | null`
  - `export function renderSceneHeadingText(rawText: string, format: ScreenplayFormat): string`
  - `export function renderCharacterCueText(text: string, format: ScreenplayFormat): string`
  - `renderSceneHeading` signature becomes `(rawText: string, attrs: SceneHeadingAttrs, format: ScreenplayFormat, config: ScriptFormatConfig, sceneNumber: number | null): string`
  - `renderEpisodeText` renders scene headings and character cues through the new functions.

- [ ] **Step 1: Write the failing format tests**

Append to `packages/screenplay-react/src/test/format.test.ts` (update the existing `renderSceneHeading` tests to pass a rawText first argument):

```ts
describe('parseHeadingFields', () => {
  it('parses a standard Chinese heading', () => {
    expect(parseHeadingFields('内景. 旧货码头仓库 - 夜')).toEqual({
      intExt: 'INT',
      location: '旧货码头仓库',
      timeOfDay: '夜',
    })
    expect(parseHeadingFields('外景. 茶馆后门 - 日')?.intExt).toBe('EXT')
    expect(parseHeadingFields('内外景. 码头 - 夜')?.intExt).toBe('INT_EXT')
  })

  it('returns null for non-standard text', () => {
    expect(parseHeadingFields('雨下了一整夜')).toBeNull()
    expect(parseHeadingFields('')).toBeNull()
  })
})

describe('renderSceneHeadingText', () => {
  it('renders hollywood order with standard markers', () => {
    expect(renderSceneHeadingText('内景. 旧货码头仓库 - 夜', 'hollywood')).toBe(
      'INT. 旧货码头仓库 - 夜',
    )
    expect(renderSceneHeadingText('外景. 茶馆后门 - 日', 'hollywood')).toBe(
      'EXT. 茶馆后门 - 日',
    )
  })

  it('renders asian order with the short I/O marker at the end', () => {
    expect(renderSceneHeadingText('内景. 旧货码头仓库 - 夜', 'asian')).toBe(
      '旧货码头仓库 夜 内',
    )
    expect(renderSceneHeadingText('外景. 茶馆后门 - 日', 'asian')).toBe(
      '茶馆后门 日 外',
    )
  })

  it('falls back to the raw text when parsing fails', () => {
    expect(renderSceneHeadingText('雨下了一整夜', 'hollywood')).toBe('雨下了一整夜')
  })
})

describe('renderCharacterCueText', () => {
  it('appends a full-width colon in asian format', () => {
    expect(renderCharacterCueText('阿纳托利', 'asian')).toBe('阿纳托利：')
    expect(renderCharacterCueText('阿纳托利', 'hollywood')).toBe('阿纳托利')
  })
})
```

Update the existing `renderSceneHeading` describe block — each call gains the rawText first argument, and the expectations change from location IDs to parsed names:

```ts
it('renders decimal numbers for hollywood', () => {
  expect(
    renderSceneHeading('内景. 旧货码头仓库 - 夜', heading(), 'hollywood', DEFAULT_FORMAT_CONFIG, 1),
  ).toBe('1. INT. 旧货码头仓库 - 夜')
})

it('renders asian numbering style', () => {
  const config = { ...DEFAULT_FORMAT_CONFIG, numberingStyle: 'asian' as const }
  expect(
    renderSceneHeading('内景. 旧货码头仓库 - 夜', heading(), 'hollywood', config, 2),
  ).toBe('第2场 INT. 旧货码头仓库 - 夜')
})

it('places the number on the right when configured', () => {
  const config = { ...DEFAULT_FORMAT_CONFIG, sceneNumberPosition: 'right' as const }
  expect(
    renderSceneHeading('内景. 旧货码头仓库 - 夜', heading(), 'asian', config, 1),
  ).toBe('旧货码头仓库 夜 内 1.')
})

it('omits the number when null and shows omittedText for omitted scenes', () => {
  expect(
    renderSceneHeading('内景. 旧货码头仓库 - 夜', heading(), 'hollywood', DEFAULT_FORMAT_CONFIG, null),
  ).toBe('INT. 旧货码头仓库 - 夜')
  expect(
    renderSceneHeading('内景. 旧货码头仓库 - 夜', heading({ status: 'omitted' }), 'hollywood', DEFAULT_FORMAT_CONFIG, 1),
  ).toBe('OMITTED')
})
```

Update the `renderEpisodeText` test — the export now uses parsed names:

```ts
it('renders a plain-text screenplay with numbered headings', () => {
  const session = createWorkspaceSession(seedFeatureFilm())
  const episode = session.exportSnapshot().episodes.episode_001!
  const text = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG)
  expect(text).toContain('1. INT. 旧货码头仓库 - 夜')
  expect(text).toContain('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')
})
```

Update the file's imports to add `parseHeadingFields`, `renderCharacterCueText`, `renderSceneHeadingText`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @dreamloom/screenplay-react test -- format.test.ts`
Expected: FAIL — new functions missing; signature mismatch.

- [ ] **Step 3: Rewrite the heading rendering in format.ts**

In `packages/screenplay-react/src/editor/format.ts`, add before `deriveSceneNumber`:

```ts
export type HeadingFields = { intExt: IntExt; location: string; timeOfDay: string }

const HEADING_FIELDS = /^(内景|外景|内外景)[.．。\s]*(.+?)[\s]*[-－—/／][\s]*(.+)$/

/** Parse a standard scene heading's raw text into structured fields. */
export function parseHeadingFields(rawText: string): HeadingFields | null {
  const match = HEADING_FIELDS.exec(rawText.trim())
  if (!match) return null
  const intExt = match[1] === '外景' ? 'EXT' : match[1] === '内外景' ? 'INT_EXT' : 'INT'
  const location = match[2]?.trim() ?? ''
  const timeOfDay = match[3]?.trim() ?? ''
  if (!location || !timeOfDay) return null
  return { intExt, location, timeOfDay }
}

/**
 * Render the heading text for a presentation format by reordering the parsed
 * fields (laper.ai behavior). Falls back to the raw text when parsing fails.
 * Hollywood: `INT. {location} - {time}`. Asian: `{location} {time} {内|外|内外}`.
 */
export function renderSceneHeadingText(rawText: string, format: ScreenplayFormat): string {
  const fields = parseHeadingFields(rawText)
  if (!fields) return rawText
  if (format === 'hollywood') {
    return `${hollywoodIntExt(fields.intExt)}. ${fields.location} - ${fields.timeOfDay}`
  }
  return `${fields.location} ${fields.timeOfDay} ${asianShortIntExt(fields.intExt)}`
}

function asianShortIntExt(value: IntExt): string {
  return value === 'EXT' ? '外' : value === 'INT_EXT' ? '内外' : '内'
}

/** Asian format appends a full-width colon to character cues. */
export function renderCharacterCueText(text: string, format: ScreenplayFormat): string {
  return format === 'asian' ? `${text}：` : text
}
```

Update `renderSceneHeading` to the new signature:

```ts
export function renderSceneHeading(
  rawText: string,
  attrs: SceneHeadingAttrs,
  format: ScreenplayFormat,
  config: ScriptFormatConfig,
  sceneNumber: number | null,
): string {
  if (attrs.status === 'omitted') return config.omittedText
  const heading = renderSceneHeadingText(rawText, format)
  if (sceneNumber === null) return heading
  const label = config.numberingStyle === 'asian' ? `第${sceneNumber}场` : `${sceneNumber}.`
  return config.sceneNumberPosition === 'right' ? `${heading} ${label}` : `${label} ${heading}`
}
```

Update `renderEpisodeText` — scene headings pass `block.text` and the new signature; character cues pass through `renderCharacterCueText`:

```ts
export function renderEpisodeText(
  episode: EpisodeSnapshot,
  format: ScreenplayFormat,
  config: ScriptFormatConfig,
): string {
  const refs: SceneRef[] = []
  const lines: string[] = []
  for (const block of episode.blocks) {
    if (block.type === 'sceneHeading') {
      const ref: SceneRef = { intExt: block.intExt, locationId: block.locationId }
      const previous = refs.length > 0 ? refs[refs.length - 1]! : null
      const number = deriveSceneNumber(previous, ref, refs.length, config)
      refs.push(ref)
      lines.push(
        renderSceneHeading(
          block.text,
          {
            blockId: block.blockId,
            sceneId: block.sceneId,
            intExt: block.intExt,
            locationId: block.locationId,
            timeOfDay: block.timeOfDay,
            status: block.status,
          },
          format,
          config,
          number,
        ),
      )
    } else if (block.type === 'characterCue') {
      lines.push(renderCharacterCueText(block.text, format))
    } else {
      lines.push(block.text)
    }
  }
  return lines.join('\n')
}
```

Remove the now-unused `hollywoodIntExt`/`asianIntExt` location-vs-format duplication if the parser-based path supersedes them — keep only what `renderSceneHeadingText` needs (`hollywoodIntExt` stays; `asianIntExt` is no longer used, remove it).

- [ ] **Step 4: Update ScriptOutline**

In `packages/screenplay-react/src/components/ScriptOutline.tsx`, the `renderSceneHeading` call gains the raw heading as the first argument (from the projection's `headingText`) and drops the manual `intExt`-based attrs construction:

```tsx
{renderSceneHeading(
  scene.headingText,
  {
    blockId: scene.headingBlockId,
    sceneId: scene.sceneId,
    intExt: scene.intExt,
    locationId: scene.locationId,
    timeOfDay: scene.timeOfDay,
    status: scene.status,
  },
  format,
  config,
  numbers.get(scene.sceneId) ?? null,
)}
```

- [ ] **Step 5: Run the format tests and the React suite**

Run: `pnpm --filter @dreamloom/screenplay-react test -- format.test.ts`
Expected: PASS.

Run: `pnpm --filter @dreamloom/screenplay-react test`
Expected: all React tests pass (existing ScriptEditor tests do not assert outline heading strings).

- [ ] **Step 6: Commit**

```bash
git add packages/screenplay-react/src
git commit -m "feat: reorder scene heading fields per format"
```

### Task 3: React — laper typography styles

**Files:**
- Modify: `packages/screenplay-react/src/styles.css`

**Interfaces:**
- Consumes: nothing new; styles target the existing `[data-block-type=...]` DOM and the NodeView classes.

- [ ] **Step 1: Write the styles**

Replace the format-related rules in `packages/screenplay-react/src/styles.css` with the measured laper values. The editor body font and format-specific rules:

```css
.dl-editor-pane .ProseMirror {
  font-family: 'Courier New', Courier, 'Noto Serif SC', 'Songti SC', serif;
  font-size: 16px;
  line-height: 1.8;
}

.dl-scene-heading .dl-scene-no {
  flex: none;
  min-width: 2.5rem;
  user-select: none;
  color: #6b7370;
  font-size: 13px;
}

/* Hollywood */
.dl-format-hollywood [data-block-type='scene-heading'] {
  margin: 1.5em 0 0.67em;
  font-weight: 400;
}
.dl-format-hollywood [data-block-type='character-cue'],
.dl-format-hollywood [data-block-type='parenthetical'],
.dl-format-hollywood [data-block-type='dialogue'] {
  text-align: center;
}
.dl-format-hollywood [data-block-type='transition'] {
  text-align: right;
}

/* Asian */
.dl-format-asian [data-block-type='scene-heading'] {
  margin: 1.5em 0 0.67em;
  font-weight: 700;
}
.dl-format-asian [data-block-type='action'],
.dl-format-asian [data-block-type='dialogue'] {
  padding-left: 2em;
}
.dl-format-asian [data-block-type='character-cue'] {
  font-weight: 700;
  text-align: left;
}
.dl-format-asian [data-block-type='parenthetical'] {
  text-align: left;
}
.dl-format-asian [data-block-type='transition'] {
  text-align: right;
}
```

Remove the old `.dl-format-hollywood .dl-editor-pane .ProseMirror` and the old `.dl-format-asian .dl-editor-pane .ProseMirror` font blocks (superseded by the shared body rule). Keep the `.dl-scene-heading` flex layout and `.dl-scene-heading-content` rules.

- [ ] **Step 2: Verify the React suite still passes**

Run: `pnpm --filter @dreamloom/screenplay-react test && pnpm --filter @dreamloom/screenplay-react lint`
Expected: all tests pass (CSS is not asserted directly; format classes still switch correctly).

- [ ] **Step 3: Commit**

```bash
git add packages/screenplay-react/src/styles.css
git commit -m "style: match laper Hollywood and Asian typography"
```

### Task 4: React — NodeView display/edit separation and format sync

**Files:**
- Modify: `packages/screenplay-react/src/extensions/screenplay-nodes.ts`
- Modify: `packages/screenplay-react/src/components/ScriptEditor.tsx`
- Modify: `packages/screenplay-react/src/test/editor.test.ts`

**Interfaces:**
- Consumes: `renderSceneHeadingText`, `renderCharacterCueText` (Task 2); `WorkspaceSession`, `getPreferredFormat`/`setPreferredFormat` (core).
- Produces:
  - `SceneHeadingNodeView` renders a formatted display span (`dl-scene-heading-formatted`) plus the raw editable content; toggles by selection.
  - `CharacterCueNodeView` appends a `：` colon span in asian format.
  - `ScriptEditor` syncs the `format` prop to `session.preferredFormat` so NodeViews read the current format from the session.

- [ ] **Step 1: Write the failing NodeView tests**

Append to `packages/screenplay-react/src/test/editor.test.ts`:

```ts
it('shows the reordered heading when blurred and the raw text when focused', async () => {
  const session = createWorkspaceSession(seedFeatureFilm())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
  await nextTick()
  const jsonBefore = editor.getJSON()

  // No selection inside the first heading → formatted display, raw hidden.
  editor.commands.setTextSelection(editor.state.doc.content.size - 1)
  await nextTick()
  const formatted = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
  expect(formatted?.textContent).toBe('INT. 旧货码头仓库 - 夜')
  expect(formatted?.hidden).toBe(false)

  // Selection inside the first heading → raw content visible.
  editor.commands.setTextSelection(2)
  await nextTick()
  const content = editor.view.dom.querySelector('.dl-scene-heading-content') as HTMLElement | null
  expect(content?.hidden).toBe(false)
  const formattedNow = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
  expect(formattedNow?.hidden).toBe(true)

  expect(editor.getJSON()).toEqual(jsonBefore)
  editor.destroy()
})

it('switches the formatted heading when the format changes', async () => {
  const session = createWorkspaceSession(seedFeatureFilm())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
  await nextTick()
  editor.commands.setTextSelection(editor.state.doc.content.size - 1)
  await nextTick()

  session.setPreferredFormat('asian')
  await nextTick()
  const formatted = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
  expect(formatted?.textContent).toBe('旧货码头仓库 夜 内')

  session.setPreferredFormat('hollywood')
  await nextTick()
  expect(formatted?.textContent).toBe('INT. 旧货码头仓库 - 夜')
  editor.destroy()
})

it('appends the asian colon to character cues', async () => {
  const session = createWorkspaceSession(seedFeatureFilm())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
  await nextTick()

  const colon = editor.view.dom.querySelector('.dl-cue-colon') as HTMLElement | null
  expect(colon?.hidden).toBe(true)

  session.setPreferredFormat('asian')
  await nextTick()
  expect(colon?.hidden).toBe(false)
  editor.destroy()
})
```

Update `editor.test.ts` imports to add `setPreferredFormat` from `@dreamloom/screenplay-core`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @dreamloom/screenplay-react test -- editor.test.ts`
Expected: FAIL — `.dl-scene-heading-formatted` / `.dl-cue-colon` not found.

- [ ] **Step 3: Extend the SceneHeadingNodeView**

In `packages/screenplay-react/src/extensions/screenplay-nodes.ts`:

- Import `renderSceneHeadingText` from `../editor/format.js`.
- In `SceneHeadingNodeView`:
  - Add a `formattedSpan` (`<span class="dl-scene-heading-formatted">`), appended before `contentDOM` (order: numberSpan, formattedSpan, contentDOM).
  - Track `private editing = false`.
  - In the constructor, subscribe to selection changes: `this.unsubscribeSelection = props.editor.on('selectionUpdate', () => this.updateEditing())`.
  - Add `updateEditing()`: compute `const pos = this.getPos()`; if `pos === undefined` return; `const { from, to } = this.editor.state.selection`; `const editing = from >= pos && to <= pos + this.node.nodeSize`; if changed, set `this.editing` and `this.render(this.node)`.
  - In `render(node)`: after the number span logic, set `this.formattedSpan.textContent = renderSceneHeadingText(node.textContent, this.session.getPreferredFormat())`; `this.formattedSpan.hidden = this.editing`; `this.contentDOM.hidden = !this.editing`.
  - In `destroy()`, also unsubscribe the selection listener.
  - Note: if the click-to-edit caret placement is unreliable in jsdom (clicking the formatted span, then selection), the implementer may additionally listen to `focusin` on `this.dom` to force `this.editing = true` and `this.contentDOM.focus()`; keep the selection-based tests as the contract.

- [ ] **Step 4: Add the CharacterCueNodeView**

In `packages/screenplay-react/src/extensions/screenplay-nodes.ts`:

```ts
export class CharacterCueNodeView {
  dom: HTMLDivElement
  contentDOM: HTMLSpanElement
  private colonSpan: HTMLSpanElement
  private readonly session: WorkspaceSession
  private unsubscribe: (() => void) | null = null

  constructor(props: NodeViewRendererProps, session: WorkspaceSession) {
    this.session = session
    this.dom = document.createElement('div')
    this.dom.className = 'dl-character-cue'
    this.dom.setAttribute('data-block-type', 'character-cue')
    this.contentDOM = document.createElement('span')
    this.contentDOM.className = 'dl-character-cue-content'
    this.colonSpan = document.createElement('span')
    this.colonSpan.className = 'dl-cue-colon'
    this.colonSpan.textContent = '：'
    this.dom.append(this.contentDOM, this.colonSpan)
    this.unsubscribe = session.subscribe(() => this.render())
    this.render()
  }

  update(): boolean {
    this.render()
    return true
  }

  destroy(): void {
    this.unsubscribe?.()
  }

  private render(): void {
    this.colonSpan.hidden = this.session.getPreferredFormat() !== 'asian'
  }
}
```

Attach it to `CharacterCue` via `addNodeView` (same session-bridge pattern as `SceneHeading`; return `null` when no session is bridged).

- [ ] **Step 5: Sync the format prop to the session**

In `packages/screenplay-react/src/components/ScriptEditor.tsx`, add an effect (near the existing editor effects):

```tsx
useEffect(() => {
  if (session.getPreferredFormat() !== format) {
    session.setPreferredFormat(format)
  }
}, [session, format])
```

This makes `session.getPreferredFormat()` (read by the NodeViews and outline) follow the React format prop.

- [ ] **Step 6: Run the editor tests and the React suite**

Run: `pnpm --filter @dreamloom/screenplay-react test -- editor.test.ts`
Expected: PASS (the new NodeView tests may need jsdom iteration on selection/caret handling — keep the tests' observable contract).

Run: `pnpm --filter @dreamloom/screenplay-react test && pnpm --filter @dreamloom/screenplay-react lint`
Expected: all pass; no TS diagnostics.

- [ ] **Step 7: Commit**

```bash
git add packages/screenplay-react/src
git commit -m "feat: show reordered headings and asian cue colons in the editor"
```

### Task 5: Playground E2E updates and full verification

**Files:**
- Modify: `packages/screenplay-react/playground/e2e/format-rendering.spec.ts`

**Interfaces:**
- Consumes: the reordered heading rendering (Tasks 2-4).
- Produces: E2E assertions for the reordered heading display and the updated export preview.

- [ ] **Step 1: Update the failing E2E assertions**

In `packages/screenplay-react/playground/e2e/format-rendering.spec.ts`:

- The export preview now renders parsed location names — change the assertion:
  `await expect(page.getByTestId('export-preview')).toContainText('1. INT. 旧货码头仓库 - 夜')`
- Add a heading-reordering assertion in the first test (after toggling back to decimal numbering):

```ts
// The editor shows the reordered heading in the current format.
await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText('INT. 旧货码头仓库 - 夜')
await page.getByLabel('编号模式').selectOption('asian')
await expect(page.locator('.dl-scene-heading-formatted').first()).toHaveText('旧货码头仓库 夜 内')
```

- [ ] **Step 2: Run the E2E tests**

Run: `pnpm exec playwright test packages/screenplay-react/playground/e2e`
Expected: all pass (6 existing + the updated assertions).

- [ ] **Step 3: Run the complete verification suite**

Run: `pnpm lint && pnpm test && pnpm build && pnpm exec playwright test`
Expected: all typechecks, unit tests, builds and E2E tests pass.

- [ ] **Step 4: Commit**

```bash
git add packages/screenplay-react/playground/e2e
git commit -m "test: verify reordered headings and export in the playground"
```

## Coverage review

| Design requirement | Implementing tasks |
| --- | --- |
| laper typography (font stack, 16px/1.8, per-format weight/indent/alignment) | 3 |
| Scene number gray 13px | 3 |
| `parseHeadingFields` / `renderSceneHeadingText` / `renderCharacterCueText` | 2 |
| `renderSceneHeading` new signature with rawText | 2 |
| `SceneProjection.headingText` | 1 |
| NodeView display/edit separation (formatted on blur, raw on focus) | 4 |
| Character cue asian colon (code, not CSS content) | 2, 4 |
| Outline and export render reordered text | 2, 5 |
| Format prop synced to `session.preferredFormat` | 4 |
| Format switch never mutates the semantic tree (`getJSON`/`projection-json` stable) | 2, 4, 5 |
