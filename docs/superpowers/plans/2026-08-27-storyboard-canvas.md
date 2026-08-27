# Storyboard 画布与镜头表 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在已有分镜板基础上补齐「画布」（按场次自由拖拽编辑）与「镜头表」（只读分组表格），三视图经分镜页顶部标签切换并联动跳转。

**Architecture:** Shot 增加可选 `canvasX/canvasY` 坐标存 Workspace Loro CRDT；画布为 DOM 绝对定位 + CSS transform 平移缩放（复用图谱的屏幕空间增量模式，不走 SVG CTM）；拖拽松手一次事务落库，缺省坐标走派生网格。新增 `StoryboardPage` 容器承载三视图标签与跳转状态。

**Tech Stack:** React 19 + Tailwind v4 + Base UI（dropdown-menu/textarea 已有）, Loro CRDT (`loro-crdt`), Vitest + Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-08-27-storyboard-canvas-design.md`

## Global Constraints

- 全部用户可见文案为中文（计划内给出确切字符串，逐字使用）。
- 镜头模型维持现有字段，**不加**场面调度/备注；`canvasX/canvasY` 为可选 number，向后兼容。
- 拖拽只改画布坐标，**不改 `order`**；顺序仍由 ←/→ 按钮维护。
- AI 生成按钮延续禁用占位（title `AI 生成即将上线`），不做自动分镜、导出、显示选项。
- 镜头表只读；分镜板保持现有纵向场景/横向镜头布局不动。
- 仓库 `exactOptionalPropertyTypes: true`：可选 prop 传值用条件展开，不写显式 `undefined`。
- 测试命令：`pnpm --filter @dreamloom/script-core test`、`pnpm --filter @dreamloom/web test`；script-core 全量前先 `pnpm --filter @dreamloom/script-core build`（契约测试走 dist）。

---

### Task 1: Shot 画布坐标 — schema + session API

**Files:**
- Modify: `packages/script-core/src/schema.ts`（ShotSchema 增加两字段，紧挨 `assetId` 后）
- Modify: `packages/script-core/src/workspace.ts`（storyboard shots 区，`moveShot` 之后追加两个方法）
- Test: `packages/script-core/test/shots.test.ts`（追加 describe 块）

**Interfaces:**
- Consumes: 现有 `getShot` / `getShotsByScene` / `upsertShot` / `transaction`。
- Produces: `Shot.canvasX?: number`、`Shot.canvasY?: number`；`session.moveShotOnCanvas(shotId: ShotId, x: number, y: number): void`、`session.resetSceneCanvas(sceneId: SceneId): void`。

- [ ] **Step 1: Write the failing test**

在 `packages/script-core/test/shots.test.ts` 末尾追加：

```ts
describe('canvas coordinates', () => {
  const makeShot = (id: string, order: number): Shot => ({
    id: id as Shot['id'],
    episodeId: 'episode_001' as Shot['episodeId'],
    sceneId: 'scene_001' as Shot['sceneId'],
    order,
    description: '',
    createdAt: 0,
  })

  it('moveShotOnCanvas persists coordinates without touching order', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot('shot_a', 0))
    session.upsertShot(makeShot('shot_b', 1))
    session.moveShotOnCanvas('shot_a' as Shot['id'], 120, 240)
    const shot = session.getShot('shot_a' as Shot['id'])
    expect(shot?.canvasX).toBe(120)
    expect(shot?.canvasY).toBe(240)
    expect(shot?.order).toBe(0)
    // 快照往返后坐标仍在
    const roundTripped = createWorkspaceSession(session.exportSnapshot())
    expect(roundTripped.getShot('shot_a' as Shot['id'])?.canvasX).toBe(120)
  })

  it('moveShotOnCanvas on an unknown shot is a no-op', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.moveShotOnCanvas('shot_missing' as Shot['id'], 1, 2)
    expect(session.getShot('shot_missing' as Shot['id'])).toBeUndefined()
  })

  it('resetSceneCanvas clears coordinates for the scene only', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertShot(makeShot('shot_a', 0))
    session.upsertShot(makeShot('shot_b', 1))
    session.upsertShot({ ...makeShot('shot_c', 0), sceneId: 'scene_002' as Shot['sceneId'] })
    session.moveShotOnCanvas('shot_a' as Shot['id'], 10, 20)
    session.moveShotOnCanvas('shot_b' as Shot['id'], 30, 40)
    session.moveShotOnCanvas('shot_c' as Shot['id'], 50, 60)
    session.resetSceneCanvas('scene_001' as Shot['sceneId'])
    expect(session.getShot('shot_a' as Shot['id'])?.canvasX).toBeUndefined()
    expect(session.getShot('shot_b' as Shot['id'])?.canvasY).toBeUndefined()
    expect(session.getShot('shot_c' as Shot['id'])?.canvasX).toBe(50)
  })

  it('shot schema accepts and omits optional canvas coordinates', () => {
    expect(ShotSchema.parse({ ...makeShot('shot_a', 0), canvasX: 1, canvasY: 2 }).canvasX).toBe(1)
    expect(ShotSchema.parse(makeShot('shot_a', 0)).canvasX).toBeUndefined()
  })
})
```

（文件顶部 import 需补充 `ShotSchema`；若 `Shot`、`createWorkspaceSession`、`seedFeatureFilm` 已在 import 中则复用。）

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/script-core test -- shots`
Expected: FAIL — `session.moveShotOnCanvas is not a function` / `ShotSchema` 未知字段被剥落后断言失败。

- [ ] **Step 3: Implement schema + API**

`packages/script-core/src/schema.ts`，在 ShotSchema 的 `assetId` 行之后加：

```ts
    canvasX: z.number().optional(),
    canvasY: z.number().optional(),
```

`packages/script-core/src/workspace.ts`，在 `moveShot` 方法之后加：

```ts
  /**
   * Persist a shot's canvas position (drag end). Does not change `order`;
   * reordering stays with moveShot's ←/→ buttons.
   */
  moveShotOnCanvas(shotId: ShotId, x: number, y: number): void {
    const shot = this.getShot(shotId)
    if (!shot) return
    this.upsertShot({ ...shot, canvasX: x, canvasY: y })
  }

  /** Clear canvas coordinates of every shot in the scene (整理画布). */
  resetSceneCanvas(sceneId: SceneId): void {
    this.transaction(() => {
      const map = getShotsMap(this.doc)
      for (const shot of this.getShotsByScene(sceneId)) {
        if (shot.canvasX !== undefined || shot.canvasY !== undefined) {
          const next = { ...shot }
          delete next.canvasX
          delete next.canvasY
          map.set(shot.id, next)
        }
      }
    }, 'resetSceneCanvas')
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/script-core test -- shots`
Expected: PASS。随后 `pnpm --filter @dreamloom/script-core build && pnpm --filter @dreamloom/script-core test` 全量 PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/script-core/src/schema.ts packages/script-core/src/workspace.ts packages/script-core/test/shots.test.ts
git commit -m "feat: Shot 画布坐标字段 + moveShotOnCanvas/resetSceneCanvas"
```

---

### Task 2: 画布视口纯函数 canvas-viewport.ts

**Files:**
- Create: `apps/web/src/components/canvas-viewport.ts`
- Test: `apps/web/test/canvas-viewport.test.ts`

**Interfaces:**
- Consumes: 无（纯函数）。
- Produces: `Viewport`、`MIN_ZOOM/MAX_ZOOM`、`CARD_WIDTH/CARD_HEIGHT`、`gridPosition(index)`、`zoomAt(view, cursorX, cursorY, factor)`、`panBy(view, dx, dy)`、`shotCanvasPosition(shot, index)`。

- [ ] **Step 1: Write the failing test**

Create `apps/web/test/canvas-viewport.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import type { Shot } from '@dreamloom/script-core'
import {
  CARD_WIDTH,
  GRID_COLUMNS,
  MAX_ZOOM,
  MIN_ZOOM,
  gridPosition,
  panBy,
  shotCanvasPosition,
  zoomAt,
} from '../src/components/canvas-viewport.js'

describe('gridPosition', () => {
  it('lays out 3 columns left-to-right, top-to-bottom', () => {
    const first = gridPosition(0)
    const second = gridPosition(1)
    const fourth = gridPosition(GRID_COLUMNS)
    expect(second.x).toBeGreaterThan(first.x)
    expect(second.y).toBe(first.y)
    expect(fourth.x).toBe(first.x)
    expect(fourth.y).toBeGreaterThan(first.y)
    expect(second.x - first.x).toBeGreaterThan(CARD_WIDTH)
  })
})

describe('shotCanvasPosition', () => {
  const shot = { canvasX: 111, canvasY: 222 } as Shot
  it('prefers persisted coordinates and falls back to the grid', () => {
    expect(shotCanvasPosition(shot, 0)).toEqual({ x: 111, y: 222 })
    expect(shotCanvasPosition({} as Shot, 3)).toEqual(gridPosition(3))
  })
})

describe('zoomAt', () => {
  const view = { panX: 0, panY: 0, zoom: 1 }
  it('keeps the cursor anchored while zooming in', () => {
    const next = zoomAt(view, 400, 300, 1.25)
    expect(next.zoom).toBeCloseTo(1.25)
    // 光标下的画布点不动：(cursor - pan) / zoom 前后一致
    expect((400 - next.panX) / next.zoom).toBeCloseTo(400)
    expect((300 - next.panY) / next.zoom).toBeCloseTo(300)
  })
  it('clamps to MIN/MAX zoom', () => {
    expect(zoomAt(view, 0, 0, 100).zoom).toBe(MAX_ZOOM)
    expect(zoomAt(view, 0, 0, 0.001).zoom).toBe(MIN_ZOOM)
  })
})

describe('panBy', () => {
  it('moves content with the pointer', () => {
    expect(panBy({ panX: 10, panY: 20, zoom: 1 }, 5, -5)).toEqual({ panX: 15, panY: 15, zoom: 1 })
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/web test -- canvas-viewport`
Expected: FAIL — 模块不存在。

- [ ] **Step 3: Implement**

Create `apps/web/src/components/canvas-viewport.ts`:

```ts
import type { Shot } from '@dreamloom/script-core'

/**
 * Viewport math for the storyboard canvas. Pure functions — the view owns
 * pointer handling, this module owns the testable arithmetic. The canvas is
 * a DOM plane: cards are absolutely positioned in canvas coordinates, the
 * viewport applies `translate(panX, panY) scale(zoom)` on the plane element.
 */

export type Viewport = { panX: number; panY: number; zoom: number }

export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 2

/** Card size and derived-grid geometry (canvas coordinates). */
export const CARD_WIDTH = 320
export const CARD_HEIGHT = 400
export const GRID_GAP = 40
export const GRID_ORIGIN = 40
export const GRID_COLUMNS = 3

/** Derived grid slot for a shot without persisted canvas coordinates. */
export function gridPosition(index: number): { x: number; y: number } {
  const col = index % GRID_COLUMNS
  const row = Math.floor(index / GRID_COLUMNS)
  return {
    x: GRID_ORIGIN + col * (CARD_WIDTH + GRID_GAP),
    y: GRID_ORIGIN + row * (CARD_HEIGHT + GRID_GAP),
  }
}

/** A shot's canvas position: persisted coordinates win, else its grid slot. */
export function shotCanvasPosition(shot: Shot, index: number): { x: number; y: number } {
  if (shot.canvasX !== undefined && shot.canvasY !== undefined) {
    return { x: shot.canvasX, y: shot.canvasY }
  }
  return gridPosition(index)
}

/** Zoom by `factor` keeping the cursor (viewport-relative px) anchored. */
export function zoomAt(
  view: Viewport,
  cursorX: number,
  cursorY: number,
  factor: number,
): Viewport {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor))
  const applied = zoom / view.zoom
  return {
    zoom,
    panX: cursorX - (cursorX - view.panX) * applied,
    panY: cursorY - (cursorY - view.panY) * applied,
  }
}

/** Pan by a screen-space delta (content follows the pointer). */
export function panBy(view: Viewport, dx: number, dy: number): Viewport {
  return { ...view, panX: view.panX + dx, panY: view.panY + dy }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/web test -- canvas-viewport`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/canvas-viewport.ts apps/web/test/canvas-viewport.test.ts
git commit -m "feat: 画布视口纯函数——网格派生位/缩放锚定/平移"
```

---

### Task 3: CanvasShotCard 组件

**Files:**
- Create: `apps/web/src/components/CanvasShotCard.tsx`
- Test: `apps/web/test/canvas-shot-card.test.tsx`

**Interfaces:**
- Consumes: `Shot`；UI 原语 `Badge`、`Button`、`DropdownMenu*`、`Textarea`。
- Produces: `<CanvasShotCard shot number imageUrl highlighted onOpenEdit onDelete onUpload onSaveDescription onDragHandleDown />` — 受控展示组件，不碰 store。

- [ ] **Step 1: Write the failing test**

Create `apps/web/test/canvas-shot-card.test.tsx`:

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { CanvasShotCard } from '../src/components/CanvasShotCard.js'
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
  description: '旧描述',
  createdAt: 0,
}

const renderCard = (over: Partial<Parameters<typeof CanvasShotCard>[0]> = {}) =>
  render(
    <CanvasShotCard
      shot={shot}
      number="01"
      imageUrl={null}
      onOpenEdit={() => {}}
      onDelete={() => {}}
      onUpload={() => {}}
      onSaveDescription={() => {}}
      onDragHandleDown={() => {}}
      {...over}
    />,
  )

test('renders 分镜/镜头 labels, tags, placeholder and disabled AI button', () => {
  renderCard()
  expect(screen.getByText('分镜')).toBeInTheDocument()
  expect(screen.getByText('镜头')).toBeInTheDocument()
  expect(screen.getByText('SHOT 01')).toBeInTheDocument()
  expect(screen.getByText('中近景 (MCU)')).toBeInTheDocument()
  expect(screen.getByText('尚无分镜图')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '生成' })).toBeDisabled()
})

test('click description enters inline edit, blur saves trimmed text', () => {
  const onSaveDescription = vi.fn()
  renderCard({ onSaveDescription })
  fireEvent.click(screen.getByTestId('shot-description'))
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '  新描述  ' } })
  fireEvent.blur(textarea)
  expect(onSaveDescription).toHaveBeenCalledWith('新描述')
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})

test('Escape cancels inline edit without saving', () => {
  const onSaveDescription = vi.fn()
  renderCard({ onSaveDescription })
  fireEvent.click(screen.getByTestId('shot-description'))
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '改了一半' } })
  fireEvent.keyDown(textarea, { key: 'Escape' })
  expect(onSaveDescription).not.toHaveBeenCalled()
  expect(screen.getByTestId('shot-description')).toHaveTextContent('旧描述')
})

test('unchanged description does not save on blur', () => {
  const onSaveDescription = vi.fn()
  renderCard({ onSaveDescription })
  fireEvent.click(screen.getByTestId('shot-description'))
  fireEvent.blur(screen.getByRole('textbox'))
  expect(onSaveDescription).not.toHaveBeenCalled()
})

test('更多 menu offers 上传图片 and 删除; header strip drags', async () => {
  const onDelete = vi.fn()
  const onDragHandleDown = vi.fn()
  renderCard({ onDelete, onDragHandleDown })
  fireEvent.pointerDown(screen.getByTestId('canvas-card-handle'), { button: 0 })
  expect(onDragHandleDown).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
  expect(onDelete).toHaveBeenCalled()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/web test -- canvas-shot-card`
Expected: FAIL — 组件不存在。

- [ ] **Step 3: Implement**

Create `apps/web/src/components/CanvasShotCard.tsx`:

```tsx
import { useRef, useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import { ImageOff, ImagePlus, MoreHorizontal, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/textarea'

export type CanvasShotCardProps = {
  shot: Shot
  /** Derived in-scene number, e.g. "01". */
  number: string
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  /** Jump-target highlight (located from the shot table). */
  highlighted?: boolean
  onOpenEdit(): void
  onDelete(): void
  onUpload(file: File): void
  onSaveDescription(text: string): void
  /** Pointer down on the top drag strip. The parent owns the drag. */
  onDragHandleDown(event: React.PointerEvent): void
}

/**
 * A shot card on the storyboard canvas — richer than the board's ShotCard:
 * drag strip, image upload affordance, inline-editable description, and a
 * footer with the (disabled) AI 生成 button and a 更多 menu. Presentational:
 * every action is a callback, the card never touches the stores.
 */
export function CanvasShotCard({
  shot,
  number,
  imageUrl,
  highlighted = false,
  onOpenEdit,
  onDelete,
  onUpload,
  onSaveDescription,
  onDragHandleDown,
}: CanvasShotCardProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  const tags = [shot.framing, shot.angle, shot.movement, shot.lens].filter(
    (value): value is string => typeof value === 'string' && value !== '',
  )

  const startEdit = () => {
    setDraft(shot.description)
    setEditing(true)
  }
  const commitEdit = () => {
    setEditing(false)
    const text = draft.trim()
    if (text !== shot.description) onSaveDescription(text)
  }

  return (
    <div
      data-testid={`canvas-card-${shot.id}`}
      className={`flex w-80 flex-col overflow-hidden rounded-xl bg-card ring-1 ${
        highlighted ? 'ring-2 ring-primary' : 'ring-foreground/10'
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) onUpload(file)
          event.target.value = ''
        }}
      />

      {/* drag strip: 分镜 / 镜头 labels */}
      <div
        data-testid="canvas-card-handle"
        className="flex cursor-grab items-center justify-between px-3 pt-2 active:cursor-grabbing"
        onPointerDown={onDragHandleDown}
      >
        <button
          type="button"
          className="text-xs text-muted-foreground"
          onClick={onOpenEdit}
          onPointerDown={(event) => event.stopPropagation()}
        >
          分镜
        </button>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="size-1.5 rounded-full bg-green-500" />
          镜头
        </span>
      </div>

      {/* image area */}
      <div className="relative m-3 mb-0 flex h-44 items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-muted">
        {imageUrl ? (
          <img src={imageUrl} alt={`SHOT ${number}`} className="h-full w-full object-cover" />
        ) : (
          <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
            <ImageOff className="size-5" />
            尚无分镜图
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="上传图片"
          className="absolute bottom-1.5 left-1.5 bg-background/80"
          onClick={() => fileInputRef.current?.click()}
        >
          <ImagePlus />
        </Button>
      </div>

      {/* tags */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2">
        <Badge>SHOT {number}</Badge>
        {tags.map((tag, index) => (
          <Badge key={index} variant="secondary">
            {tag}
          </Badge>
        ))}
      </div>

      {/* description: click to edit inline */}
      <div className="px-3 pt-2">
        {editing ? (
          <Textarea
            autoFocus
            value={draft}
            rows={4}
            className="text-sm"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitEdit}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setEditing(false)
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) commitEdit()
            }}
          />
        ) : (
          <p
            data-testid="shot-description"
            className="min-h-6 cursor-text text-sm text-foreground"
            onClick={startEdit}
          >
            {shot.description || <span className="text-muted-foreground">点击填写镜头描述</span>}
          </p>
        )}
      </div>

      {/* footer */}
      <div className="mt-2 flex items-center gap-2 px-3 pb-3">
        <Button variant="outline" size="sm" className="flex-1" disabled title="AI 生成即将上线">
          <Sparkles data-icon="inline-start" />
          生成
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="outline" size="icon-sm" aria-label="更多" />}
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
              上传图片
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              删除
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
```

注意：`DropdownMenuTrigger` 的 `render` prop 与 `DropdownMenuItem variant="destructive"` 是 Base UI 写法——先照抄；若 lint 报 prop 不存在，对照 `apps/web/src/components/ui/dropdown-menu.tsx` 的实际导出调整（参考 EpisodeSwitcher 的用法）。

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/web test -- canvas-shot-card`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/CanvasShotCard.tsx apps/web/test/canvas-shot-card.test.tsx
git commit -m "feat: CanvasShotCard——拖拽条/上传/行内描述编辑/更多菜单"
```

---

### Task 4: StoryboardCanvasView 画布视图

**Files:**
- Create: `apps/web/src/views/StoryboardCanvasView.tsx`
- Test: `apps/web/test/storyboard-canvas-view.test.tsx`

**Interfaces:**
- Consumes: `useAppRuntime()`（`session`、`entityStore`、`assetStore`）；`useScriptProjection`；`CanvasShotCard`（Task 3）；`canvas-viewport`（Task 2）；`moveShotOnCanvas`/`resetSceneCanvas`（Task 1）；`ShotEditDrawer`。
- Produces: `<StoryboardCanvasView episodeId sceneId focusShotId onSceneChange />`。

- [ ] **Step 1: Write the failing test**

Create `apps/web/test/storyboard-canvas-view.test.tsx`:

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createId } from '@dreamloom/script-core'
import type { SceneId, Shot } from '@dreamloom/script-core'
import { StoryboardCanvasView } from '../src/views/StoryboardCanvasView.js'
import { renderWithRuntime } from './helpers.js'

const seedShot = (
  runtime: ReturnType<typeof import('./helpers.js').createTestRuntime>,
  over: Partial<Shot> & Pick<Shot, 'sceneId' | 'order'>,
) => {
  const shot: Shot = {
    id: createId('shot'),
    episodeId: 'episode_001',
    description: '',
    createdAt: 0,
    ...over,
  }
  act(() => {
    runtime.session.upsertShot(shot)
  })
  return shot
}

const renderCanvas = (
  runtime: ReturnType<typeof import('./helpers.js').createTestRuntime>,
  props: Partial<Parameters<typeof StoryboardCanvasView>[0]> = {},
) =>
  render(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
      {...props}
    />,
  )

test('renders current scene shots at grid positions, toolbar shows scene heading', () => {
  const { runtime } = renderWithRuntime(<></>)
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 1, description: '镜头乙' })
  render(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={null}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByText('镜头甲')).toBeInTheDocument()
  expect(screen.getByText('镜头乙')).toBeInTheDocument()
  expect(screen.getByText('SHOT 01')).toBeInTheDocument()
  expect(screen.getByText('SHOT 02')).toBeInTheDocument()
})

test('drag handle + pointer move + up persists canvas coordinates', () => {
  const { runtime } = renderWithRuntime(<></>)
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0 })
  render(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  const handle = screen.getByTestId('canvas-card-handle')
  fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 200, clientY: 200 })
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 260, clientY: 290 })
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 260, clientY: 290 })
  const saved = runtime.session.getShot(shot.id)
  expect(saved?.canvasX).toBeCloseTo(100) // 40 + (260-200)/zoom(1)
  expect(saved?.canvasY).toBeCloseTo(130) // 40 + (290-200)
})

test('整理画布 clears persisted coordinates back to the grid', () => {
  const { runtime } = renderWithRuntime(<></>)
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0 })
  act(() => {
    runtime.session.moveShotOnCanvas(shot.id, 500, 500)
  })
  render(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '整理画布' }))
  expect(runtime.session.getShot(shot.id)?.canvasX).toBeUndefined()
})

test('上一场/下一场 switches scene via onSceneChange; empty scene shows hint', () => {
  const onSceneChange = vi.fn()
  render(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={onSceneChange}
    />,
  )
  expect(screen.getByText('暂无镜头，点击新增')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '下一场' }))
  expect(onSceneChange).toHaveBeenCalled()
})

test('本场剧本 panel lists the scene blocks', () => {
  render(
    <StoryboardCanvasView
      episodeId={'episode_001' as never}
      sceneId={'scene_001' as never}
      focusShotId={null}
      onSceneChange={() => {}}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '本场剧本' }))
  expect(screen.getByTestId('scene-script-panel')).toBeInTheDocument()
})
```

注：seedFeatureFilm 的 `scene_001`/`scene_002` 为既有种子场次；`episode_001` 同理（与既有 storyboard-view 测试一致）。多渲染测试各自独立 render，需在同一 runtime 上下文——参照既有 `storyboard-view.test.tsx` 的写法：用 `renderWithRuntime` 拿 runtime 后，若需再 render 组件要用 `AppRuntimeContext.Provider` 包一层；更简单的方式是照 storyboard-view 测试的组织，一个测试一个 `renderWithRuntime(<StoryboardCanvasView .../>)`，再把 runtime 用于 seed。按此模式调整上面测试（seed 在先、render 在后，共用同一 provider）。

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/web test -- storyboard-canvas-view`
Expected: FAIL — 组件不存在。

- [ ] **Step 3: Implement**

Create `apps/web/src/views/StoryboardCanvasView.tsx`：

```tsx
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  LayoutGrid,
  Plus,
} from 'lucide-react'
import type { EpisodeId, SceneId, Shot, ShotId } from '@dreamloom/script-core'
import { useScriptProjection } from '@dreamloom/script-react'
import { Button } from '@/components/ui/button'
import { useAppRuntime } from '../runtime.js'
import { CanvasShotCard } from '../components/CanvasShotCard.js'
import { ShotEditDrawer } from '../components/ShotEditDrawer.js'
import {
  panBy,
  shotCanvasPosition,
  zoomAt,
  type Viewport,
} from '../components/canvas-viewport.js'

type DrawerState =
  | { kind: 'closed' }
  | { kind: 'new'; sceneId: SceneId; order: number }
  | { kind: 'edit'; shot: Shot }

type DragState =
  | { kind: 'pan'; pointerId: number; lastX: number; lastY: number }
  | {
      kind: 'card'
      pointerId: number
      lastX: number
      lastY: number
      shotId: ShotId
      startX: number
      startY: number
      moved: boolean
    }

/** In-scene shot number for the canvas ("01"). */
const canvasNumber = (index: number) => String(index + 1).padStart(2, '0')

/**
 * The storyboard canvas: one scene at a time, cards freely positioned on a
 * dot-grid plane with pan/zoom. Dragging a card updates local state live and
 * persists coordinates once on release; cards without coordinates fall back
 * to a derived grid. Pan/zoom uses screen-space deltas (the pattern from the
 * relation graph — no CTM conversions, no jitter).
 */
export function StoryboardCanvasView({
  episodeId,
  sceneId,
  focusShotId,
  onSceneChange,
}: {
  episodeId: EpisodeId
  sceneId: SceneId | null
  focusShotId: ShotId | null
  onSceneChange(sceneId: SceneId): void
}) {
  const { session, entityStore, assetStore } = useAppRuntime()
  const projection = useScriptProjection(session, entityStore, episodeId)

  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((v) => v + 1)), [session])

  const scenes = projection.scenes
  const scene = scenes.find((item) => item.sceneId === sceneId) ?? scenes[0]
  const sceneIndex = scene ? scenes.indexOf(scene) : -1

  const shots = useMemo(
    () => (scene ? session.getShotsByScene(scene.sceneId) : []),
    // version invalidates CRDT-derived lists.
    [session, scene, version],
  )

  const [viewport, setViewport] = useState<Viewport>({ panX: 0, panY: 0, zoom: 1 })
  const [dragPos, setDragPos] = useState<{ shotId: ShotId; x: number; y: number } | null>(null)
  const [scriptOpen, setScriptOpen] = useState(false)
  const [drawer, setDrawer] = useState<DrawerState>({ kind: 'closed' })
  const dragRef = useRef<DragState | null>(null)
  const suppressClickRef = useRef(false)
  const planeRef = useRef<HTMLDivElement>(null)

  // Center the focused shot once (jumped from board/table).
  useEffect(() => {
    if (!focusShotId || !planeRef.current) return
    const index = shots.findIndex((shot) => shot.id === focusShotId)
    if (index === -1) return
    const pos = shotCanvasPosition(shots[index]!, index)
    const box = planeRef.current.getBoundingClientRect()
    setViewport({
      zoom: 1,
      panX: box.width / 2 - pos.x - 160,
      panY: box.height / 2 - pos.y - 120,
    })
    // Only on the focus change, not on every shots change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusShotId])

  // Wheel zoom must be non-passive to preventDefault (page scroll).
  useEffect(() => {
    const el = planeRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      setViewport((view) =>
        zoomAt(
          view,
          event.clientX - rect.left,
          event.clientY - rect.top,
          event.deltaY > 0 ? 0.9 : 1.1,
        ),
      )
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Window-level pointer move/up for both pan and card drags.
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      const dx = event.clientX - drag.lastX
      const dy = event.clientY - drag.lastY
      drag.lastX = event.clientX
      drag.lastY = event.clientY
      if (drag.kind === 'pan') {
        setViewport((view) => panBy(view, dx, dy))
        return
      }
      drag.moved = true
      setViewport((view) => {
        setDragPos({
          shotId: drag.shotId,
          x: drag.startX + (event.clientX - (drag.lastX - dx)) / view.zoom,
          y: drag.startY + (event.clientY - (drag.lastY - dy)) / view.zoom,
        })
        return view
      })
    }
    const onUp = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      dragRef.current = null
      if (drag.kind === 'card') {
        suppressClickRef.current = drag.moved
        setDragPos((pos) => {
          if (pos && drag.moved) session.moveShotOnCanvas(drag.shotId, pos.x, pos.y)
          return null
        })
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [session])

  if (!scene) {
    return (
      <div className="flex h-full items-center justify-center p-4" data-testid="storyboard-canvas">
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          当前剧集暂无场次
        </p>
      </div>
    )
  }

  const gotoScene = (delta: number) => {
    const next = scenes[(sceneIndex + delta + scenes.length) % scenes.length]
    if (next) onSceneChange(next.sceneId)
  }

  const sceneBlocks = session
    .getEpisodeBlocks(episodeId)
    .filter((block) => scene.blockIds.includes(block.blockId))

  return (
    <div className="flex h-full flex-col" data-testid="storyboard-canvas">
      {/* toolbar */}
      <div className="flex items-center gap-2 border-b border-border px-4 py-2">
        <Button variant="ghost" size="icon-xs" aria-label="上一场" onClick={() => gotoScene(-1)}>
          <ChevronLeft />
        </Button>
        <span className="text-sm font-semibold">
          {scene.order + 1}. {scene.locationName ?? scene.headingText} {scene.timeOfDay}
        </span>
        <Button variant="ghost" size="icon-xs" aria-label="下一场" onClick={() => gotoScene(1)}>
          <ChevronRight />
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant={scriptOpen ? 'secondary' : 'outline'}
            size="xs"
            onClick={() => setScriptOpen((open) => !open)}
          >
            <FileText data-icon="inline-start" />
            本场剧本
          </Button>
          <Button
            variant="outline"
            size="xs"
            onClick={() => session.resetSceneCanvas(scene.sceneId)}
          >
            <LayoutGrid data-icon="inline-start" />
            整理画布
          </Button>
          <Button
            size="xs"
            onClick={() =>
              setDrawer({ kind: 'new', sceneId: scene.sceneId, order: shots.length })
            }
          >
            <Plus data-icon="inline-start" />
            新增镜头
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* viewport */}
        <div
          ref={planeRef}
          data-testid="canvas-viewport"
          className="relative min-w-0 flex-1 overflow-hidden bg-muted/30"
          style={{
            touchAction: 'none',
            backgroundImage: 'radial-gradient(circle, var(--border) 1px, transparent 1px)',
            backgroundSize: `${24 * viewport.zoom}px ${24 * viewport.zoom}px`,
            backgroundPosition: `${viewport.panX}px ${viewport.panY}px`,
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            dragRef.current = {
              kind: 'pan',
              pointerId: event.pointerId,
              lastX: event.clientX,
              lastY: event.clientY,
            }
          }}
        >
          <div
            className="absolute left-0 top-0"
            style={{
              transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})`,
              transformOrigin: '0 0',
            }}
          >
            {shots.map((shot, index) => {
              const pos =
                dragPos?.shotId === shot.id
                  ? { x: dragPos.x, y: dragPos.y }
                  : shotCanvasPosition(shot, index)
              return (
                <div
                  key={shot.id}
                  className="absolute"
                  style={{ left: pos.x, top: pos.y }}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <CanvasShotCard
                    shot={shot}
                    number={canvasNumber(index)}
                    imageUrl={shot.assetId ? assetStore.url(shot.assetId) : null}
                    highlighted={shot.id === focusShotId}
                    onOpenEdit={() => {
                      if (!suppressClickRef.current) setDrawer({ kind: 'edit', shot })
                    }}
                    onDelete={() => setDrawer({ kind: 'edit', shot })}
                    onUpload={async (file) => {
                      const { assetId } = await assetStore.upload(file, 'storyboard_shot')
                      session.upsertShot({ ...shot, assetId })
                    }}
                    onSaveDescription={(text) =>
                      session.upsertShot({ ...shot, description: text })
                    }
                    onDragHandleDown={(event) => {
                      if (event.button !== 0) return
                      dragRef.current = {
                        kind: 'card',
                        pointerId: event.pointerId,
                        lastX: event.clientX,
                        lastY: event.clientY,
                        shotId: shot.id,
                        startX: pos.x,
                        startY: pos.y,
                        moved: false,
                      }
                    }}
                  />
                </div>
              )
            })}
          </div>

          {shots.length === 0 && (
            <p className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
              暂无镜头，点击新增
            </p>
          )}
        </div>

        {/* scene script panel */}
        {scriptOpen && (
          <aside
            data-testid="scene-script-panel"
            className="w-72 shrink-0 overflow-y-auto border-l border-border p-4"
          >
            <h3 className="mb-2 text-sm font-semibold">本场剧本</h3>
            {sceneBlocks.length === 0 ? (
              <p className="text-xs text-muted-foreground">本场暂无剧本内容</p>
            ) : (
              sceneBlocks.map((block) => (
                <p key={block.blockId} className="mb-2 text-xs leading-5 text-foreground">
                  {block.text}
                </p>
              ))
            )}
          </aside>
        )}
      </div>

      <ShotEditDrawer
        open={drawer.kind !== 'closed'}
        isNew={drawer.kind === 'new'}
        defaultEpisodeId={episodeId}
        onOpenChange={(open) => {
          if (!open) setDrawer({ kind: 'closed' })
        }}
        onSave={(shot) => session.upsertShot(shot)}
        onDelete={(shotId) => session.deleteShot(shotId)}
        {...(drawer.kind === 'edit' ? { shot: drawer.shot } : {})}
        {...(drawer.kind === 'new'
          ? { defaultSceneId: drawer.sceneId, defaultOrder: drawer.order }
          : {})}
      />
    </div>
  )
}
```

实现注意（按此修正上面的草稿后再写文件）：
- `onMove` 里 `setViewport` 嵌套 `setDragPos` 是反模式。改为：dragRef 中额外记录 `startClientX/startClientY`，move 时直接 `setDragPos({ shotId, x: drag.startX + (event.clientX - drag.startClientX) / zoomRef.current, ... })`，用一个 `zoomRef = useRef(1)` 随 viewport.zoom 同步（`useEffect(() => { zoomRef.current = viewport.zoom })`）。据此整理 DragState：`{ kind:'card', pointerId, startClientX, startClientY, startX, startY, shotId, moved }`，pan 分支同理记录 `lastX/lastY`。
- `sceneBlocks` 的 `block.text`：ScriptNode 各变体均有 `text`（sceneHeading 不进 blockIds，故不会遇到）。
- 测试 2 的期望坐标：卡片初始位 `gridPosition(0) = (40, 40)`，拖 (200,200)→(260,290) 得 `(100, 130)`——实现须保证拖起点记录的是起拖时的卡片位。

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/web test -- storyboard-canvas-view`
Expected: PASS；随后全量 `pnpm --filter @dreamloom/web test` + `tsc --noEmit` PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/views/StoryboardCanvasView.tsx apps/web/test/storyboard-canvas-view.test.tsx
git commit -m "feat: 分镜画布——平移缩放/自由拖拽/整理画布/本场剧本"
```

---

### Task 5: ShotTableView 镜头表

**Files:**
- Create: `apps/web/src/views/ShotTableView.tsx`
- Test: `apps/web/test/shot-table-view.test.tsx`

**Interfaces:**
- Consumes: `useAppRuntime()`；`useScriptProjection`；`session.getShotsByScene`。
- Produces: `<ShotTableView episodeId onLocateShot(sceneId, shotId) />`。

- [ ] **Step 1: Write the failing test**

Create `apps/web/test/shot-table-view.test.tsx`:

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, screen } from '@testing-library/react'
import { createId } from '@dreamloom/script-core'
import type { SceneId, Shot } from '@dreamloom/script-core'
import { ShotTableView } from '../src/views/ShotTableView.js'
import { renderWithRuntime } from './helpers.js'

const seedShot = (
  runtime: ReturnType<typeof import('./helpers.js').createTestRuntime>,
  over: Partial<Shot> & Pick<Shot, 'sceneId' | 'order'>,
) => {
  const shot: Shot = {
    id: createId('shot'),
    episodeId: 'episode_001',
    description: '',
    createdAt: 0,
    ...over,
  }
  act(() => {
    runtime.session.upsertShot(shot)
  })
  return shot
}

test('groups shots by scene with counts and columns', () => {
  const { runtime } = renderWithRuntime(
    <ShotTableView episodeId={'episode_001' as never} onLocateShot={() => {}} />,
  )
  seedShot(runtime, {
    sceneId: 'scene_001' as SceneId,
    order: 0,
    framing: '中近景',
    angle: '平视',
    movement: '固定',
    lens: '50mm',
    durationMs: 4000,
    description: '镜头甲',
  })
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 1, description: '镜头乙' })
  expect(screen.getByTestId('shot-table')).toBeInTheDocument()
  expect(screen.getByText(/\(2\)/)).toBeInTheDocument()
  expect(screen.getByText('01-01')).toBeInTheDocument()
  expect(screen.getByText('01-02')).toBeInTheDocument()
  expect(screen.getByText('中近景')).toBeInTheDocument()
  expect(screen.getByText('4s')).toBeInTheDocument()
  expect(screen.getByText('镜头乙')).toBeInTheDocument()
})

test('clicking a row locates the shot; group header collapses', () => {
  const onLocateShot = vi.fn()
  const { runtime } = renderWithRuntime(
    <ShotTableView episodeId={'episode_001' as never} onLocateShot={onLocateShot} />,
  )
  const shot = seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  fireEvent.click(screen.getByText('镜头甲'))
  expect(onLocateShot).toHaveBeenCalledWith('scene_001', shot.id)
  // 折叠后行消失
  fireEvent.click(screen.getByTestId(`shot-group-${'scene_001'}`))
  expect(screen.queryByText('镜头甲')).not.toBeInTheDocument()
})

test('empty episode shows the no-scenes hint', () => {
  renderWithRuntime(
    <ShotTableView episodeId={'episode_002' as never} onLocateShot={() => {}} />,
  )
  expect(screen.getByText('当前剧集暂无场次')).toBeInTheDocument()
})
```

（`episode_002` 若种子中不存在/无场次即命中空态；若种子有多剧集且有场次，改用 `renderWithRuntime` 后手工构造空剧集的方式，参照 storyboard-view 测试的空态写法。）

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/web test -- shot-table-view`
Expected: FAIL — 组件不存在。

- [ ] **Step 3: Implement**

Create `apps/web/src/views/ShotTableView.tsx`：

```tsx
import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, ImageOff } from 'lucide-react'
import type { EpisodeId, SceneId, ShotId } from '@dreamloom/script-core'
import type { SceneProjection } from '@dreamloom/script-core'
import { useScriptProjection } from '@dreamloom/script-react'
import { useAppRuntime } from '../runtime.js'

const pad = (value: number) => String(value).padStart(2, '0')
const shotNumber = (sceneOrder: number, index: number) =>
  `${pad(sceneOrder + 1)}-${pad(index + 1)}`

const shortIntExt = (intExt: SceneProjection['intExt']) =>
  intExt === 'EXT' ? '外' : intExt === 'INT_EXT' ? '内外' : '内'

const formatDuration = (ms: number | undefined) =>
  ms === undefined ? '-' : `${Math.round(ms / 1000)}s`

/**
 * The shot table: a read-only, per-scene grouped table of every shot in the
 * episode. Clicking a row asks the parent to locate the shot on the canvas.
 */
export function ShotTableView({
  episodeId,
  onLocateShot,
}: {
  episodeId: EpisodeId
  onLocateShot(sceneId: SceneId, shotId: ShotId): void
}) {
  const { session, entityStore, assetStore } = useAppRuntime()
  const projection = useScriptProjection(session, entityStore, episodeId)

  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((v) => v + 1)), [session])

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const groups = useMemo(
    () =>
      projection.scenes.map((scene) => ({
        scene,
        shots: session.getShotsByScene(scene.sceneId),
      })),
    // version invalidates CRDT-derived lists.
    [projection, session, version],
  )

  if (projection.scenes.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-4" data-testid="shot-table">
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          当前剧集暂无场次
        </p>
      </div>
    )
  }

  return (
    <div className="h-full overflow-auto p-4" data-testid="shot-table">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th className="px-2 py-2 font-medium">分镜图</th>
            <th className="px-2 py-2 font-medium">镜号</th>
            <th className="px-2 py-2 font-medium">景别</th>
            <th className="px-2 py-2 font-medium">角度</th>
            <th className="px-2 py-2 font-medium">运动</th>
            <th className="px-2 py-2 font-medium">焦段</th>
            <th className="px-2 py-2 font-medium">时长</th>
            <th className="px-2 py-2 font-medium">镜头描述</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(({ scene, shots }) => (
            <FragmentGroup
              key={scene.sceneId}
              scene={scene}
              shots={shots}
              collapsed={collapsed[scene.sceneId] === true}
              onToggle={() =>
                setCollapsed((prev) => ({ ...prev, [scene.sceneId]: !prev[scene.sceneId] }))
              }
              imageUrlOf={(assetId) => assetStore.url(assetId)}
              onLocateShot={onLocateShot}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function FragmentGroup({
  scene,
  shots,
  collapsed,
  onToggle,
  imageUrlOf,
  onLocateShot,
}: {
  scene: SceneProjection
  shots: ReturnType<typeof import('@dreamloom/script-core').WorkspaceSession.prototype.getShotsByScene>
  collapsed: boolean
  onToggle(): void
  imageUrlOf(assetId: string): string
  onLocateShot(sceneId: SceneId, shotId: ShotId): void
}) {
  return (
    <>
      <tr className="border-b border-border bg-muted/40">
        <td colSpan={8} className="px-2 py-1.5">
          <button
            type="button"
            data-testid={`shot-group-${scene.sceneId}`}
            className="flex items-center gap-1 text-xs font-semibold"
            onClick={onToggle}
          >
            {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            {pad(scene.order + 1)} - {shortIntExt(scene.intExt)}.{scene.locationName ?? ''}{' '}
            {scene.timeOfDay} ({shots.length})
          </button>
        </td>
      </tr>
      {!collapsed &&
        shots.map((shot, index) => (
          <tr
            key={shot.id}
            data-testid={`shot-row-${shot.id}`}
            className="cursor-pointer border-b border-border hover:bg-muted/30"
            onClick={() => onLocateShot(scene.sceneId, shot.id)}
          >
            <td className="px-2 py-2">
              {shot.assetId ? (
                <img
                  src={imageUrlOf(shot.assetId)}
                  alt={shotNumber(scene.order, index)}
                  className="h-12 w-20 rounded object-cover"
                />
              ) : (
                <span className="flex h-12 w-20 items-center justify-center rounded bg-muted text-muted-foreground">
                  <ImageOff className="size-4" />
                </span>
              )}
            </td>
            <td className="px-2 py-2 font-medium">{shotNumber(scene.order, index)}</td>
            <td className="px-2 py-2">{shot.framing ?? '-'}</td>
            <td className="px-2 py-2">{shot.angle ?? '-'}</td>
            <td className="px-2 py-2">{shot.movement ?? '-'}</td>
            <td className="px-2 py-2">{shot.lens ?? '-'}</td>
            <td className="px-2 py-2">{formatDuration(shot.durationMs)}</td>
            <td className="max-w-64 truncate px-2 py-2">{shot.description}</td>
          </tr>
        ))}
    </>
  )
}
```

类型注意：`FragmentGroup` 的 `shots` prop 类型别用 `ReturnType<typeof ...prototype...>` 这种写法（ts 可能报错）——直接 `shots: Shot[]`（`import type { Shot }`）。

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/web test -- shot-table-view`
Expected: PASS；全量 web + `tsc --noEmit` PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/views/ShotTableView.tsx apps/web/test/shot-table-view.test.tsx
git commit -m "feat: 镜头表——按场分组只读表格 + 点击定位"
```

---

### Task 6: StoryboardPage 三视图容器 + 联动接入

**Files:**
- Create: `apps/web/src/views/StoryboardPage.tsx`
- Modify: `apps/web/src/components/ShotCard.tsx`（新增可选 `onOpen` prop）
- Modify: `apps/web/src/views/StoryboardView.tsx`（新增可选 `onOpenShot` prop 并下传）
- Modify: `apps/web/src/components/ShotEditDrawer.tsx`（save 保留 canvasX/canvasY）
- Modify: `apps/web/src/views/ScriptView.tsx`（StoryboardView → StoryboardPage）
- Test: `apps/web/test/storyboard-page.test.tsx`、`apps/web/test/shot-edit-drawer.test.tsx`（追加用例）、`apps/web/test/script-view.test.tsx`（按需更新）

**Interfaces:**
- Consumes: `StoryboardView`（+`onOpenShot`）、`StoryboardCanvasView`、`ShotTableView`。
- Produces: `<StoryboardPage episodeId />`，ScriptView 分镜 tab 渲染它。

- [ ] **Step 1: Write the failing test**

Create `apps/web/test/storyboard-page.test.tsx`:

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test } from 'vitest'
import { act, fireEvent, screen } from '@testing-library/react'
import { createId } from '@dreamloom/script-core'
import type { SceneId, Shot } from '@dreamloom/script-core'
import { StoryboardPage } from '../src/views/StoryboardPage.js'
import { renderWithRuntime } from './helpers.js'

const seedShot = (
  runtime: ReturnType<typeof import('./helpers.js').createTestRuntime>,
  over: Partial<Shot> & Pick<Shot, 'sceneId' | 'order'>,
) => {
  const shot: Shot = {
    id: createId('shot'),
    episodeId: 'episode_001',
    description: '',
    createdAt: 0,
    ...over,
  }
  act(() => {
    runtime.session.upsertShot(shot)
  })
  return shot
}

test('defaults to the board; tabs switch to canvas and table', () => {
  renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  expect(screen.getByTestId('storyboard-view')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '画布' }))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '镜头表' }))
  expect(screen.getByTestId('shot-table')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '分镜板' }))
  expect(screen.getByTestId('storyboard-view')).toBeInTheDocument()
})

test('clicking a board shot jumps to the canvas with that scene', () => {
  const { runtime } = renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  fireEvent.click(screen.getByTestId('shot-card-open'))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByText('镜头甲')).toBeInTheDocument()
})

test('clicking a table row jumps to the canvas highlighting the shot', () => {
  const { runtime } = renderWithRuntime(<StoryboardPage episodeId={'episode_001' as never} />)
  seedShot(runtime, { sceneId: 'scene_001' as SceneId, order: 0, description: '镜头甲' })
  fireEvent.click(screen.getByRole('button', { name: '镜头表' }))
  fireEvent.click(screen.getByText('镜头甲'))
  expect(screen.getByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(screen.getByText('镜头甲')).toBeInTheDocument()
})
```

`shot-edit-drawer.test.tsx` 追加：

```tsx
test('edit preserves canvas coordinates', async () => {
  const onSave = vi.fn()
  renderWithRuntime(
    <ShotEditDrawer
      open
      isNew={false}
      shot={{ ...existing, canvasX: 120, canvasY: 240 }}
      onOpenChange={() => {}}
      onSave={onSave}
      onDelete={() => {}}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(onSave).toHaveBeenCalled())
  expect(onSave.mock.calls[0]![0].canvasX).toBe(120)
  expect(onSave.mock.calls[0]![0].canvasY).toBe(240)
})
```

（`existing` 为该测试文件已有的 shot fixture；保存按钮文案以现有文件为准。）

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dreamloom/web test -- storyboard-page shot-edit-drawer`
Expected: FAIL — StoryboardPage 不存在；drawer 新用例丢坐标。

- [ ] **Step 3: Implement**

**(a) `apps/web/src/components/ShotCard.tsx`** — props 加 `onOpen?: () => void`；图片区与镜号行在外层可点。最小改法：图片区 `<div>` 上加：

```tsx
onClick={onOpen}
data-testid={onOpen ? 'shot-card-open' : undefined}
className={onOpen ? 'cursor-pointer' : undefined}
```

（合并进原 className，不要覆盖。）

**(b) `apps/web/src/views/StoryboardView.tsx`** — 组件签名加可选 prop `onOpenShot?: (sceneId: SceneId, shotId: ShotId) => void`；ShotCard 处下传：

```tsx
onOpen={onOpenShot ? () => onOpenShot(scene.sceneId, shot.id) : undefined}
```

（exactOptionalPropertyTypes：用条件展开 `...(onOpenShot ? { onOpen: ... } : {})`。）

**(c) `apps/web/src/components/ShotEditDrawer.tsx`** — `save()` 构造 `next` 后、条件字段前加：

```ts
    if (shot?.canvasX !== undefined) next.canvasX = shot.canvasX
    if (shot?.canvasY !== undefined) next.canvasY = shot.canvasY
```

**(d) `apps/web/src/views/StoryboardPage.tsx`** — 新建：

```tsx
import { useState } from 'react'
import type { EpisodeId, SceneId, ShotId } from '@dreamloom/script-core'
import { StoryboardView } from './StoryboardView.js'
import { StoryboardCanvasView } from './StoryboardCanvasView.js'
import { ShotTableView } from './ShotTableView.js'

type StoryboardTab = 'board' | 'canvas' | 'table'

const TABS: { key: StoryboardTab; label: string }[] = [
  { key: 'board', label: '分镜板' },
  { key: 'canvas', label: '画布' },
  { key: 'table', label: '镜头表' },
]

/**
 * Storyboard page: hosts the three storyboard views (board / canvas / shot
 * table) behind a segmented tab control, and owns the cross-view jump state
 * (which scene the canvas shows, which shot to highlight).
 */
export function StoryboardPage({ episodeId }: { episodeId: EpisodeId }) {
  const [tab, setTab] = useState<StoryboardTab>('board')
  const [canvasSceneId, setCanvasSceneId] = useState<SceneId | null>(null)
  const [focusShotId, setFocusShotId] = useState<ShotId | null>(null)

  const openInCanvas = (sceneId: SceneId, shotId: ShotId | null) => {
    setCanvasSceneId(sceneId)
    setFocusShotId(shotId)
    setTab('canvas')
  }

  return (
    <div className="flex h-full flex-col" data-testid="storyboard-page">
      <div className="flex justify-center border-b border-border py-2">
        <div className="inline-flex rounded-full bg-muted p-1">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`rounded-full px-3 py-1 text-sm transition-colors ${
                tab === item.key
                  ? 'bg-background font-medium text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => setTab(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {tab === 'board' && (
          <StoryboardView
            episodeId={episodeId}
            onOpenShot={(sceneId, shotId) => openInCanvas(sceneId, shotId)}
          />
        )}
        {tab === 'canvas' && (
          <StoryboardCanvasView
            episodeId={episodeId}
            sceneId={canvasSceneId}
            focusShotId={focusShotId}
            onSceneChange={(next) => {
              setCanvasSceneId(next)
              setFocusShotId(null)
            }}
          />
        )}
        {tab === 'table' && (
          <ShotTableView
            episodeId={episodeId}
            onLocateShot={(sceneId, shotId) => openInCanvas(sceneId, shotId)}
          />
        )}
      </div>
    </div>
  )
}
```

**(e) `apps/web/src/views/ScriptView.tsx`** — import 改为 `StoryboardPage`，分镜分支渲染 `<StoryboardPage episodeId={episodeId} />`。

**(f) `apps/web/test/script-view.test.tsx`** — 既有用例点击「分镜」后断言 storyboard 可见：若断言的是 `storyboard-view` testid 则无需改（StoryboardPage 默认渲染分镜板）；失败再按 StoryboardPage 结构调整。

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dreamloom/web test`（全量）+ `pnpm --filter @dreamloom/web exec tsc --noEmit`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add apps/web/src apps/web/test
git commit -m "feat: 分镜页三视图切换——分镜板/画布/镜头表联动跳转"
```

---

### Task 7: 全量验证 + 浏览器冒烟

**Files:**
- Modify: none（验证为主，发现问题小修随本任务提交）

- [ ] **Step 1: 全量测试**

Run: `pnpm --filter @dreamloom/script-core build && pnpm test`
Expected: script-core / script-react / server / web 全绿。

- [ ] **Step 2: 类型检查**

Run: `pnpm --filter @dreamloom/web lint && pnpm --filter @dreamloom/script-core lint`
Expected: PASS。

- [ ] **Step 3: 浏览器冒烟（Playwright）**

起 server + web dev，走一遍：
1. 剧本 → 分镜：默认分镜板；点镜头卡图片区 → 跳到画布对应场。
2. 画布：拖一张卡片 → 刷新后位置保持（CRDT 持久化）；滚轮缩放、拖空白平移。
3. 点描述行内编辑，失焦保存。
4. 「整理画布」→ 卡片回网格。
5. 「本场剧本」侧栏显示该场原文。
6. 「新增镜头」→ 抽屉新建保存，落网格末位。
7. 镜头表：分组计数正确，点行 → 跳画布高亮该镜头。
Expected: 全部符合预期；发现小问题直接修复。

- [ ] **Step 4: Commit 修复（如有）**

```bash
git commit -am "chore: 分镜画布验证修复" || true
```

---

## Self-Review Notes

- **Spec coverage：** 坐标字段与 API（T1）、派生网格/缩放平移纯函数（T2）、画布卡片含行内描述/上传/更多菜单/禁用生成（T3）、画布视图含工具栏/拖拽/整理/本场剧本/上下场（T4）、镜头表分组折叠点行定位（T5）、三视图标签 + 板→画布、表→画布联动 + 抽屉保坐标（T6）、验证（T7）。spec 的「分镜板点卡跳画布」在 T6(b)；「编辑入口移到画布卡片头部/更多菜单」在 T3（分镜 label 点击开抽屉、更多菜单删除）。
- **Placeholder scan：** 每个步骤含完整代码；唯二留给实现者按现场核对的是 Base UI dropdown 的实际 prop 写法（T3 注）与测试 fixture 细节（既有文件为准）——均为「对照现有文件」而非 TBD。
- **Type consistency：** `moveShotOnCanvas(shotId, x, y)` / `resetSceneCanvas(sceneId)`（T1 产出，T4 消费）；`gridPosition/shotCanvasPosition/zoomAt/panBy`（T2 产出，T4 消费）；`CanvasShotCard` props（T3 产出，T4 消费一致）；`StoryboardCanvasView` props `episodeId/sceneId/focusShotId/onSceneChange`、`ShotTableView` props `episodeId/onLocateShot`（T4/T5 产出，T6 消费一致）；`ShotCard.onOpen`、`StoryboardView.onOpenShot`（T6 内部一致）。
