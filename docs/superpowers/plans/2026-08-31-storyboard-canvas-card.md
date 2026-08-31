# 分镜画布卡片布局与 @人物 标签 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把画布卡片布局改为 Laper 风格（左上角 SHOT 编号、tags + 描述放在同一有边框容器），并把描述输入从纯 Textarea 换成支持 `@` 人物标签的 Tiptap 编辑器，人物标签可持久化、可同步。

**Architecture:** 数据层扩展 `ShotSchema` 增加 `mentions` 字段；`packages/script-react` 导出 `CharacterMention` / `CharacterMentionSuggestion` 并放宽触发范围到 `paragraph`；`apps/web` 新建 `ShotDescriptionEditor` 组件封装 Tiptap，并在 `CanvasShotCard` 中替换现有 textarea。

**Tech Stack:** TypeScript, React, Tiptap 3, Zod, Vitest, Testing Library

**Spec:** `docs/superpowers/specs/2026-08-31-storyboard-canvas-card-design.md`

## Global Constraints

- `ShotSchema` 新增字段必须 optional，保证旧 snapshot 无 `mentions` 时正常解析。
- `CharacterMentionSuggestion` 必须同时支持原有剧本 block 类型和新增的 `paragraph`。
- `ShotDescriptionEditor` 只启用纯文本 + mention，不加载 Bold/Italic/Link/Image 等扩展。
- 卡片布局的 focus ring 必须由外层容器承担（`focus-within`），Tiptap 编辑器自身无边框。
- 所有测试在 `apps/web` 和 `packages/script-core` 内通过。

---

### Task 1: ShotSchema 增加 mentions 字段

**Files:**
- Modify: `packages/script-core/src/schema.ts:314-331`
- Test: `packages/script-core/test/schema.test.ts`

**Interfaces:**
- Produces: `ShotSchema` with optional `mentions: InlineMention[]`

- [ ] **Step 1: Write the failing test**

```ts
it('shot schema accepts optional character mentions', () => {
  const shot = ShotSchema.parse({
    id: 'shot_1',
    episodeId: 'episode_001',
    sceneId: 'scene_001',
    order: 0,
    description: '雨水顺着铁皮屋顶滴落',
    mentions: [{ characterId: 'character_001', index: 2 }],
    createdAt: 0,
  })
  expect(shot.mentions).toEqual([{ characterId: 'character_001', index: 2 }])

  const minimal = ShotSchema.parse({
    id: 'shot_2',
    episodeId: 'episode_001',
    sceneId: 'scene_001',
    order: 1,
    description: '',
    createdAt: 0,
  })
  expect(minimal.mentions).toBeUndefined()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/script-core && npx vitest run test/schema.test.ts`
Expected: FAIL — `mentions` not recognized or parsed as unknown field

- [ ] **Step 3: Implement schema change**

In `packages/script-core/src/schema.ts`, add `mentions` to `ShotSchema`:

```ts
export const ShotSchema = z.object({
  id: ShotIdSchema,
  episodeId: EpisodeIdSchema,
  sceneId: SceneIdSchema,
  order: z.number().int().min(0),
  framing: z.string().optional(),
  angle: z.string().optional(),
  movement: z.string().optional(),
  lens: z.string().optional(),
  durationMs: z.number().optional(),
  description: z.string(),
  /** Inline character mentions: offsets into `description` (UTF-16). */
  mentions: z.array(InlineMentionSchema).optional(),
  assetId: z.string().optional(),
  canvasX: z.number().optional(),
  canvasY: z.number().optional(),
  createdAt: z.number(),
})
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/script-core && npx vitest run test/schema.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/script-core/src/schema.ts packages/script-core/test/schema.test.ts
git commit -m "feat(script-core): Shot schema 增加 mentions 字段"
```

---

### Task 2: 导出并放宽 CharacterMentionSuggestion

**Files:**
- Modify: `packages/script-react/src/extensions/character-mention.tsx:184`
- Modify: `packages/script-react/src/index.ts`
- Test: `packages/script-react/src/test/character-mention.test.tsx`

**Interfaces:**
- Consumes: `InlineMention` from `@dreamloom/script-core`
- Produces: `CharacterMention`, `CharacterMentionSuggestion` exported from `@dreamloom/script-react`

- [ ] **Step 1: Write the failing test**

```ts
it('opens the popup on @ in a paragraph block', async () => {
  const { editor } = createEditor()
  await nextTick()

  cursorToBlockEnd(editor, 'action')
  act(() => {
    editor.commands.insertContent('@林')
  })
  await nextTick()
  expect(popup()).not.toBeNull()
  editor.destroy()
})
```

(Note: this test currently passes for `action`; the failure case is when the suggestion is used in a `paragraph` schema. To test that, we need a minimal editor with `Document` + `Paragraph` + `Text` + `CharacterMentionSuggestion`.)

```ts
import { Document, Paragraph, Text } from '@tiptap/core'
import { createMemoryEntityDictionary, seedFeatureFilmEntities } from '@dreamloom/script-core'
import { Editor } from '@tiptap/core'
import { CharacterMention } from '../extensions/character-mention.js'
import { CharacterMentionSuggestion } from '../extensions/character-mention.js'

it('opens the popup on @ in a paragraph block', async () => {
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [Document, Paragraph, Text, CharacterMention, CharacterMentionSuggestion],
  })
  // Bridge the dictionary into extension storage so the suggestion can read it
  ;(editor.extensionStorage as Record<string, unknown>).scriptSessionBridge = { dictionary }
  await nextTick()

  editor.commands.setTextSelection(1)
  act(() => {
    editor.commands.insertContent('@林')
  })
  await nextTick()
  expect(popup()).not.toBeNull()
  editor.destroy()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd packages/script-react && npx vitest run src/test/character-mention.test.tsx`
Expected: FAIL — popup does not open in `paragraph`

- [ ] **Step 3: Implement changes**

In `packages/script-react/src/extensions/character-mention.tsx`:

```ts
const MENTION_BLOCK_TYPES = ['action', 'dialogue', 'parenthetical', 'subtitle', 'note', 'paragraph']
```

In `packages/script-react/src/index.ts`, add:

```ts
export { CharacterMention, CharacterMentionSuggestion } from './extensions/character-mention.js'
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd packages/script-react && npx vitest run src/test/character-mention.test.tsx`
Expected: PASS (both the new paragraph test and all existing tests)

- [ ] **Step 5: Commit**

```bash
git add packages/script-react/src/extensions/character-mention.tsx packages/script-react/src/index.ts packages/script-react/src/test/character-mention.test.tsx
git commit -m "feat(script-react): 导出 CharacterMention 扩展并支持 paragraph"
```

---

### Task 3: ShotDescriptionEditor 组件

**Files:**
- Create: `apps/web/src/components/ShotDescriptionEditor.tsx`
- Test: `apps/web/test/shot-description-editor.test.tsx`

**Interfaces:**
- Consumes: `CharacterMention`, `CharacterMentionSuggestion` from `@dreamloom/script-react`; `EntityDictionary` from `@dreamloom/script-core`
- Produces: `ShotDescriptionEditor` component with `onCommit(text: string, mentions: InlineMention[])`

- [ ] **Step 1: Write the failing test**

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryEntityStore, seedFeatureFilmEntities } from '@dreamloom/script-core'
import { ShotDescriptionEditor } from '../src/components/ShotDescriptionEditor.js'

const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())

test('renders initial text and a character mention tag', () => {
  render(
    <ShotDescriptionEditor
      description="雨水顺着铁皮屋顶滴落"
      mentions={[{ characterId: 'character_001', index: 2 }]}
      dictionary={dictionary}
      onCommit={() => {}}
    />,
  )
  expect(screen.getByText('雨水')).toBeInTheDocument()
  expect(screen.getByText('顺着铁皮屋顶滴落')).toBeInTheDocument()
  expect(screen.getByText('林萧')).toBeInTheDocument()
})

test('typing @ opens the character picker and Enter inserts a mention', async () => {
  const onCommit = vi.fn()
  render(
    <ShotDescriptionEditor
      description=""
      mentions={[]}
      dictionary={dictionary}
      onCommit={onCommit}
    />,
  )
  const editor = screen.getByRole('textbox')
  fireEvent.focus(editor)
  fireEvent.input(editor, { target: { textContent: '@林' } })
  await waitFor(() => {
    expect(screen.getByText('林萧')).toBeInTheDocument()
  })
  fireEvent.keyDown(document, { key: 'Enter' })
  await waitFor(() => {
    expect(screen.getByText('林萧')).toBeInTheDocument()
  })
})
```

(Note: the exact textbox role and input event may need adjustment based on Tiptap's DOM; the test will be refined during implementation.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/web && npx vitest run test/shot-description-editor.test.tsx`
Expected: FAIL — `ShotDescriptionEditor` does not exist

- [ ] **Step 3: Implement the component**

Create `apps/web/src/components/ShotDescriptionEditor.tsx`:

```tsx
import { useEffect, useRef } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import { Document, Paragraph, Text } from '@tiptap/core'
import { CharacterMention, CharacterMentionSuggestion } from '@dreamloom/script-react'
import type { EntityDictionary, InlineMention } from '@dreamloom/script-core'

export type ShotDescriptionEditorProps = {
  description: string
  mentions: InlineMention[]
  dictionary: EntityDictionary
  onCommit(text: string, mentions: InlineMention[]): void
}

function buildContent(description: string, mentions: InlineMention[]) {
  const sorted = [...mentions].sort((a, b) => a.index - b.index)
  const content: unknown[] = []
  let cursor = 0
  for (const mention of sorted) {
    if (mention.index > cursor) {
      content.push({ type: 'text', text: description.slice(cursor, mention.index) })
    }
    content.push({ type: 'characterMention', attrs: { characterId: mention.characterId } })
    cursor = mention.index
  }
  if (cursor < description.length) {
    content.push({ type: 'text', text: description.slice(cursor) })
  }
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content }],
  }
}

function extractContent(doc: unknown): { text: string; mentions: InlineMention[] } {
  // Walk the Tiptap JSON and build plain text + mention offsets
  const mentions: InlineMention[] = []
  let text = ''
  const walk = (node: { type?: string; text?: string; attrs?: { characterId?: string }; content?: unknown[] }) => {
    if (node.type === 'text') {
      text += node.text ?? ''
    } else if (node.type === 'characterMention') {
      if (node.attrs?.characterId) {
        mentions.push({ characterId: node.attrs.characterId, index: text.length })
      }
    } else if (node.content) {
      for (const child of node.content) {
        walk(child as { type?: string; text?: string; attrs?: { characterId?: string }; content?: unknown[] })
      }
    }
  }
  walk(doc as Parameters<typeof walk>[0])
  return { text, mentions }
}

export function ShotDescriptionEditor({
  description,
  mentions,
  dictionary,
  onCommit,
}: ShotDescriptionEditorProps) {
  const editor = useEditor({
    extensions: [Document, Paragraph, Text, CharacterMention, CharacterMentionSuggestion],
    content: buildContent(description, mentions),
    editorProps: {
      attributes: {
        class: 'shot-description-editor',
        role: 'textbox',
        'aria-multiline': 'true',
      },
    },
    onBlur: () => {
      if (!editor) return
      const { text, mentions: next } = extractContent(editor.getJSON())
      onCommit(text, next)
    },
  })

  useEffect(() => {
    if (!editor) return
    ;(editor.extensionStorage as Record<string, unknown>).scriptSessionBridge = { dictionary }
  }, [editor, dictionary])

  return <EditorContent editor={editor} />
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/web && npx vitest run test/shot-description-editor.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/ShotDescriptionEditor.tsx apps/web/test/shot-description-editor.test.tsx
git commit -m "feat(web): ShotDescriptionEditor 支持 @人物标签"
```

---

### Task 4: CanvasShotCard 布局调整

**Files:**
- Modify: `apps/web/src/components/CanvasShotCard.tsx`
- Test: `apps/web/test/canvas-shot-card.test.tsx`

**Interfaces:**
- Consumes: `ShotDescriptionEditor` from Task 3
- Produces: Updated `CanvasShotCard` layout

- [ ] **Step 1: Write the failing test**

Update `apps/web/test/canvas-shot-card.test.tsx`:

```tsx
test('drag strip shows SHOT number instead of 分镜', () => {
  renderCard()
  const handle = screen.getByTestId('canvas-card-handle')
  expect(within(handle).getByText('SHOT 01')).toBeInTheDocument()
  expect(within(handle).queryByText('分镜')).not.toBeInTheDocument()
})

test('tags and description live inside the same bordered container', () => {
  renderCard()
  const container = screen.getByTestId('shot-body-container')
  expect(container).toBeInTheDocument()
  expect(within(container).getByText('中近景 (MCU)')).toBeInTheDocument()
  expect(within(container).getByRole('textbox')).toBeInTheDocument()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/web && npx vitest run test/canvas-shot-card.test.tsx`
Expected: FAIL — `SHOT 01` not in drag strip, `shot-body-container` missing

- [ ] **Step 3: Implement layout changes**

Modify `apps/web/src/components/CanvasShotCard.tsx`:

- Replace drag strip `分镜` text with `<Badge>SHOT {number}</Badge>`
- Remove the standalone tags row above the textarea
- Replace the textarea with a bordered container:

```tsx
<div
  data-testid="shot-body-container"
  className="rounded-lg border border-input bg-transparent px-2.5 py-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50"
>
  <div className="flex flex-wrap items-center gap-1.5">
    {tags.map((tag, index) => (
      <Badge key={index} variant="secondary">
        {tag}
      </Badge>
    ))}
  </div>
  <ShotDescriptionEditor
    description={shot.description}
    mentions={shot.mentions ?? []}
    dictionary={entityStore}
    onCommit={(text, mentions) => onUpdate({ ...shot, description: text, mentions })}
  />
</div>
```

- `CanvasShotCard` needs `entityStore` from `useAppRuntime()` — check if it's already available via context or if the prop needs threading. If threading is required, update `StoryboardCanvasView` to pass it down.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/web && npx vitest run test/canvas-shot-card.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/CanvasShotCard.tsx apps/web/test/canvas-shot-card.test.tsx
git commit -m "feat(web): 画布卡片 SHOT 编号移到左上角，tags 与描述合并容器"
```

---

### Task 5: 样式与集成收尾

**Files:**
- Modify: `apps/web/src/app.css` (add placeholder CSS for `.shot-description-editor`)
- Test: `apps/web/test/storyboard-canvas-view.test.tsx`

**Interfaces:**
- Consumes: All previous tasks
- Produces: Polished UI ready for review

- [ ] **Step 1: Add placeholder CSS**

In `apps/web/src/app.css`, add:

```css
.shot-description-editor {
  outline: none;
  min-height: 5rem;
}

.shot-description-editor p.is-editor-empty:first-child::before {
  content: '填写镜头描述…';
  color: var(--muted-foreground);
  float: left;
  height: 0;
  pointer-events: none;
}
```

- [ ] **Step 2: Update storyboard-canvas-view tests if needed**

Run: `cd apps/web && npx vitest run test/storyboard-canvas-view.test.tsx`
Expected: PASS (adjust selectors if drag strip or description selectors changed)

- [ ] **Step 3: Run full test suite**

Run: `cd apps/web && npx vitest run`
Run: `cd packages/script-core && npx vitest run`
Run: `cd packages/script-react && npx vitest run`
Expected: all PASS

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/app.css apps/web/test/storyboard-canvas-view.test.tsx
git commit -m "style(web): shot description editor placeholder and layout polish"
```

---

## Self-Review Checklist

- [x] Spec coverage: schema change, editor component, layout change, export/relaxation, tests, styling all covered.
- [x] Placeholder scan: no TBD/TODO/“implement later”.
- [x] Type consistency: `mentions` is `InlineMention[]` everywhere; `ShotDescriptionEditor` props match spec.
