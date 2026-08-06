# Screenplay Format Rendering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the Hollywood/Asian screenplay rendering up to the laper.ai `script_format_config` level: scene numbers, numbering mode, start number, skip-I/O, left/right numbers, OMITTED text, and minimal presentation — all as a persisted, presentation-only configuration over the existing shared semantic tree.

**Architecture:** A `ScriptFormatConfig` lives in the workspace `settings` map (same layer as `preferredFormat`), persisted with the workspace but never part of the `episodes` semantic snapshot. Scene numbers are **derived** from document structure (scene-heading order + config), never stored. The editor renders the number via a custom `SceneHeadingNodeView` (display-only DOM element; the raw editable heading text stays the node's content). The outline and export share the same pure `deriveSceneNumber`/`renderSceneHeading` functions so all three surfaces agree.

**Tech Stack:** TypeScript, pnpm/Turbo workspaces, `loro-crdt`, Tiptap 3 / ProseMirror NodeView, Vitest, Playwright (existing setup).

## Global Constraints

- Format switching and format-config changes must NOT modify the semantic tree: no new nodes, no changed `blockId`/`sceneId`, no changed entity references, no changed heading raw text.
- Styles must NOT use CSS `content` to invent screenplay values; derived numbers are written by code into dedicated DOM elements.
- Scene numbers are derived from document structure + config; they are never stored as authoritative data. Moving/inserting scenes renumbers them.
- `ScriptFormatConfig` is stored in `settings.formatConfig` via `WorkspaceSession.setFormatConfig`; it must not appear in `exportSnapshot().episodes`.
- Only two publishable packages: `@dreamloom/screenplay-core` and `@dreamloom/screenplay-react`.
- Do not modify `docs/laper-reference.md`.

---

### Task 1: Core — ScriptFormatConfig type and session config API

**Files:**
- Modify: `packages/screenplay-core/src/schema.ts`
- Modify: `packages/screenplay-core/src/workspace.ts`
- Create: `packages/screenplay-core/test/format-config.test.ts`
- Modify: `packages/screenplay-core/src/index.ts`

**Interfaces:**
- Produces:
  - `export type SceneNumberingStyle = 'decimal' | 'asian'`
  - `export type ScriptFormatConfig = { showSceneNumbers: boolean; numberingStyle: SceneNumberingStyle; startSceneNumber: number; skipIO: boolean; sceneNumberPosition: 'left' | 'right'; omittedText: string; minimal: boolean }`
  - `export const DEFAULT_FORMAT_CONFIG: ScriptFormatConfig`
  - `WorkspaceSession.getFormatConfig(): ScriptFormatConfig`
  - `WorkspaceSession.setFormatConfig(config: ScriptFormatConfig): void`
- Consumes: the existing `settings` mergeable map in the workspace Loro document.

- [ ] **Step 1: Write the failing format-config test**

Create `packages/screenplay-core/test/format-config.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FORMAT_CONFIG,
  createWorkspaceSession,
  seedFeatureFilm,
} from '../src/index.js'

describe('format config', () => {
  it('defaults to scene numbers on, decimal style, start 1', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    expect(session.getFormatConfig()).toEqual(DEFAULT_FORMAT_CONFIG)
  })

  it('persists a custom config without touching the semantic episodes', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const before = session.exportSnapshot().episodes

    session.setFormatConfig({
      showSceneNumbers: false,
      numberingStyle: 'asian',
      startSceneNumber: 3,
      skipIO: true,
      sceneNumberPosition: 'right',
      omittedText: '删节',
      minimal: true,
    })

    expect(session.getFormatConfig()).toEqual({
      showSceneNumbers: false,
      numberingStyle: 'asian',
      startSceneNumber: 3,
      skipIO: true,
      sceneNumberPosition: 'right',
      omittedText: '删节',
      minimal: true,
    })
    expect(session.exportSnapshot().episodes).toEqual(before)
  })

  it('round-trips through export/import updates', () => {
    const source = createWorkspaceSession(seedFeatureFilm())
    source.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, minimal: true })
    const replica = createWorkspaceSession(seedFeatureFilm())
    replica.importUpdate(source.exportUpdate())
    expect(replica.getFormatConfig().minimal).toBe(true)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @dreamloom/screenplay-core test -- format-config.test.ts`
Expected: FAIL — `getFormatConfig`/`setFormatConfig` are not functions.

- [ ] **Step 3: Add the config types to schema.ts**

Append to `packages/screenplay-core/src/schema.ts` (after the `ScreenplayFormatSchema` block):

```ts
// ─── Presentation format config ──────────────────────────────────────────────

export const SceneNumberingStyleSchema = z.enum(['decimal', 'asian'])
export type SceneNumberingStyle = z.infer<typeof SceneNumberingStyleSchema>

export const ScriptFormatConfigSchema = z.object({
  showSceneNumbers: z.boolean(),
  numberingStyle: SceneNumberingStyleSchema,
  startSceneNumber: z.number().int().min(0),
  skipIO: z.boolean(),
  sceneNumberPosition: z.enum(['left', 'right']),
  omittedText: z.string(),
  minimal: z.boolean(),
})
export type ScriptFormatConfig = z.infer<typeof ScriptFormatConfigSchema>

export const DEFAULT_FORMAT_CONFIG: ScriptFormatConfig = {
  showSceneNumbers: true,
  numberingStyle: 'decimal',
  startSceneNumber: 1,
  skipIO: false,
  sceneNumberPosition: 'left',
  omittedText: 'OMITTED',
  minimal: false,
}
```

- [ ] **Step 4: Add session methods to workspace.ts**

In `WorkspaceSession` (near `getPreferredFormat`/`setPreferredFormat`), add:

```ts
getFormatConfig(): ScriptFormatConfig {
  const workspace = this.doc.getMap(WORKSPACE_KEY)
  const settings = workspace.get('settings') as LoroMap | undefined
  const stored = settings?.get('formatConfig') as Record<string, unknown> | undefined
  const parsed = ScriptFormatConfigSchema.safeParse(stored)
  return parsed.success ? parsed.data : { ...DEFAULT_FORMAT_CONFIG }
}

setFormatConfig(config: ScriptFormatConfig): void {
  const workspace = this.doc.getMap(WORKSPACE_KEY)
  const settings = workspace.ensureMergeableMap('settings')
  this.transaction(() => {
    settings.set('formatConfig', { ...config })
  }, 'setFormatConfig')
}
```

Update the schema import in `workspace.ts` to include `ScriptFormatConfig`, `ScriptFormatConfigSchema`, `DEFAULT_FORMAT_CONFIG`.

- [ ] **Step 5: Verify the config API is exported**

`DEFAULT_FORMAT_CONFIG`, `ScriptFormatConfigSchema` and the types are already reachable via `export * from './schema.js'` in `packages/screenplay-core/src/index.ts`; no index.ts edit needed. Confirm by grepping `DEFAULT_FORMAT_CONFIG` in `src/index.ts`'s re-export path.

- [ ] **Step 6: Run the test to verify it passes**

Run: `pnpm --filter @dreamloom/screenplay-core test -- format-config.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add packages/screenplay-core/src packages/screenplay-core/test/format-config.test.ts
git commit -m "feat: add persisted screenplay format config"
```

### Task 2: Core — scene status attribute, setSceneStatus command, projection reads status

**Files:**
- Modify: `packages/screenplay-core/src/schema.ts`
- Modify: `packages/screenplay-core/src/fixtures.ts`
- Modify: `packages/screenplay-core/src/workspace.ts`
- Modify: `packages/screenplay-core/src/commands.ts`
- Modify: `packages/screenplay-core/src/projection.ts`
- Create: `packages/screenplay-core/test/scene-status.test.ts`

**Interfaces:**
- Consumes: `WorkspaceSession`, `CommandResult`, `SceneStatus` from Task 1.
- Produces:
  - `SceneStatus` extended with `'omitted'` (union becomes `'outline' | 'draft' | 'final' | 'omitted'`).
  - `SceneHeadingNode` / `SceneHeadingAttrs` gain `status: SceneStatus`.
  - `export function setSceneStatus(session: WorkspaceSession, input: { sceneId: SceneId; status: SceneStatus }): CommandResult<void>`
  - `SceneProjection.status` now reads the heading's `status` attribute (was hardcoded `'draft'`).
  - `WorkspaceSession.getScene(sceneId)` returns `status` from the attribute.

- [ ] **Step 1: Write the failing scene-status test**

Create `packages/screenplay-core/test/scene-status.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import {
  createWorkspaceSession,
  seedFeatureFilm,
  setSceneStatus,
} from '../src/index.js'

describe('scene status', () => {
  it('marks a scene omitted and reflects it in the projection', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const result = setSceneStatus(session, { sceneId: 'scene_002', status: 'omitted' })

    expect(result.ok).toBe(true)
    const scene = session.getSceneProjection('scene_002')
    expect(scene?.status).toBe('omitted')
    expect(session.getScene('scene_002')?.status).toBe('omitted')
  })

  it('rejects an unknown scene without committing', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const before = session.exportSnapshot()
    const result = setSceneStatus(session, { sceneId: 'scene_missing', status: 'omitted' })
    expect(result.ok).toBe(false)
    expect(session.exportSnapshot()).toEqual(before)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @dreamloom/screenplay-core test -- scene-status.test.ts`
Expected: FAIL — `setSceneStatus` is not a function; `status` property missing.

- [ ] **Step 3: Extend schema.ts**

In `schema.ts`:
- Change `SceneStatusSchema` to `z.enum(['outline', 'draft', 'final', 'omitted'])`.
- Add `status: SceneStatusSchema.default('draft')` to `SceneHeadingNodeSchema`.
- Add `status: SceneStatus` to the `SceneHeadingAttrs` type.
- Update the `Scene` type's `status` comment if needed (it already uses `SceneStatus`).

- [ ] **Step 4: Update the fixture**

In `packages/screenplay-core/src/fixtures.ts`, add `status: 'draft'` to each of the three `sceneHeading` blocks (`block_001`, `block_005`, `block_007`).

- [ ] **Step 5: Update workspace.ts seed/decode and add the status helper**

- In `writeNode` (the `sceneHeading` case), add `attrs.set('status', block.status)`.
- In `decodeNode` (the `sceneHeading` case), add `status: (attrs?.get('status') as SceneStatus | undefined) ?? 'draft'`.
- In `getScene`, replace `status: 'draft'` with `status: (attrs.get('status') as SceneStatus | undefined) ?? 'draft'`.
- Add an internal helper method to `WorkspaceSession` (near `setSceneLocationRef`):

```ts
setSceneStatusRef(sceneId: SceneId, status: SceneStatus): void {
  for (const episodeId of this.getEpisodeIds()) {
    const index = findSceneHeadingIndex(this.doc, episodeId, sceneId)
    if (index !== undefined) {
      const node = getScriptChildren(getScriptMap(this.doc, episodeId)).get(index)
      if (node instanceof LoroMap) {
        getNodeAttrs(node).set('status', status)
      }
      return
    }
  }
}
```

Import `SceneStatus` in `workspace.ts`.

- [ ] **Step 6: Add the setSceneStatus command**

In `packages/screenplay-core/src/commands.ts`, add:

```ts
export function setSceneStatus(
  session: WorkspaceSession,
  input: { sceneId: SceneId; status: SceneStatus },
): CommandResult<void> {
  if (!session.getScene(input.sceneId)) {
    return { ok: false, code: 'NOT_FOUND' }
  }
  session.transaction(() => {
    session.setSceneStatusRef(input.sceneId, input.status)
  }, 'setSceneStatus')
  return { ok: true, value: undefined }
}
```

Import `SceneStatus` in `commands.ts`; export `setSceneStatus` from `index.ts`.

- [ ] **Step 7: Update the projection**

In `packages/screenplay-core/src/projection.ts`, in `getEpisodeProjection`'s `sceneHeading` branch, change `status: 'draft'` to:

```ts
status: block.status,
```

(`block` is the decoded `ScreenplayNode`; its `sceneHeading` variant now carries `status`.)

- [ ] **Step 8: Run the core test suite**

Run: `pnpm --filter @dreamloom/screenplay-core test`
Expected: all tests pass (existing schema/commands/projection tests still green — the fixture now has `status: 'draft'`, `seedFeatureFilm()` still parses).

- [ ] **Step 9: Commit**

```bash
git add packages/screenplay-core
git commit -m "feat: support scene omitted status"
```

### Task 3: React — numbering derivation, heading renderer, episode text export

**Files:**
- Modify: `packages/screenplay-react/src/editor/format.ts`
- Modify: `packages/screenplay-react/src/components/ScriptOutline.tsx`
- Create: `packages/screenplay-react/src/hooks/useScriptFormatConfig.ts`
- Create: `packages/screenplay-react/src/test/format.test.ts`
- Modify: `packages/screenplay-react/src/index.ts`

**Interfaces:**
- Consumes: `ScriptFormatConfig`, `DEFAULT_FORMAT_CONFIG`, `SceneHeadingAttrs`, `SceneStatus`, `ScreenplayFormat`, `EpisodeSnapshot` from `@dreamloom/screenplay-core`.
- Produces:
  - `export type SceneRef = { intExt: IntExt; locationId: LocationId | null }`
  - `export function deriveSceneNumber(previous: SceneRef | null, current: SceneRef, sequence: number, config: ScriptFormatConfig): number | null`
  - `export function renderSceneHeading(attrs: SceneHeadingAttrs, format: ScreenplayFormat, config: ScriptFormatConfig, sceneNumber: number | null): string`
  - `export function renderEpisodeText(episode: EpisodeSnapshot, format: ScreenplayFormat, config: ScriptFormatConfig): string`
  - `export function useScriptFormatConfig(session: WorkspaceSession): ScriptFormatConfig`
  - `ScriptOutline` renders each scene with its derived number and the format config.

- [ ] **Step 1: Write the failing format tests**

Create `packages/screenplay-react/src/test/format.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/screenplay-core'
import {
  DEFAULT_FORMAT_CONFIG,
  deriveSceneNumber,
  renderEpisodeText,
  renderSceneHeading,
  useScriptFormatConfig,
} from '../index.js'
import type { SceneHeadingAttrs } from '@dreamloom/screenplay-core'

const heading = (overrides: Partial<SceneHeadingAttrs> = {}): SceneHeadingAttrs => ({
  blockId: 'block_001',
  sceneId: 'scene_001',
  intExt: 'INT',
  locationId: 'location_001',
  timeOfDay: '夜',
  status: 'draft',
  ...overrides,
})

describe('deriveSceneNumber', () => {
  it('numbers scenes sequentially from the start number', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, startSceneNumber: 3 }
    expect(deriveSceneNumber(null, { intExt: 'INT', locationId: 'location_001' }, 0, config)).toBe(3)
    expect(
      deriveSceneNumber(
        { intExt: 'INT', locationId: 'location_001' },
        { intExt: 'EXT', locationId: 'location_002' },
        1,
        config,
      ),
    ).toBe(4)
  })

  it('returns null for a continuous scene when skipIO is on', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, skipIO: true }
    const previous = { intExt: 'INT' as const, locationId: 'location_001' }
    expect(deriveSceneNumber(previous, previous, 1, config)).toBeNull()
  })

  it('ignores skipIO when the I/O or location changes', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, skipIO: true }
    const previous = { intExt: 'INT' as const, locationId: 'location_001' }
    expect(
      deriveSceneNumber(previous, { intExt: 'EXT', locationId: 'location_001' }, 1, config),
    ).toBe(2)
  })
})

describe('renderSceneHeading', () => {
  it('renders decimal numbers for hollywood', () => {
    expect(renderSceneHeading(heading(), 'hollywood', DEFAULT_FORMAT_CONFIG, 1)).toBe(
      '1. INT. location_001 - 夜',
    )
  })

  it('renders asian numbering style', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, numberingStyle: 'asian' as const }
    expect(renderSceneHeading(heading(), 'hollywood', config, 2)).toBe('第2场 INT. location_001 - 夜')
  })

  it('places the number on the right when configured', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, sceneNumberPosition: 'right' as const }
    expect(renderSceneHeading(heading(), 'asian', config, 1)).toBe('内景. location_001 - 夜 1.')
  })

  it('omits the number when null and shows omittedText for omitted scenes', () => {
    expect(renderSceneHeading(heading(), 'hollywood', DEFAULT_FORMAT_CONFIG, null)).toBe(
      'INT. location_001 - 夜',
    )
    expect(
      renderSceneHeading(heading({ status: 'omitted' }), 'hollywood', DEFAULT_FORMAT_CONFIG, 1),
    ).toBe('OMITTED')
  })
})

describe('renderEpisodeText', () => {
  it('renders a plain-text screenplay with numbered headings', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const episode = session.exportSnapshot().episodes.episode_001!
    const text = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG)
    expect(text).toContain('1. INT. location_001 - 夜')
    expect(text).toContain('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')
  })
})

describe('useScriptFormatConfig', () => {
  it('returns the session config', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const { result } = renderHook(() => useScriptFormatConfig(session))
    expect(result.current).toEqual(DEFAULT_FORMAT_CONFIG)
  })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @dreamloom/screenplay-react test -- format.test.ts`
Expected: FAIL — `deriveSceneNumber`/`renderSceneHeading`/`renderEpisodeText`/`useScriptFormatConfig` missing or signature mismatch.

- [ ] **Step 3: Rewrite format.ts**

Replace `packages/screenplay-react/src/editor/format.ts` with:

```ts
import type {
  EpisodeSnapshot,
  IntExt,
  LocationId,
  SceneHeadingAttrs,
  ScreenplayFormat,
  ScriptFormatConfig,
} from '@dreamloom/screenplay-core'

export type SceneRef = { intExt: IntExt; locationId: LocationId | null }

/**
 * Derive a scene's display number from document structure + config. A scene
 * whose I/O and location are identical to the previous scene is a continuous
 * scene: with `skipIO` it takes no new number. Numbers are never stored.
 */
export function deriveSceneNumber(
  previous: SceneRef | null,
  current: SceneRef,
  sequence: number,
  config: ScriptFormatConfig,
): number | null {
  if (
    config.skipIO &&
    previous &&
    previous.intExt === current.intExt &&
    previous.locationId === current.locationId
  ) {
    return null
  }
  return sequence + config.startSceneNumber
}

/**
 * Render a scene heading for the chosen presentation format and config. This
 * is display-only and never mutates the semantic tree.
 */
export function renderSceneHeading(
  attrs: SceneHeadingAttrs,
  format: ScreenplayFormat,
  config: ScriptFormatConfig,
  sceneNumber: number | null,
): string {
  if (attrs.status === 'omitted') return config.omittedText
  const intExt = format === 'hollywood' ? hollywoodIntExt(attrs.intExt) : asianIntExt(attrs.intExt)
  const location = attrs.locationId ?? ''
  const heading = `${intExt}. ${location} - ${attrs.timeOfDay}`
  if (sceneNumber === null) return heading
  const label = config.numberingStyle === 'asian' ? `第${sceneNumber}场` : `${sceneNumber}.`
  return config.sceneNumberPosition === 'right' ? `${heading} ${label}` : `${label} ${heading}`
}

function hollywoodIntExt(value: SceneHeadingAttrs['intExt']): string {
  return value === 'EXT' ? 'EXT' : value === 'INT_EXT' ? 'INT/EXT' : 'INT'
}

function asianIntExt(value: SceneHeadingAttrs['intExt']): string {
  return value === 'EXT' ? '外景' : value === 'INT_EXT' ? '内外景' : '内景'
}

/** Plain-text screenplay export preview (display-only derivation). */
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
      const previous = refs.length > 0 ? refs[refs.length - 1] : null
      const number = deriveSceneNumber(previous, ref, refs.length, config)
      refs.push(ref)
      lines.push(
        renderSceneHeading(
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
    } else {
      lines.push(block.text)
    }
  }
  return lines.join('\n')
}

/** CSS class applied to the shared semantic DOM for a presentation format. */
export function formatClassName(format: ScreenplayFormat): string {
  return format === 'hollywood' ? 'dl-format-hollywood' : 'dl-format-asian'
}
```

- [ ] **Step 4: Add the useScriptFormatConfig hook**

Create `packages/screenplay-react/src/hooks/useScriptFormatConfig.ts`:

```ts
import { useEffect, useState } from 'react'
import type { ScriptFormatConfig, WorkspaceSession } from '@dreamloom/screenplay-core'

/** Subscribe to session changes (config lives in settings) and return it. */
export function useScriptFormatConfig(session: WorkspaceSession): ScriptFormatConfig {
  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((value) => value + 1)), [session])
  void version
  return session.getFormatConfig()
}
```

- [ ] **Step 5: Update ScriptOutline to render numbers**

Modify `packages/screenplay-react/src/components/ScriptOutline.tsx`:

- Import `deriveSceneNumber` and `useScriptFormatConfig`; import `SceneRef` type from `../editor/format.js`.
- Inside the component, after `const projection = useScriptProjection(session, episodeId)`, add:

```tsx
const config = useScriptFormatConfig(session)
let previous: SceneRef | null = null
const numbers = new Map<string, number | null>()
projection.scenes.forEach((scene, index) => {
  const ref: SceneRef = { intExt: scene.intExt, locationId: scene.locationId }
  numbers.set(scene.sceneId, deriveSceneNumber(previous, ref, index, config))
  previous = ref
})
```

- Replace the `renderSceneHeading(...)` call inside the map with:

```tsx
{renderSceneHeading(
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

- [ ] **Step 6: Export the new API from index.ts**

In `packages/screenplay-react/src/index.ts`:
- `export { deriveSceneNumber, renderEpisodeText } from './editor/format.js'` (add to the existing `format` export line).
- Add `export { useScriptFormatConfig } from './hooks/useScriptFormatConfig.js'`.
- Add `export type { SceneRef } from './editor/format.js'`.

- [ ] **Step 7: Run the format tests and the React suite**

Run: `pnpm --filter @dreamloom/screenplay-react test -- format.test.ts`
Expected: PASS.

Run: `pnpm --filter @dreamloom/screenplay-react test`
Expected: all React tests pass (ScriptOutline renders — no existing test asserts the outline heading string).

- [ ] **Step 8: Commit**

```bash
git add packages/screenplay-react
git commit -m "feat: derive scene numbers and render formatted headings"
```

### Task 4: React — SceneHeadingNodeView renders the scene number in the editor

**Files:**
- Modify: `packages/screenplay-react/src/extensions/screenplay-nodes.ts`
- Modify: `packages/screenplay-react/src/extensions/screenplay-commands.ts`
- Modify: `packages/screenplay-react/src/test/editor.test.ts`

**Interfaces:**
- Consumes: `deriveSceneNumber`, `SceneRef` (Task 3); `WorkspaceSession`, `ScriptFormatConfig` (core).
- Produces: `SceneHeadingNodeView` class (display-only scene-number span + editable contentDOM); the `sceneHeading` node gains `addNodeView`; `createScreenplayExtensions` registers a `screenplaySessionBridge` extension so NodeViews can read the session.

- [ ] **Step 1: Write the failing NodeView tests**

Append to `packages/screenplay-react/src/test/editor.test.ts`:

```ts
it('renders scene numbers in the editor without touching getJSON', async () => {
  const session = createWorkspaceSession(seedFeatureFilm())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
  await nextTick()
  const jsonBefore = editor.getJSON()

  const numbers = await Promise.resolve(
    Array.from(editor.view.dom.querySelectorAll('.dl-scene-no')).map((el) => el.textContent),
  )
  expect(numbers).toEqual(['1.', '2.', '3.'])

  session.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, minimal: true })
  await nextTick()
  const hidden = editor.view.dom.querySelector('.dl-scene-no') as HTMLElement | null
  expect(hidden?.hidden).toBe(true)

  session.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, numberingStyle: 'asian' })
  await nextTick()
  const asianNumbers = Array.from(editor.view.dom.querySelectorAll('.dl-scene-no')).map(
    (el) => el.textContent,
  )
  expect(asianNumbers).toEqual(['第1场', '第2场', '第3场'])

  expect(editor.getJSON()).toEqual(jsonBefore)
  editor.destroy()
})

it('shows the omitted text for an omitted scene', async () => {
  const session = createWorkspaceSession(seedFeatureFilm())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
  await nextTick()

  setSceneStatus(session, { sceneId: 'scene_002', status: 'omitted' })
  await nextTick()

  const numbers = Array.from(editor.view.dom.querySelectorAll('.dl-scene-no'))
  expect(numbers[1]?.textContent).toBe('OMITTED')
  editor.destroy()
})
```

Update the imports at the top of `editor.test.ts`:

```ts
import {
  DEFAULT_FORMAT_CONFIG,
  createWorkspaceSession,
  seedFeatureFilm,
  setSceneStatus,
} from '@dreamloom/screenplay-core'
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @dreamloom/screenplay-react test -- editor.test.ts`
Expected: FAIL — `.dl-scene-no` elements not found (no NodeView yet).

- [ ] **Step 3: Add the status attribute to the sceneHeading node**

In `packages/screenplay-react/src/extensions/screenplay-nodes.ts`, in `SceneHeading.addAttributes()`, add:

```ts
status: { default: 'draft', rendered: false },
```

and in its `parseHTML` getAttrs add `status: (el as HTMLElement).getAttribute('data-status')`, and in `renderHTML` add `'data-status': node.attrs.status ?? 'draft'`.

- [ ] **Step 4: Implement SceneHeadingNodeView**

In `packages/screenplay-react/src/extensions/screenplay-nodes.ts`, add the imports:

```ts
import type { Editor, NodeViewProps } from '@tiptap/core'
import type { Node } from '@tiptap/pm/model'
import type {
  IntExt,
  LocationId,
  SceneStatus,
  WorkspaceSession,
} from '@dreamloom/screenplay-core'
import { deriveSceneNumber } from '../editor/format.js'
import type { SceneRef } from '../editor/format.js'
```

Then add the class (append at the end of the file):

```ts
export class SceneHeadingNodeView {
  dom: HTMLDivElement
  contentDOM: HTMLSpanElement
  private numberSpan: HTMLSpanElement
  private readonly session: WorkspaceSession
  private readonly editor: Editor
  private readonly getPos: () => number
  private unsubscribe: (() => void) | null = null

  constructor(props: NodeViewProps, session: WorkspaceSession) {
    this.editor = props.editor
    this.getPos = props.getPos
    this.session = session
    this.dom = document.createElement('div')
    this.dom.className = 'dl-scene-heading'
    this.dom.setAttribute('data-block-type', 'scene-heading')
    this.numberSpan = document.createElement('span')
    this.numberSpan.className = 'dl-scene-no'
    this.numberSpan.contentEditable = 'false'
    this.contentDOM = document.createElement('span')
    this.contentDOM.className = 'dl-scene-heading-content'
    this.dom.append(this.numberSpan, this.contentDOM)
    this.unsubscribe = session.subscribe(() => this.render(this.node))
    this.render(props.node)
  }

  update(node: Node): boolean {
    this.render(node)
    return true
  }

  destroy(): void {
    this.unsubscribe?.()
  }

  private render(node: Node): void {
    const config = this.session.getFormatConfig()
    const hidden = config.minimal || !config.showSceneNumbers
    this.numberSpan.hidden = hidden
    if (hidden) return
    const status = node.attrs.status as SceneStatus
    if (status === 'omitted') {
      this.numberSpan.textContent = config.omittedText
      return
    }
    const number = this.computeSceneNumber()
    this.numberSpan.textContent =
      number === null ? '' : config.numberingStyle === 'asian' ? `第${number}场` : `${number}.`
  }

  private computeSceneNumber(): number | null {
    const config = this.session.getFormatConfig()
    const pos = this.getPos()
    const refs: SceneRef[] = []
    let current: SceneRef | null = null
    this.editor.state.doc.descendants((node, nodePos) => {
      if (node.type.name === 'sceneHeading') {
        const ref: SceneRef = {
          intExt: node.attrs.intExt as IntExt,
          locationId: (node.attrs.locationId as LocationId | null) ?? null,
        }
        if (nodePos < pos) refs.push(ref)
        else if (nodePos === pos) current = ref
      }
      return true
    })
    if (!current) return null
    const previous = refs.length > 0 ? refs[refs.length - 1] : null
    return deriveSceneNumber(previous, current, refs.length, config)
  }
}
```

Then attach the NodeView to `SceneHeading`:

```ts
addNodeView() {
  return (props: NodeViewProps) => {
    const storage = this.editor.extensionStorage as Record<string, { session?: WorkspaceSession }>
    const session = storage.screenplaySessionBridge?.session
    if (!session) return null
    return new SceneHeadingNodeView(props, session)
  }
}
```

- [ ] **Step 5: Register the session bridge extension**

In `packages/screenplay-react/src/extensions/screenplay-commands.ts`, add:

```ts
export const SessionBridgeExtension = (session: WorkspaceSession) =>
  Extension.create({
    name: 'screenplaySessionBridge',
    addStorage() {
      return { session }
    },
  })
```

and include it in `createScreenplayExtensions`'s returned array (after `ScreenplayFormatExtension`).

- [ ] **Step 6: Add scene-number styles to styles.css**

In `packages/screenplay-react/src/styles.css`, replace the `.dl-format-hollywood [data-block-type='scene-heading']` rule's selector usage by adding (after the existing format rules):

```css
.dl-scene-heading {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
}

.dl-scene-heading .dl-scene-no {
  flex: none;
  min-width: 2.5rem;
  user-select: none;
}

.dl-scene-heading .dl-scene-heading-content {
  flex: 1;
  min-width: 0;
}

.dl-format-hollywood .dl-scene-heading[data-block-type='scene-heading'] {
  text-transform: uppercase;
}

.dl-format-asian .dl-scene-heading[data-block-type='scene-heading'] {
  font-weight: 600;
}
```

Note: the number span is code-written DOM, not CSS `content`.

- [ ] **Step 7: Run the editor tests**

Run: `pnpm --filter @dreamloom/screenplay-react test -- editor.test.ts`
Expected: PASS (including the two new NodeView tests).

- [ ] **Step 8: Run the full React suite and lint**

Run: `pnpm --filter @dreamloom/screenplay-react test && pnpm --filter @dreamloom/screenplay-react lint`
Expected: all tests pass; no TypeScript diagnostics.

- [ ] **Step 9: Commit**

```bash
git add packages/screenplay-react
git commit -m "feat: render scene numbers in the editor via NodeView"
```

### Task 5: Playground format-config panel, export preview, and E2E

**Files:**
- Modify: `packages/screenplay-react/playground/src/scenarios.tsx`
- Modify: `packages/screenplay-react/playground/src/playground.css`
- Create: `packages/screenplay-react/playground/e2e/format-rendering.spec.ts`

**Interfaces:**
- Consumes: `ScriptEditor`, `renderEpisodeText`, `useScriptFormatConfig` from `@dreamloom/screenplay-react`; `setSceneStatus`, `DEFAULT_FORMAT_CONFIG` from `@dreamloom/screenplay-core`.
- Produces: URL-addressable scenario `?scenario=feature-film` renders a format-config panel (7 controls) and an export preview (`<pre data-testid="export-preview">`); E2E assertions on `.dl-scene-no` and `projection-json`.

- [ ] **Step 1: Write the failing E2E test**

Create `packages/screenplay-react/playground/e2e/format-rendering.spec.ts`:

```ts
import { expect, test } from '@playwright/test'

test('renders scene numbers and keeps the semantic snapshot stable', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  await expect(page.locator('.dl-scene-no')).toHaveText(['1.', '2.', '3.'])
  const before = await page.getByTestId('projection-json').textContent()

  await page.getByLabel('极简呈现').check()
  await expect(page.locator('.dl-scene-no').first()).toBeHidden()
  expect(await page.getByTestId('projection-json').textContent()).toBe(before)

  await page.getByLabel('编号模式').selectOption('asian')
  await page.getByLabel('极简呈现').uncheck()
  await expect(page.locator('.dl-scene-no')).toHaveText(['第1场', '第2场', '第3场'])
})

test('shows OMITTED for an omitted scene and exports the formatted text', async ({ page }) => {
  await page.goto('/?scenario=feature-film')

  await page.getByRole('button', { name: '标记本场 OMITTED' }).click()
  await expect(page.locator('.dl-scene-no').nth(1)).toHaveText('OMITTED')

  await expect(page.getByTestId('export-preview')).toContainText('1. INT. location_001 - 夜')
})
```

- [ ] **Step 2: Run the E2E test to verify it fails**

Run the playground dev server (Playwright `webServer` handles this):
`pnpm exec playwright test packages/screenplay-react/playground/e2e/format-rendering.spec.ts`
Expected: FAIL — no `.dl-scene-no` elements; `极简呈现`/`编号模式` controls missing.

- [ ] **Step 3: Add the format-config panel to the feature-film scenario**

In `packages/screenplay-react/playground/src/scenarios.tsx`:

- Add imports:

```tsx
import { renderEpisodeText, useScriptFormatConfig } from '@dreamloom/screenplay-react'
import { DEFAULT_FORMAT_CONFIG, setSceneStatus } from '@dreamloom/screenplay-core'
import type { ScriptFormatConfig } from '@dreamloom/screenplay-core'
```

- Add a `FormatConfigPanel` component:

```tsx
function FormatConfigPanel({ session }: { session: WorkspaceSession }) {
  const config = useScriptFormatConfig(session)
  const set = (patch: Partial<ScriptFormatConfig>) =>
    session.setFormatConfig({ ...config, ...patch })
  const episode = session.exportSnapshot().episodes.episode_001

  return (
    <div className="format-config-panel">
      <h3>格式配置</h3>
      <label>
        <input type="checkbox" checked={config.showSceneNumbers} onChange={(e) => set({ showSceneNumbers: e.target.checked })} />
        显示场号
      </label>
      <label>
        <input type="checkbox" checked={config.skipIO} onChange={(e) => set({ skipIO: e.target.checked })} />
        跳过 I/O
      </label>
      <label>
        <input type="checkbox" checked={config.minimal} onChange={(e) => set({ minimal: e.target.checked })} />
        极简呈现
      </label>
      <label>
        编号模式
        <select value={config.numberingStyle} onChange={(e) => set({ numberingStyle: e.target.value as 'decimal' | 'asian' })}>
          <option value="decimal">decimal</option>
          <option value="asian">asian</option>
        </select>
      </label>
      <label>
        起始场号
        <input
          type="number"
          value={config.startSceneNumber}
          onChange={(e) => set({ startSceneNumber: Number(e.target.value) })}
        />
      </label>
      <label>
        场号位置
        <select value={config.sceneNumberPosition} onChange={(e) => set({ sceneNumberPosition: e.target.value as 'left' | 'right' })}>
          <option value="left">left</option>
          <option value="right">right</option>
        </select>
      </label>
      <label>
        OMITTED 文案
        <input value={config.omittedText} onChange={(e) => set({ omittedText: e.target.value })} />
      </label>
      <button type="button" onClick={() => setSceneStatus(session, { sceneId: 'scene_002', status: 'omitted' })}>
        标记本场 OMITTED
      </button>
      {episode && (
        <pre data-testid="export-preview">{renderEpisodeText(episode, 'hollywood', config)}</pre>
      )}
    </div>
  )
}
```

- In `FeatureFilmScenario`, render `<FormatConfigPanel session={session} />` next to the `ScriptEditor` (inside the existing grid, after `ScriptEditor`).

- [ ] **Step 4: Add panel styles to playground.css**

Append to `packages/screenplay-react/playground/src/playground.css`:

```css
.format-config-panel {
  border: 1px solid #ddd;
  border-radius: 6px;
  padding: 0.5rem 0.75rem;
  font-size: 0.8rem;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.format-config-panel pre {
  background: #f5f5f5;
  padding: 0.5rem;
  max-height: 16rem;
  overflow: auto;
  white-space: pre-wrap;
}
```

- [ ] **Step 5: Run the E2E tests**

Run: `pnpm exec playwright test packages/screenplay-react/playground/e2e`
Expected: all 6 tests pass (4 existing + 2 new).

- [ ] **Step 6: Run the complete verification suite**

Run: `pnpm lint && pnpm test && pnpm build && pnpm exec playwright test`
Expected: all typechecks, unit tests, builds and E2E tests pass.

- [ ] **Step 7: Commit**

```bash
git add packages/screenplay-react/playground
git commit -m "feat: add format rendering playground panel and E2E"
```

## Coverage review

| Design requirement | Implementing tasks |
| --- | --- |
| `ScriptFormatConfig` 7 options (场号/编号模式/起始号/跳过 I/O/左右/OMITTED/极简) | 1, 3, 4, 5 |
| Config persisted in settings, not in `episodes` snapshot | 1 |
| Scene numbers derived from structure, never stored | 3, 4 |
| Format/config changes never mutate semantic tree | 1, 4 (tests assert `getJSON()`/snapshot stable) |
| No CSS `content` inventing values | 4 (number written by code into `.dl-scene-no`) |
| `sceneHeading` `status` attribute + `setSceneStatus` + OMITTED | 2, 4, 5 |
| Editor NodeView + outline + export share numbering | 3, 4 |
| Playground panel + E2E | 5 |
