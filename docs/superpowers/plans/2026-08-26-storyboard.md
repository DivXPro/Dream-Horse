# Storyboard 分镜板 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an editable storyboard view to the writing area: scenes laid out vertically, each scene's shots in a horizontal row, with shot create/edit/delete/reorder and local image upload — all shot metadata synced through the existing Workspace CRDT.

**Architecture:** Shot metadata lives in the Loro `WorkspaceSession` document (a flat `shots` map keyed by `ShotId`, filtered by `sceneId`), never a server table. The storyboard renders as a sub-view of `ScriptView` (the 分镜 sub-nav entry). Images go through the existing `AssetStore` upload flow with a new `storyboard_shot` asset type.

**Tech Stack:** React 19, Base UI components, Tailwind 4, Loro CRDT (`loro-crdt`), Zod, Vitest, Fastify (server asset route).

**Spec:** `docs/superpowers/specs/2026-08-26-storyboard-design.md` — read it first; it carries the data-model, layout, interaction and numbering decisions this plan argues from.

## Global Constraints

- Shot metadata lives in the Loro document via `session.transaction()`; views re-render through the existing `session.subscribe` version-counter pattern (mirror `useScriptProjection`).
- Shot `number` is **not** persisted — it is derived at render time as `sceneOrder+1` / `shotOrder+1` (`01-01`, zero-padded).
- MVP scope: no drag-reorder (use ←/→ buttons), no cross-scene moves, one board view only, AI generation is a disabled placeholder button.
- Image asset type string is exactly `'storyboard_shot'`.
- The asset type union must be widened in **three** places that must agree: `AssetStore.upload` signature (`packages/script-core/src/storage/http-entity-store.ts`), server `ASSET_TYPES` (`apps/server/src/routes/assets.ts`), and its 400 error message.
- All UI copy is Chinese, matching existing views (新增镜头 / 删除 / 保存 / 暂无镜头，点击新增).
- Tests: script-core tests run under `vitest run --root ../.. --project script-core`; web tests under `pnpm --filter @dreamloom/web test`; server tests live in `apps/server/test/`.

---

### Task 1: Shot schema + WorkspaceSnapshot extension

**Files:**
- Modify: `packages/script-core/src/schema.ts` (add `ShotId`, `ShotSchema`, extend `WorkspaceSnapshotSchema`)
- Test: `packages/script-core/test/schema.test.ts`

**Interfaces:**
- Consumes: existing branding pattern (`Brand<'...'>`, `createId`), zod.
- Produces: `ShotId`, `Shot` types, `ShotSchema`, `ShotIdSchema`; `WorkspaceSnapshot` now has optional `shots: Record<ShotId, Shot>`.

- [ ] **Step 1: Write the failing test**

Append to `packages/script-core/test/schema.test.ts`:

```ts
import { ShotSchema, WorkspaceSnapshotSchema } from '../src/index.js'
import { seedFeatureFilm } from '../src/index.js'

describe('shot schema', () => {
  it('parses a full shot and a minimal shot', () => {
    const full = ShotSchema.parse({
      id: 'shot_000000000001',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 0,
      framing: '中近景 (MCU)',
      angle: '平视',
      movement: '固定',
      lens: '50mm',
      durationMs: 4000,
      description: '50mm 固定中近景。',
      assetId: 'asset_x',
      createdAt: 0,
    })
    expect(full.framing).toBe('中近景 (MCU)')
    const minimal = ShotSchema.parse({
      id: 'shot_000000000002',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 1,
      description: '',
      createdAt: 0,
    })
    expect(minimal.assetId).toBeUndefined()
  })

  it('workspace snapshot parses with and without shots (backward compat)', () => {
    const bare = WorkspaceSnapshotSchema.parse(seedFeatureFilm())
    expect(bare.shots).toBeUndefined()
    const withShots = WorkspaceSnapshotSchema.parse({
      ...seedFeatureFilm(),
      shots: {
        shot_1: {
          id: 'shot_1',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          order: 0,
          description: '',
          createdAt: 0,
        },
      },
    })
    expect(Object.keys(withShots.shots ?? {})).toEqual(['shot_1'])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/script-core test -- schema`
Expected: FAIL — `ShotSchema` is not exported.

- [ ] **Step 3: Implement Shot schema**

In `packages/script-core/src/schema.ts`, after `PropIdSchema` (line ~29) add the brand + schema; after `Prop` (line ~302) add the Shot schema; extend `WorkspaceSnapshotSchema`:

```ts
// near the other branded ids (after PropId)
export type ShotId = Brand<'ShotId'>
export const ShotIdSchema: z.ZodType<ShotId> = z.string()
```

```ts
// after PropSchema
/**
 * A storyboard shot. Metadata lives inside the workspace CRDT (see
 * WorkspaceSnapshot.shots); `number` is derived from scene/shot order at
 * render time and intentionally not stored. Optional camera fields stay
 * strings — they are presentation labels, not an enum, so writers can type
 * free-form values later without a migration.
 */
export const ShotSchema = z.object({
  id: ShotIdSchema,
  episodeId: EpisodeIdSchema,
  sceneId: SceneIdSchema,
  /** Display order within the scene. */
  order: z.number().int().min(0),
  framing: z.string().optional(),
  angle: z.string().optional(),
  movement: z.string().optional(),
  lens: z.string().optional(),
  durationMs: z.number().optional(),
  description: z.string(),
  assetId: z.string().optional(),
  createdAt: z.number(),
})
export type Shot = z.infer<typeof ShotSchema>
```

```ts
// extend the workspace snapshot (line ~326)
export const WorkspaceSnapshotSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  episodes: z.record(EpisodeIdSchema, EpisodeSnapshotSchema),
  shots: z.record(ShotIdSchema, ShotSchema).optional(),
})
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/script-core test -- schema`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/script-core/src/schema.ts packages/script-core/test/schema.test.ts
git commit -m "feat: Shot schema + WorkspaceSnapshot.shots (backward compatible)"
```

---

### Task 2: WorkspaceSession shot CRUD

**Files:**
- Modify: `packages/script-core/src/workspace.ts` (seed/export shots; shot CRUD methods)
- Test: `packages/script-core/test/shots.test.ts`

**Interfaces:**
- Consumes: `Shot`/`ShotId` from Task 1; existing `transaction()`, `ensureMergeableMap`, `exportSnapshot`, `seed`.
- Produces: session methods `getShotsByScene(sceneId): Shot[]`, `getShot(shotId): Shot | undefined`, `upsertShot(shot: Shot): void`, `deleteShot(shotId): void`, `moveShot(shotId, direction: 'up'|'down'): void`. All writes go through `transaction()`.

- [ ] **Step 1: Write the failing test**

Create `packages/script-core/test/shots.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import {
  createId,
  createWorkspaceSession,
  exportWorkspaceSnapshot,
  seedFeatureFilm,
} from '../src/index.js'
import type { Shot, ShotId } from '../src/index.js'

const makeShot = (over: Partial<Shot> & Pick<Shot, 'id' | 'sceneId' | 'order'>): Shot => ({
  episodeId: 'episode_001',
  description: '',
  createdAt: 0,
  ...over,
})

describe('workspace shots', () => {
  it('round-trips shots through the snapshot', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_a', sceneId: 'scene_001', order: 0, description: '开场' }))
    session.upsertShot(makeShot({ id: 'shot_b', sceneId: 'scene_001', order: 1 }))

    const snapshot = exportWorkspaceSnapshot(session)
    expect(Object.keys(snapshot.shots ?? {}).sort()).toEqual(['shot_a', 'shot_b'])

    // Re-seed from the exported snapshot: shots survive.
    const reloaded = createWorkspaceSession(snapshot)
    expect(reloaded.getShot('shot_a' as ShotId)?.description).toBe('开场')
  })

  it('getShotsByScene returns only that scene, sorted by order', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_1', sceneId: 'scene_001', order: 1 }))
    session.upsertShot(makeShot({ id: 'shot_2', sceneId: 'scene_001', order: 0 }))
    session.upsertShot(makeShot({ id: 'shot_3', sceneId: 'scene_002', order: 0 }))
    const shots = session.getShotsByScene('scene_001')
    expect(shots.map((s) => s.id)).toEqual(['shot_2', 'shot_1'])
  })

  it('deleteShot removes it', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_a', sceneId: 'scene_001', order: 0 }))
    session.deleteShot('shot_a' as ShotId)
    expect(session.getShot('shot_a' as ShotId)).toBeUndefined()
  })

  it('moveShot swaps order with the neighbor in the same scene', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_a', sceneId: 'scene_001', order: 0 }))
    session.upsertShot(makeShot({ id: 'shot_b', sceneId: 'scene_001', order: 1 }))
    session.upsertShot(makeShot({ id: 'shot_c', sceneId: 'scene_001', order: 2 }))

    session.moveShot('shot_b' as ShotId, 'up')
    expect(session.getShotsByScene('scene_001').map((s) => s.id)).toEqual([
      'shot_b',
      'shot_a',
      'shot_c',
    ])

    session.moveShot('shot_b' as ShotId, 'down')
    expect(session.getShotsByScene('scene_001').map((s) => s.id)).toEqual([
      'shot_a',
      'shot_b',
      'shot_c',
    ])
  })

  it('moveShot is a no-op at the boundaries and never crosses scenes', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot({ id: 'shot_a', sceneId: 'scene_001', order: 0 }))
    session.upsertShot(makeShot({ id: 'shot_x', sceneId: 'scene_002', order: 0 }))
    session.moveShot('shot_a' as ShotId, 'up')
    expect(session.getShotsByScene('scene_001').map((s) => s.id)).toEqual(['shot_a'])
    expect(session.getShot('shot_x' as ShotId)?.order).toBe(0)
  })

  it('a shot id is created via createId for new shots', () => {
    expect(createId('shot')).toMatch(/^shot_[a-z0-9]{12}$/)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/script-core test -- shots`
Expected: FAIL — `upsertShot`/`getShotsByScene`/`moveShot`/`getShot`/`deleteShot` don't exist.

- [ ] **Step 3: Implement shot CRUD on WorkspaceSession**

In `packages/script-core/src/workspace.ts`:

1. Add to the type imports at top (with `Shot`, `ShotId`):

```ts
import type {
  // ... existing imports
  Shot,
  ShotId,
} from './schema.js'
```

2. Add a shots-map accessor helper near `getScriptMap`:

```ts
/** The shared cross-peer map of all shots, keyed by ShotId. */
function getShotsMap(doc: LoroDoc): LoroMap {
  return doc.getMap(WORKSPACE_KEY).ensureMergeableMap('shots')
}
```

3. Add the public methods inside the `WorkspaceSession` class (after `getScene`, ~line 290):

```ts
  // ── storyboard shots ───────────────────────────────────────────────────

  getShot(shotId: ShotId): Shot | undefined {
    const raw = getShotsMap(this.doc).get(shotId) as Shot | undefined
    return raw ? { ...raw } : undefined
  }

  /** Shots of one scene, sorted by `order`. */
  getShotsByScene(sceneId: SceneId): Shot[] {
    const json = getShotsMap(this.doc).toJSON() as Record<string, Shot>
    return Object.values(json)
      .filter((shot) => shot.sceneId === sceneId)
      .map((shot) => ({ ...shot }))
      .sort((a, b) => a.order - b.order)
  }

  upsertShot(shot: Shot): void {
    this.transaction(() => {
      getShotsMap(this.doc).set(shot.id, { ...shot })
    }, 'upsertShot')
  }

  deleteShot(shotId: ShotId): void {
    this.transaction(() => {
      getShotsMap(this.doc).delete(shotId)
    }, 'deleteShot')
  }

  /**
   * Swap a shot's order with its neighbor within the same scene. A no-op at
   * the boundaries; never crosses scenes.
   */
  moveShot(shotId: ShotId, direction: 'up' | 'down'): void {
    const shot = this.getShot(shotId)
    if (!shot) return
    const siblings = this.getShotsByScene(shot.sceneId)
    const index = siblings.findIndex((item) => item.id === shotId)
    const targetIndex = direction === 'up' ? index - 1 : index + 1
    if (index === -1 || targetIndex < 0 || targetIndex >= siblings.length) return
    const neighbor = siblings[targetIndex]!
    this.transaction(() => {
      const map = getShotsMap(this.doc)
      map.set(shot.id, { ...shot, order: neighbor.order })
      map.set(neighbor.id, { ...neighbor, order: shot.order })
    }, 'moveShot')
  }
```

4. Seed shots: in `private seed()` (after the episodes loop, before `this.doc.commit`), add:

```ts
    if (snapshot.shots) {
      const shots = workspace.ensureMergeableMap('shots')
      for (const [shotId, shot] of Object.entries(snapshot.shots)) {
        shots.set(shotId, { ...shot })
      }
    }
```

5. Export shots: in `exportSnapshot()`, build the record and include it. Replace the final `return` (~line 231):

```ts
    const shotsRaw = this.doc.getMap(WORKSPACE_KEY).get('shots') as LoroMap | undefined
    const shotsRecord = shotsRaw
      ? (shotsRaw.toJSON() as Record<string, Shot>)
      : undefined

    return {
      workspaceId: workspaceId as WorkspaceId,
      episodes: episodesRecord,
      ...(shotsRecord && Object.keys(shotsRecord).length > 0 ? { shots: shotsRecord } : {}),
    }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/script-core test -- shots`
Expected: PASS

- [ ] **Step 5: Run the full script-core suite to catch regressions**

Run: `pnpm --filter @dreamloom/script-core test`
Expected: PASS (all files)

- [ ] **Step 6: Commit**

```bash
git add packages/script-core/src/workspace.ts packages/script-core/test/shots.test.ts
git commit -m "feat: WorkspaceSession shot CRUD (get/upsert/delete/move) + snapshot round-trip"
```

---

### Task 3: Widen asset type union to include `storyboard_shot`

**Files:**
- Modify: `packages/script-core/src/storage/http-entity-store.ts:10`
- Modify: `apps/server/src/routes/assets.ts:9,32`
- Test: `apps/server/test/asset-routes.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `AssetStore.upload(file, type)` accepts `'storyboard_shot'`; server accepts the same and returns 200.

- [ ] **Step 1: Write the failing test**

Append to `apps/server/test/asset-routes.test.ts`:

```ts
test('POST accepts storyboard_shot type', async () => {
  const res = await upload('w1', 'storyboard_shot')
  expect(res.statusCode).toBe(200)
  const { assetId } = res.json()
  expect(typeof assetId).toBe('string')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/server test -- asset-routes`
Expected: FAIL — 400 INVALID_TYPE for `storyboard_shot`.

- [ ] **Step 3: Implement the widening**

In `packages/script-core/src/storage/http-entity-store.ts:10`:

```ts
  upload(
    file: Blob,
    type: 'character_avatar' | 'location_image' | 'storyboard_shot',
  ): Promise<{ assetId: string }>
```

In `apps/server/src/routes/assets.ts`:

```ts
const ASSET_TYPES = ['character_avatar', 'location_image', 'storyboard_shot'] as const
```

and update the 400 message (line 32):

```ts
      return badRequest(reply, 'INVALID_TYPE', 'type must be character_avatar, location_image or storyboard_shot')
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dreamloom/server test -- asset-routes`
Expected: PASS
Run: `pnpm --filter @dreamloom/script-core lint`
Expected: PASS (type union change compiles)

- [ ] **Step 5: Commit**

```bash
git add packages/script-core/src/storage/http-entity-store.ts apps/server/src/routes/assets.ts apps/server/test/asset-routes.test.ts
git commit -m "feat: accept storyboard_shot asset type on upload"
```

---

### Task 4: ShotCard component

**Files:**
- Create: `apps/web/src/components/ShotCard.tsx`
- Test: `apps/web/test/shot-card.test.tsx`

**Interfaces:**
- Consumes: `Shot` (Task 1); `assetStore.url(assetId)` for the image; `Badge`, `Button` UI.
- Produces: `<ShotCard shot onEdit onDelete onMoveLeft onMoveRight disableMoveLeft disableMoveRight />` — presentational, no store access.

- [ ] **Step 1: Write the failing test**

Create `apps/web/test/shot-card.test.tsx`:

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ShotCard } from '../src/components/ShotCard.js'
import type { Shot } from '@dreamloom/script-core'

const shot: Shot = {
  id: 'shot_1',
  episodeId: 'episode_001',
  sceneId: 'scene_001',
  order: 0,
  framing: '中近景 (MCU)',
  angle: '平视',
  movement: '固定',
  lens: '50mm',
  description: '50mm 固定中近景。',
  createdAt: 0,
}

test('renders number, tags, description and placeholder without image', () => {
  render(
    <ShotCard
      shot={shot}
      number="01-01"
      imageUrl={null}
      onEdit={() => {}}
      onDelete={() => {}}
      onMoveLeft={() => {}}
      onMoveRight={() => {}}
    />,
  )
  expect(screen.getByText('SHOT 01-01')).toBeInTheDocument()
  expect(screen.getByText('中近景 (MCU)')).toBeInTheDocument()
  expect(screen.getByText('平视')).toBeInTheDocument()
  expect(screen.getByText('固定')).toBeInTheDocument()
  expect(screen.getByText('50mm')).toBeInTheDocument()
  expect(screen.getByText('50mm 固定中近景。')).toBeInTheDocument()
  expect(screen.getByText('尚无分镜图')).toBeInTheDocument()
})

test('renders the image when imageUrl is given', () => {
  render(
    <ShotCard
      shot={{ ...shot, assetId: 'asset_1' }}
      number="01-01"
      imageUrl="/api/assets/asset_1"
      onEdit={() => {}}
      onDelete={() => {}}
      onMoveLeft={() => {}}
      onMoveRight={() => {}}
    />,
  )
  const img = screen.getByRole('img', { name: 'SHOT 01-01' })
  expect(img).toHaveAttribute('src', '/api/assets/asset_1')
})

test('fires edit/delete/move callbacks and respects move-disabled', () => {
  const onEdit = vi.fn()
  const onDelete = vi.fn()
  const onMoveLeft = vi.fn()
  const onMoveRight = vi.fn()
  render(
    <ShotCard
      shot={shot}
      number="01-01"
      imageUrl={null}
      onEdit={onEdit}
      onDelete={onDelete}
      onMoveLeft={onMoveLeft}
      onMoveRight={onMoveRight}
      disableMoveLeft
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '编辑镜头' }))
  expect(onEdit).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '删除镜头' }))
  expect(onDelete).toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '左移镜头' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '右移镜头' }))
  expect(onMoveRight).toHaveBeenCalled()
  expect(onMoveLeft).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/web test -- shot-card`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement ShotCard**

Create `apps/web/src/components/ShotCard.tsx`:

```tsx
import type { Shot } from '@dreamloom/script-core'
import { ChevronLeft, ChevronRight, ImageOff, Pencil, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

export type ShotCardProps = {
  shot: Shot
  /** Derived display number, e.g. "01-01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  onEdit(): void
  onDelete(): void
  onMoveLeft(): void
  onMoveRight(): void
  disableMoveLeft?: boolean
  disableMoveRight?: boolean
}

/**
 * A single storyboard shot. Presentational: the parent resolves the image url
 * and wires the callbacks; the card never touches the stores. Camera tags are
 * only rendered when present, so a bare shot shows just number + description.
 */
export function ShotCard({
  shot,
  number,
  imageUrl,
  onEdit,
  onDelete,
  onMoveLeft,
  onMoveRight,
  disableMoveLeft = false,
  disableMoveRight = false,
}: ShotCardProps) {
  const label = `SHOT ${number}`
  const tags = [shot.framing, shot.angle, shot.movement, shot.lens].filter(
    (value): value is string => typeof value === 'string' && value !== '',
  )
  return (
    <div
      data-testid={`shot-card-${shot.id}`}
      className="flex w-64 shrink-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
    >
      {/* image area */}
      <div className="flex h-36 items-center justify-center bg-muted">
        {imageUrl ? (
          <img src={imageUrl} alt={label} className="h-full w-full object-cover" />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
            <ImageOff className="size-5" />
            尚无分镜图
          </span>
        )}
      </div>

      <div className="flex flex-col gap-2 p-3">
        <span className="text-xs font-semibold tracking-wide text-muted-foreground">{label}</span>
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {tags.map((tag) => (
              <Badge key={tag} variant="secondary">
                {tag}
              </Badge>
            ))}
          </div>
        )}
        {shot.description !== '' && (
          <p className="line-clamp-3 text-sm text-foreground">{shot.description}</p>
        )}
        <div className="mt-1 flex items-center gap-1">
          <Button variant="ghost" size="icon-xs" aria-label="左移镜头" disabled={disableMoveLeft} onClick={onMoveLeft}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="右移镜头" disabled={disableMoveRight} onClick={onMoveRight}>
            <ChevronRight />
          </Button>
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="icon-xs" aria-label="编辑镜头" onClick={onEdit}>
              <Pencil />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="删除镜头" onClick={onDelete}>
              <Trash2 />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/web test -- shot-card`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/ShotCard.tsx apps/web/test/shot-card.test.tsx
git commit -m "feat: ShotCard presentational component"
```

---

### Task 5: ShotEditDrawer component

**Files:**
- Create: `apps/web/src/components/ShotEditDrawer.tsx`
- Test: `apps/web/test/shot-edit-drawer.test.tsx`

**Interfaces:**
- Consumes: `Shot`, `ShotId` (Task 1); `useAppRuntime()` for `assetStore`; Sheet/Input/Textarea/Button/AlertDialog UI. Mirrors `EntityEditDrawer` patterns (local form state, save-on-click, conditional `disablePointerDismissal={confirmOpen}`).
- Produces: `<ShotEditDrawer open shot? isNew defaultSceneId onOpenChange onSave(shot) onDelete(shotId) />`.

- [ ] **Step 1: Write the failing test**

Create `apps/web/test/shot-edit-drawer.test.tsx`:

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { ShotEditDrawer } from '../src/components/ShotEditDrawer.js'
import { renderWithRuntime } from './helpers.js'
import type { Shot } from '@dreamloom/script-core'

const existing: Shot = {
  id: 'shot_1',
  episodeId: 'episode_001',
  sceneId: 'scene_001',
  order: 0,
  framing: '中近景 (MCU)',
  description: '旧描述',
  createdAt: 0,
}

test('new shot: fills fields, uploads image, saves via onSave', async () => {
  const onSave = vi.fn()
  const { runtime } = renderWithRuntime(
    <ShotEditDrawer
      open
      isNew
      defaultSceneId="scene_001"
      defaultEpisodeId="episode_001"
      defaultOrder={2}
      onOpenChange={() => {}}
      onSave={onSave}
      onDelete={() => {}}
    />,
  )
  fireEvent.change(screen.getByLabelText('景别'), { target: { value: '特写 (CU)' } })
  fireEvent.change(screen.getByLabelText('镜头描述'), { target: { value: '推近主角。' } })

  const file = new File(['png'], 'shot.png', { type: 'image/png' })
  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  fireEvent.change(screen.getByTestId('shot-image-input'), { target: { files: [file] } })
  await waitFor(() => expect(uploadSpy).toHaveBeenCalledWith(file, 'storyboard_shot'))

  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(onSave).toHaveBeenCalled()
  const saved = onSave.mock.calls[0]![0] as Shot
  expect(saved.sceneId).toBe('scene_001')
  expect(saved.order).toBe(2)
  expect(saved.framing).toBe('特写 (CU)')
  expect(saved.description).toBe('推近主角。')
  expect(saved.assetId).toBe('asset_test')
})

test('edit shot: preloads values and saves updates', () => {
  const onSave = vi.fn()
  renderWithRuntime(
    <ShotEditDrawer
      open
      shot={existing}
      onOpenChange={() => {}}
      onSave={onSave}
      onDelete={() => {}}
    />,
  )
  expect(screen.getByLabelText('景别')).toHaveValue('中近景 (MCU)')
  expect(screen.getByLabelText('镜头描述')).toHaveValue('旧描述')
  fireEvent.change(screen.getByLabelText('镜头描述'), { target: { value: '新描述' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  const saved = onSave.mock.calls[0]![0] as Shot
  expect(saved.id).toBe('shot_1')
  expect(saved.description).toBe('新描述')
})

test('delete asks for confirmation then calls onDelete', async () => {
  const onDelete = vi.fn()
  renderWithRuntime(
    <ShotEditDrawer open shot={existing} onOpenChange={() => {}} onSave={() => {}} onDelete={onDelete} />,
  )
  fireEvent.click(screen.getByRole('button', { name: '删除' }))
  expect(await screen.findByText('确定删除该镜头吗？此操作不可撤销。')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
  expect(onDelete).toHaveBeenCalledWith('shot_1')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/web test -- shot-edit-drawer`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement ShotEditDrawer**

Create `apps/web/src/components/ShotEditDrawer.tsx`:

```tsx
import { useEffect, useRef, useState } from 'react'
import { createId } from '@dreamloom/script-core'
import type { EpisodeId, SceneId, Shot, ShotId } from '@dreamloom/script-core'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { useAppRuntime } from '../runtime.js'

export type ShotEditDrawerProps = {
  open: boolean
  onOpenChange(open: boolean): void
  /** Existing shot to edit. Mutually exclusive with isNew. */
  shot?: Shot
  /** New-shot mode: the shot is not persisted until 保存. */
  isNew?: boolean
  defaultSceneId?: SceneId
  defaultEpisodeId?: EpisodeId
  defaultOrder?: number
  onSave(shot: Shot): void
  onDelete(shotId: ShotId): void
}

/**
 * Shot create/edit drawer. Local form state committed by a single onSave on
 * 保存 (mirrors EntityEditDrawer). Image upload goes straight through
 * assetStore and only stores the returned assetId; the AI 生成 button is a
 * disabled placeholder for the future generation task system.
 */
export function ShotEditDrawer({
  open,
  onOpenChange,
  shot,
  isNew = false,
  defaultSceneId,
  defaultEpisodeId,
  defaultOrder = 0,
  onSave,
  onDelete,
}: ShotEditDrawerProps) {
  const { assetStore } = useAppRuntime()
  const newIdRef = useRef((shot?.id ?? createId('shot')) as ShotId)

  const [framing, setFraming] = useState('')
  const [angle, setAngle] = useState('')
  const [movement, setMovement] = useState('')
  const [lens, setLens] = useState('')
  const [description, setDescription] = useState('')
  const [assetId, setAssetId] = useState<string | undefined>(undefined)
  const [confirmOpen, setConfirmOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    setConfirmOpen(false)
    setFraming(shot?.framing ?? '')
    setAngle(shot?.angle ?? '')
    setMovement(shot?.movement ?? '')
    setLens(shot?.lens ?? '')
    setDescription(shot?.description ?? '')
    setAssetId(shot?.assetId)
  }, [open, shot])

  const uploadImage = async (file: File) => {
    const { assetId: uploaded } = await assetStore.upload(file, 'storyboard_shot')
    setAssetId(uploaded)
  }

  const save = () => {
    const next: Shot = {
      id: shot?.id ?? newIdRef.current,
      episodeId: shot?.episodeId ?? (defaultEpisodeId as EpisodeId),
      sceneId: shot?.sceneId ?? (defaultSceneId as SceneId),
      order: shot?.order ?? defaultOrder,
      description,
      createdAt: shot?.createdAt ?? Date.now(),
    }
    if (framing.trim() !== '') next.framing = framing.trim()
    if (angle.trim() !== '') next.angle = angle.trim()
    if (movement.trim() !== '') next.movement = movement.trim()
    if (lens.trim() !== '') next.lens = lens.trim()
    if (assetId !== undefined) next.assetId = assetId
    onSave(next)
    onOpenChange(false)
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange} disablePointerDismissal={confirmOpen}>
        <SheetContent className="overflow-y-auto sm:max-w-lg" data-testid="shot-edit-drawer">
          <SheetHeader>
            <SheetTitle>{isNew ? '新建镜头' : '编辑镜头'}</SheetTitle>
            <SheetDescription>填写镜头参数与描述，可上传参考图</SheetDescription>
          </SheetHeader>

          <div className="flex flex-col gap-5 px-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">分镜图</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex h-40 items-center justify-center rounded-lg bg-muted">
                  {assetId ? (
                    <img
                      src={assetStore.url(assetId)}
                      alt="分镜图"
                      className="h-full w-full rounded-lg object-cover"
                    />
                  ) : (
                    <span className="text-xs text-muted-foreground">尚无分镜图</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    data-testid="shot-image-input"
                    type="file"
                    accept="image/*"
                    className="text-sm"
                    aria-label="上传图片"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      if (file) void uploadImage(file)
                    }}
                  />
                  <Button variant="outline" size="xs" disabled title="AI 生成即将上线">
                    生成
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm">镜头参数</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="flex gap-3">
                  <div className="flex flex-1 flex-col gap-1.5">
                    <label htmlFor="shot-framing-input" className="text-sm font-medium">景别</label>
                    <Input id="shot-framing-input" value={framing} onChange={(e) => setFraming(e.target.value)} placeholder="如 中近景 (MCU)" />
                  </div>
                  <div className="flex flex-1 flex-col gap-1.5">
                    <label htmlFor="shot-angle-input" className="text-sm font-medium">机位</label>
                    <Input id="shot-angle-input" value={angle} onChange={(e) => setAngle(e.target.value)} placeholder="如 平视" />
                  </div>
                </div>
                <div className="flex gap-3">
                  <div className="flex flex-1 flex-col gap-1.5">
                    <label htmlFor="shot-movement-input" className="text-sm font-medium">运动</label>
                    <Input id="shot-movement-input" value={movement} onChange={(e) => setMovement(e.target.value)} placeholder="如 固定" />
                  </div>
                  <div className="flex flex-1 flex-col gap-1.5">
                    <label htmlFor="shot-lens-input" className="text-sm font-medium">焦距</label>
                    <Input id="shot-lens-input" value={lens} onChange={(e) => setLens(e.target.value)} placeholder="如 50mm" />
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="shot-description-input" className="text-sm font-medium">镜头描述</label>
                  <Textarea id="shot-description-input" value={description} onChange={(e) => setDescription(e.target.value)} />
                </div>
              </CardContent>
            </Card>
          </div>

          <SheetFooter className="sticky bottom-0 z-10 flex-row justify-between border-t bg-popover">
            {!isNew && (
              <Button variant="destructive" onClick={() => setConfirmOpen(true)}>
                删除
              </Button>
            )}
            <Button className="ml-auto" onClick={save}>保存</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除镜头</AlertDialogTitle>
            <AlertDialogDescription>确定删除该镜头吗？此操作不可撤销。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmOpen(false)}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (shot) onDelete(shot.id)
                setConfirmOpen(false)
                onOpenChange(false)
              }}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/web test -- shot-edit-drawer`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/ShotEditDrawer.tsx apps/web/test/shot-edit-drawer.test.tsx
git commit -m "feat: ShotEditDrawer with image upload and AI placeholder"
```

---

### Task 6: StoryboardView (vertical scenes / horizontal shots)

**Files:**
- Create: `apps/web/src/views/StoryboardView.tsx`
- Test: `apps/web/test/storyboard-view.test.tsx`

**Interfaces:**
- Consumes: `useAppRuntime()` (`session`, `assetStore`); session shot API (Task 2); `useScriptProjection`-style version counter; `ShotCard` (Task 4); `ShotEditDrawer` (Task 5); `EpisodeId` prop from ScriptView.
- Produces: `<StoryboardView episodeId={EpisodeId} />` rendered by ScriptView's 分镜 sub-nav.

- [ ] **Step 1: Write the failing test**

Create `apps/web/test/storyboard-view.test.tsx`:

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { act } from '@testing-library/react'
import { createId } from '@dreamloom/script-core'
import type { Shot } from '@dreamloom/script-core'
import { StoryboardView } from '../src/views/StoryboardView.js'
import { renderWithRuntime } from './helpers.js'

const seedShot = (runtime: ReturnType<typeof import('./helpers.js').createTestRuntime>, over: Partial<Shot> & Pick<Shot, 'sceneId' | 'order'>) => {
  const shot: Shot = {
    id: createId('shot'),
    episodeId: 'episode_001',
    description: '',
    createdAt: 0,
    ...over,
  } as Shot
  act(() => runtime.session.upsertShot(shot))
  return shot
}

test('renders scenes vertically with their shots horizontally, derived numbers', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  const a = seedShot(runtime, { sceneId: 'scene_001', order: 0, description: '开场' })
  const b = seedShot(runtime, { sceneId: 'scene_001', order: 1 })
  seedShot(runtime, { sceneId: 'scene_002', order: 0 })

  // 3 scenes from the feature-film fixture, each a vertical strip.
  expect(await screen.findByTestId('scene-strip-scene_001')).toBeInTheDocument()
  expect(screen.getByTestId('scene-strip-scene_002')).toBeInTheDocument()
  expect(screen.getByTestId('scene-strip-scene_003')).toBeInTheDocument()

  // Scene 001's two shots are numbered 01-01 / 01-02; scene 002's is 02-01.
  const strip1 = screen.getByTestId('scene-strip-scene_001')
  expect(within(strip1).getByText('SHOT 01-01')).toBeInTheDocument()
  expect(within(strip1).getByText('SHOT 01-02')).toBeInTheDocument()
  expect(within(screen.getByTestId('scene-strip-scene_002')).getByText('SHOT 02-01')).toBeInTheDocument()
  expect(within(strip1).getByText('开场')).toBeInTheDocument()

  // Scene 003 has no shots: empty hint.
  expect(within(screen.getByTestId('scene-strip-scene_003')).getByText('暂无镜头，点击新增')).toBeInTheDocument()
})

test('add shot opens the drawer for that scene and saves into the CRDT', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  const strip = await screen.findByTestId('scene-strip-scene_002')
  fireEvent.click(within(strip).getByRole('button', { name: '新增镜头' }))
  const drawer = await screen.findByTestId('shot-edit-drawer')
  fireEvent.change(within(drawer).getByLabelText('镜头描述'), { target: { value: '新镜头' } })
  fireEvent.click(within(drawer).getByRole('button', { name: '保存' }))

  await waitFor(() => {
    const shots = runtime.session.getShotsByScene('scene_002')
    expect(shots.some((s) => s.description === '新镜头')).toBe(true)
  })
})

test('move right reorders shots within the scene', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  const a = seedShot(runtime, { sceneId: 'scene_001', order: 0 })
  const b = seedShot(runtime, { sceneId: 'scene_001', order: 1 })
  const strip = await screen.findByTestId('scene-strip-scene_001')
  const cardA = within(strip).getByTestId(`shot-card-${a.id}`)
  fireEvent.click(within(cardA).getByRole('button', { name: '右移镜头' }))
  await waitFor(() => {
    expect(runtime.session.getShotsByScene('scene_001').map((s) => s.id)).toEqual([b.id, a.id])
  })
})

test('delete removes the shot after confirmation', async () => {
  const { runtime } = renderWithRuntime(<StoryboardView episodeId="episode_001" />)
  const a = seedShot(runtime, { sceneId: 'scene_001', order: 0 })
  const strip = await screen.findByTestId('scene-strip-scene_001')
  fireEvent.click(within(strip).getByRole('button', { name: '删除镜头' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  await waitFor(() => {
    expect(runtime.session.getShotsByScene('scene_001')).toHaveLength(0)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/web test -- storyboard-view`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement StoryboardView**

Create `apps/web/src/views/StoryboardView.tsx`:

```tsx
import { useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import type { EpisodeId, SceneId, Shot, ShotId } from '@dreamloom/script-core'
import { useScriptProjection } from '@dreamloom/script-react'
import { Button } from '@/components/ui/button'
import { useAppRuntime } from '../runtime.js'
import { ShotCard } from '../components/ShotCard.js'
import { ShotEditDrawer } from '../components/ShotEditDrawer.js'

/** Zero-padded derived shot number: sceneOrder+1 / shotOrder+1 ("01-01"). */
function shotNumber(sceneOrder: number, shotOrder: number): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(sceneOrder + 1)}-${pad(shotOrder + 1)}`
}

type DrawerState =
  | { kind: 'closed' }
  | { kind: 'new'; sceneId: SceneId; order: number }
  | { kind: 'edit'; shot: Shot }

/**
 * The storyboard sub-view: scenes laid out vertically, each scene's shots in a
 * horizontal scrollable row. Shot metadata is read straight from the session
 * CRDT and re-derived on every session change (same version-counter pattern as
 * the other views). Shot numbers are derived from scene/shot order, never
 * stored.
 */
export function StoryboardView({ episodeId }: { episodeId: EpisodeId }) {
  const { session, entityStore, assetStore } = useAppRuntime()
  const projection = useScriptProjection(session, entityStore, episodeId)

  // Re-derive shots whenever the session changes.
  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((v) => v + 1)), [session])

  const [drawer, setDrawer] = useState<DrawerState>({ kind: 'closed' })

  const scenesWithShots = useMemo(
    () =>
      projection.scenes.map((scene) => ({
        scene,
        shots: session.getShotsByScene(scene.sceneId),
      })),
    // version invalidates the CRDT-derived shot lists.
    [projection, session, version],
  )

  const closeDrawer = () => setDrawer({ kind: 'closed' })

  const handleSave = (shot: Shot) => session.upsertShot(shot)
  const handleDelete = (shotId: ShotId) => session.deleteShot(shotId)

  return (
    <div className="flex h-full flex-col" data-testid="storyboard-view">
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <div className="flex flex-col gap-6">
          {scenesWithShots.map(({ scene, shots }) => (
            <section key={scene.sceneId} data-testid={`scene-strip-${scene.sceneId}`}>
              <header className="mb-2 flex items-center gap-3">
                <span className="text-sm font-semibold">
                  {scene.order + 1}. {scene.headingText || '未命名场次'}
                </span>
                <span className="text-xs text-muted-foreground">{shots.length} 镜头</span>
                <Button
                  variant="outline"
                  size="xs"
                  className="ml-auto"
                  onClick={() =>
                    setDrawer({ kind: 'new', sceneId: scene.sceneId, order: shots.length })
                  }
                >
                  <Plus data-icon="inline-start" />
                  新增镜头
                </Button>
              </header>

              {shots.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                  暂无镜头，点击新增
                </p>
              ) : (
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {shots.map((shot, index) => (
                    <ShotCard
                      key={shot.id}
                      shot={shot}
                      number={shotNumber(scene.order, index)}
                      imageUrl={shot.assetId ? assetStore.url(shot.assetId) : null}
                      onEdit={() => setDrawer({ kind: 'edit', shot })}
                      onDelete={() => setDrawer({ kind: 'edit', shot })}
                      onMoveLeft={() => session.moveShot(shot.id, 'up')}
                      onMoveRight={() => session.moveShot(shot.id, 'down')}
                      disableMoveLeft={index === 0}
                      disableMoveRight={index === shots.length - 1}
                    />
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      </div>

      <ShotEditDrawer
        open={drawer.kind !== 'closed'}
        isNew={drawer.kind === 'new'}
        shot={drawer.kind === 'edit' ? drawer.shot : undefined}
        defaultSceneId={drawer.kind === 'new' ? drawer.sceneId : undefined}
        defaultEpisodeId={episodeId}
        defaultOrder={drawer.kind === 'new' ? drawer.order : 0}
        onOpenChange={(open) => {
          if (!open) closeDrawer()
        }}
        onSave={handleSave}
        onDelete={handleDelete}
      />
    </div>
  )
}
```

Note on the test for delete: the view wires both `onEdit` and `onDelete` to open the drawer in edit mode, and the actual deletion happens via the drawer's 删除 → 确认删除 flow (so there is exactly one delete path and one confirmation dialog). This is why the test clicks 删除镜头 (opens drawer) then 确认删除 inside it.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/web test -- storyboard-view`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/views/StoryboardView.tsx apps/web/test/storyboard-view.test.tsx
git commit -m "feat: StoryboardView — vertical scenes, horizontal shots, CRUD wired"
```

---

### Task 7: Wire 分镜 sub-nav into ScriptView

**Files:**
- Modify: `apps/web/src/views/ScriptView.tsx` (sub-nav → active tabs; render StoryboardView for 分镜)
- Test: `apps/web/test/script-view.test.tsx`

**Interfaces:**
- Consumes: `StoryboardView` (Task 6); existing `episodeId`.
- Produces: clicking 分镜 in the sub-nav swaps the editor pane for the storyboard; 剧本 returns.

- [ ] **Step 1: Write the failing test**

Replace the contents of `apps/web/test/script-view.test.tsx` with:

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { ScriptView } from '../src/views/ScriptView.js'
import { renderWithRuntime } from './helpers.js'

test('sub-nav switches between 剧本 editor and 分镜 storyboard', async () => {
  renderWithRuntime(<ScriptView />)
  // Default: script editor visible, storyboard not.
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()
  expect(screen.queryByTestId('storyboard-view')).not.toBeInTheDocument()

  // Switch to 分镜.
  fireEvent.click(screen.getByRole('button', { name: '分镜' }))
  expect(await screen.findByTestId('storyboard-view')).toBeInTheDocument()

  // Switch back to 剧本.
  fireEvent.click(screen.getByRole('button', { name: '剧本' }))
  expect(screen.queryByTestId('storyboard-view')).not.toBeInTheDocument()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/web test -- script-view`
Expected: FAIL — 分镜 button is `disabled` and `storyboard-view` never renders.

- [ ] **Step 3: Implement the sub-nav switch**

In `apps/web/src/views/ScriptView.tsx`:

1. Replace the static `SUB_NAV` (lines 16-21) and add a state. At the top of the component add:

```tsx
  const [subView, setSubView] = useState<'script' | 'storyboard'>('script')
```

2. Import the view:

```tsx
import { StoryboardView } from './StoryboardView.js'
```

3. Replace the `SUB_NAV` const with a config keyed by view:

```tsx
const SUB_NAV = [
  { key: 'script', label: '剧本' },
  { key: 'storyboard', label: '分镜' },
] as const
```

4. Replace the `<nav>` block (lines 101-122) with:

```tsx
        <nav className="flex flex-col gap-0.5 border-b border-border px-2 py-2">
          {SUB_NAV.map((item) =>
            subView === item.key ? (
              <span
                key={item.key}
                aria-current="page"
                className="rounded-md bg-accent px-2 py-1.5 text-sm font-medium text-accent-foreground"
              >
                {item.label}
              </span>
            ) : (
              <button
                key={item.key}
                type="button"
                onClick={() => setSubView(item.key)}
                className="rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {item.label}
              </button>
            ),
          )}
        </nav>
```

5. Replace the `<section>` editor block (lines 134-142) with a conditional:

```tsx
      <section className="min-w-0 flex-1 overflow-auto">
        {subView === 'script' ? (
          <div className="p-4">
            <ScriptEditor
              session={session}
              episodeId={episodeId}
              format={format}
              entityDictionary={entityStore}
              editorRef={editorRef}
            />
          </div>
        ) : (
          <StoryboardView episodeId={episodeId} />
        )}
      </section>
```

Note: the outline sidebar and info panel only make sense for the editor; when `subView === 'storyboard'` they still render (harmless) — the editor instance persists so switching back is instant. If the outline panel should hide for storyboard, that is a follow-up polish, not this task.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/web test -- script-view`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/views/ScriptView.tsx apps/web/test/script-view.test.tsx
git commit -m "feat: wire 分镜 sub-nav to StoryboardView"
```

---

### Task 8: Full verification + e2e sanity

**Files:**
- Modify: none (verification only) — but run the whole suite.

- [ ] **Step 1: Run all package tests**

Run: `pnpm test`
Expected: PASS across script-core, script-react, server, web.

- [ ] **Step 2: Type-check web and script-core**

Run: `pnpm --filter @dreamloom/web lint && pnpm --filter @dreamloom/script-core lint`
Expected: PASS (no TS errors).

- [ ] **Step 3: Manual smoke (dev server)**

Run: `pnpm --filter @dreamloom/web dev` (and the server), open the app, click 分镜, add a shot with an uploaded image, reorder it, delete it.
Expected: shot persists across reload (CRDT flush), image renders, layout is scenes-vertical / shots-horizontal.

- [ ] **Step 4: Commit any fixes found during verification**

```bash
git commit -am "chore: storyboard verification fixes" || true
```

---

## Self-Review Notes

- **Spec coverage:** data model (Task 1, 2), CRUD+sync (Task 2), image asset + AI placeholder (Task 3, 5), layout (Task 6), derived numbering (Task 6 helper + tests), interactions incl. reorder/delete (Tasks 4-6), sub-nav routing (Task 7), testing (each task + Task 8). The spec's "canvas/镜头表" second view is explicitly out of MVP (Global Constraints).
- **Type consistency:** `getShotsByScene`, `upsertShot`, `deleteShot`, `moveShot`, `getShot` signatures match between Task 2 (producer) and Tasks 5/6 (consumers). `Shot` fields (`framing/angle/movement/lens/description/assetId/order/sceneId/episodeId/createdAt`) are consistent across schema, card, drawer, view, and tests.
- **Placeholder scan:** every step has concrete code; no TBD/TODO. The only intentionally-disabled element is the AI 生成 button, which is a spec decision, not a placeholder.
