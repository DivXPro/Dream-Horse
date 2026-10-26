# 世界观卡片编辑器 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将世界观条目升级为可直接编辑、可用 dnd-kit 通过标题行手柄拖拽排序的卡片网格，并保留删除二次确认与持久化。

**Architecture:** 现有 `WorldviewView` 继续负责 Store、模板和删除确认；新 `WorldSettingCardGrid` 负责 DndContext/传感器/DragOverlay，新 `WorldSettingCard` 负责单卡片 useSortable、内联草稿和删除入口。纯排序函数与 React 交互分离，所有写入仍走 EntityStore。

**Tech Stack:** React 19、TypeScript、Tailwind v4、Base UI/shadcn、lucide-react、@dnd-kit/core、@dnd-kit/sortable、@dnd-kit/utilities、Vitest、Testing Library。

## Global Constraints

- 设计依据：`docs/superpowers/specs/2026-10-26-worldview-card-editor-design.md`。
- 新增依赖仅限 `@dnd-kit/core`、`@dnd-kit/sortable`、`@dnd-kit/utilities`。
- 标题与正文在卡片内直接编辑，已有条目不再打开 Sheet；新建仍使用 `WorldSettingEditSheet`。
- 编辑采用本地草稿，失焦保存；名称 trim 后必填，空白名称失焦恢复最近有效值。
- 拖拽使用 6px PointerSensor、KeyboardSensor、`rectSortingStrategy`、`closestCenter` 和 `DragOverlay`。
- 拖拽监听器只挂标题行的 `GripVertical` 手柄，输入框、正文和删除按钮不得启动拖拽。
- 删除按钮使用 `Trash2`，hover/focus 显示，并保留 AlertDialog 二次确认。
- 移除旧“编辑”“上移”“下移”按钮，不改 Server、Agent 或 DTO。
- 重排后 `sortOrder` 为从 0 开始的连续整数，只写顺序变化项；不得改变 ID、createdAt 或正文。
- 使用现有中文文案、组件与动效规范；不引入第二套持久化通道。
- 每个任务按测试先行执行；提交时只暂存本任务文件，不包含其他未跟踪文档。
- 执行时使用 `using-git-worktrees` 创建独立工作区；浏览器临时数据只在该新工作区生成和清理，不触碰主工作区数据库。

---

## File Map

- `apps/web/package.json`、`pnpm-lock.yaml`：三项 dnd-kit 依赖。
- `apps/web/src/worldview/ordering.ts`：目标重排纯函数。
- `apps/web/test/worldview-model.test.ts`：重排边界与不可变性测试。
- `apps/web/src/components/WorldSettingCard.tsx`：useSortable、内联编辑、hover/focus 删除。
- `apps/web/src/components/WorldSettingCardGrid.tsx`：DndContext、SortableContext、DragOverlay。
- `apps/web/src/views/WorldviewView.tsx`：接入网格，移除旧编辑/上下移动 UI。
- `apps/web/test/worldview-card.test.tsx`：卡片编辑和删除入口。
- `apps/web/test/worldview-view.test.tsx`：页面、拖拽重排及回归测试。

---

### Task 1: 目标重排纯函数

**Files:**
- Modify: `apps/web/src/worldview/ordering.ts`
- Test: `apps/web/test/worldview-model.test.ts`

**Interfaces:**
- Consumes: 现有 `WorldSetting`、`sortWorldSettings`、`moveWorldSetting`。
- Produces: `moveWorldSettingTo(settings: readonly WorldSetting[], activeId: string, overId: string): WorldSetting[]`。

- [ ] **Step 1: 写失败测试**

在 `worldview-model.test.ts` 导入 `moveWorldSettingTo`，添加：

```ts
test('moveWorldSettingTo reorders by target id, normalizes order and preserves inputs', () => {
  const settings = [
    { ...existing, id: 'a', sortOrder: 8 },
    { ...existing, id: 'b', sortOrder: 3 },
    { ...existing, id: 'c', sortOrder: 5 },
  ]
  const snapshot = structuredClone(settings)
  const moved = moveWorldSettingTo(settings, 'a', 'b')
  expect(moved.map((item) => item.id)).toEqual(['a', 'b', 'c'])
  expect(moved.map((item) => item.sortOrder)).toEqual([0, 1, 2])
  expect(moveWorldSettingTo(settings, 'a', 'c').map((item) => item.id)).toEqual(['b', 'a', 'c'])
  expect(moveWorldSettingTo(settings, 'a', 'a').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(moveWorldSettingTo(settings, 'missing', 'b').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(moveWorldSettingTo(settings, 'a', 'missing').map((item) => item.id)).toEqual(['b', 'c', 'a'])
  expect(settings).toEqual(snapshot)
})
```

- [ ] **Step 2: 确认 RED**

Run: `pnpm --filter @dreamloom/web exec vitest run test/worldview-model.test.ts`

Expected: FAIL，无法导入 `moveWorldSettingTo`。

- [ ] **Step 3: 实现纯函数**

在 `ordering.ts` 追加：

```ts
export function moveWorldSettingTo(
  settings: readonly WorldSetting[],
  activeId: string,
  overId: string,
): WorldSetting[] {
  const ordered = sortWorldSettings(settings)
  const from = ordered.findIndex((item) => item.id === activeId)
  const to = ordered.findIndex((item) => item.id === overId)
  if (from < 0 || to < 0 || from === to) {
    return ordered.map((item, index) => ({ ...item, sortOrder: index }))
  }
  const [moved] = ordered.splice(from, 1)
  ordered.splice(to, 0, moved!)
  return ordered.map((item, index) => ({ ...item, sortOrder: index }))
}
```

保留现有 `moveWorldSetting`，其他调用方不受影响。

- [ ] **Step 4: 确认 GREEN**

Run: `pnpm --filter @dreamloom/web exec vitest run test/worldview-model.test.ts`

Expected: 全部 PASS。

- [ ] **Step 5: 提交**

```bash
git add apps/web/src/worldview/ordering.ts apps/web/test/worldview-model.test.ts
git commit -m "feat(web): add targeted worldview reordering"
```

---

### Task 2: dnd-kit 卡片与内联编辑

**Files:**
- Modify: `apps/web/package.json`
- Modify: `pnpm-lock.yaml`
- Create: `apps/web/src/components/WorldSettingCard.tsx`
- Test: `apps/web/test/worldview-card.test.tsx`

**Interfaces:**
- Consumes: `WorldSetting`。
- Produces: `WorldSettingCard({ setting, onChange, onDelete })`；`onChange(setting: WorldSetting): void`，`onDelete(setting: WorldSetting): void`。

- [ ] **Step 1: 安装指定依赖**

```bash
pnpm --filter @dreamloom/web add @dnd-kit/core @dnd-kit/sortable @dnd-kit/utilities
```

Expected: 只增加这三项直接依赖及它们的锁定传递依赖。

- [ ] **Step 2: 写卡片失败测试**

创建 `worldview-card.test.tsx`：

```tsx
import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { DndContext } from '@dnd-kit/core'
import { fireEvent, render, screen } from '@testing-library/react'
import { WorldSettingCard } from '../src/components/WorldSettingCard.js'

const setting = { id: 'world_a', name: '核心规则', content: '愿望有代价', sortOrder: 0, createdAt: 1 }

function renderCard(onChange = vi.fn(), onDelete = vi.fn()) {
  render(<DndContext><WorldSettingCard setting={setting} onChange={onChange} onDelete={onDelete} /></DndContext>)
  return { onChange, onDelete }
}

test('title and content save on blur while preserving metadata', () => {
  const { onChange } = renderCard()
  const title = screen.getByLabelText('设定名称')
  fireEvent.change(title, { target: { value: '  新规则  ' } })
  fireEvent.blur(title)
  expect(onChange).toHaveBeenCalledWith({ ...setting, name: '新规则' })

  const content = screen.getByLabelText('设定内容')
  fireEvent.change(content, { target: { value: '新的正文' } })
  fireEvent.blur(content)
  expect(onChange).toHaveBeenLastCalledWith({ ...setting, name: '新规则', content: '新的正文' })
  expect(onChange).toHaveBeenCalledTimes(2)
})

test('blank title restores the last valid value and delete uses an icon button', () => {
  const { onChange, onDelete } = renderCard()
  const title = screen.getByLabelText('设定名称')
  fireEvent.change(title, { target: { value: '   ' } })
  fireEvent.blur(title)
  expect(title).toHaveValue('核心规则')
  expect(onChange).not.toHaveBeenCalled()
  const remove = screen.getByRole('button', { name: '删除核心规则' })
  expect(remove).toHaveClass('opacity-0', 'group-hover:opacity-100', 'group-focus-within:opacity-100')
  fireEvent.click(remove)
  expect(onDelete).toHaveBeenCalledWith(setting)
})

test('unchanged blur does not write and only the title row handle owns drag listeners', () => {
  const { onChange } = renderCard()
  fireEvent.blur(screen.getByLabelText('设定内容'))
  expect(onChange).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '拖拽核心规则排序' })).toBeInTheDocument()
  expect(screen.getByTestId('world-setting-card-world_a')).toHaveClass('group')
})
```

最后一条测试用真实 dnd-kit 交互验证正文不启动拖拽，不能仅靠 class 推断：对正文 `pointerDown` 后移动超过 6px，断言没有 `dragstart`/活动预览；浏览器 Task 4 再验证真实拖放。

- [ ] **Step 3: 确认 RED**

Run: `pnpm --filter @dreamloom/web exec vitest run test/worldview-card.test.tsx`

Expected: FAIL，`WorldSettingCard` 不存在。

- [ ] **Step 4: 实现 WorldSettingCard**

组件必须包含以下接口和状态：

```tsx
import { useEffect, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Trash2 } from 'lucide-react'
import type { WorldSetting } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

export function WorldSettingCard({ setting, onChange, onDelete }: {
  setting: WorldSetting
  onChange(setting: WorldSetting): void
  onDelete(setting: WorldSetting): void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: setting.id })
  const [name, setName] = useState(setting.name)
  const [content, setContent] = useState(setting.content)
  const [focused, setFocused] = useState<'name' | 'content' | null>(null)

  useEffect(() => { if (focused !== 'name') setName(setting.name) }, [setting.name, focused])
  useEffect(() => { if (focused !== 'content') setContent(setting.content) }, [setting.content, focused])

  const saveName = () => {
    const trimmed = name.trim()
    if (!trimmed) { setName(setting.name); return }
    if (trimmed !== setting.name || content !== setting.content) onChange({ ...setting, name: trimmed, content })
  }
  const saveContent = () => {
    if (content !== setting.content || name.trim() !== setting.name) {
      onChange({ ...setting, name: name.trim() || setting.name, content })
    }
  }
  return (
    <Card
      ref={setNodeRef}
      data-testid={`world-setting-card-${setting.id}`}
      className={cn('group relative', isDragging && 'opacity-40')}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <CardHeader className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`拖拽${setting.name}排序`}
          className="shrink-0 cursor-grab active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical />
        </Button>
        <Input
          aria-label="设定名称"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onFocus={() => setFocused('name')}
          onBlur={() => { setFocused(null); saveName() }}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`删除${setting.name}`}
          className="absolute top-2 right-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
          onClick={() => onDelete(setting)}
        >
          <Trash2 />
        </Button>
      </CardHeader>
      <CardContent>
        <Textarea
          aria-label="设定内容"
          value={content}
          className="min-h-32 resize-none border-transparent bg-transparent px-0 shadow-none focus-visible:border-input"
          onChange={(event) => setContent(event.target.value)}
          onFocus={() => setFocused('content')}
          onBlur={() => { setFocused(null); saveContent() }}
        />
      </CardContent>
    </Card>
  )
}
```

JSX 结构必须满足：

- 根 `Card` 设置 `ref={setNodeRef}`、`data-testid`、class `group relative`，style 为 `{ transform: CSS.Transform.toString(transform), transition }`；`isDragging` 时 `opacity-40`。
- `CardHeader` 为标题行，包含一个 `Button variant="ghost" size="icon-sm"`，其 `aria-label={`拖拽${setting.name}排序`}`，图标 `GripVertical`，并仅在此按钮展开 `{...attributes} {...listeners}`；按钮样式 `cursor-grab active:cursor-grabbing`。
- 标题 `Input aria-label="设定名称"`，`value={name}`，onChange 更新草稿，onFocus 设 `focused='name'`，onBlur 同时清 focus 并 `saveName()`。
- 正文 `Textarea aria-label="设定内容"`，`value={content}`，class `min-h-32 resize-none border-transparent bg-transparent px-0 shadow-none focus-visible:border-input`，onFocus/onBlur 与名称一致。
- 删除按钮位于右上角，`aria-label={`删除${setting.name}`}`，图标 `Trash2`，class 包含 `opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100`。
- 点击删除只调用 `onDelete(setting)`，不直接删除 Store。

- [ ] **Step 5: 运行卡片测试**

Run: `pnpm --filter @dreamloom/web exec vitest run test/worldview-card.test.tsx`

Expected: PASS，包括正文移动超过 6px 不触发 `onDragStart`、手柄可以触发拖拽的断言。测试通过 `DndContext onDragStart={onDragStart}` spy 观察行为，不依赖浏览器原生 `dragstart` 事件。

- [ ] **Step 6: 提交**

```bash
git add apps/web/package.json pnpm-lock.yaml apps/web/src/components/WorldSettingCard.tsx apps/web/test/worldview-card.test.tsx
git commit -m "feat(web): add inline worldview cards"
```

---

### Task 3: dnd-kit 网格与页面接入

**Files:**
- Create: `apps/web/src/components/WorldSettingCardGrid.tsx`
- Modify: `apps/web/src/views/WorldviewView.tsx`
- Modify: `apps/web/test/worldview-view.test.tsx`

**Interfaces:**
- Consumes: Task 1 `moveWorldSettingTo`；Task 2 `WorldSettingCard`。
- Produces: `WorldSettingCardGrid({ settings, onReorder, onChange, onDelete })`；`onReorder(activeId: string, overId: string): void`。

- [ ] **Step 1: 改写页面测试以覆盖新交互**

保留空态、新建、模板、删除确认测试；把旧 Sheet 编辑测试改为卡片直接编辑，把旧“上移/下移”测试改为拖拽重排。关键断言：

```tsx
test('inline edit and dnd reorder persist without replacing content', async () => {
  const { runtime } = renderWithRuntime(<WorldviewView />)
  act(() => {
    runtime.entityStore.upsertWorldSetting(seed('world_a', '设定 A', 0))
    runtime.entityStore.upsertWorldSetting(seed('world_b', '设定 B', 1))
    runtime.entityStore.upsertWorldSetting(seed('world_c', '设定 C', 2))
  })
  const title = await screen.findByDisplayValue('设定 A')
  fireEvent.change(title, { target: { value: '设定 A 改' } })
  fireEvent.blur(title)
  await waitFor(() => expect(runtime.entityStore.getWorldSetting('world_a')?.name).toBe('设定 A 改'))

  const handle = screen.getByRole('button', { name: '拖拽设定 A 改排序' })
  fireEvent.keyDown(handle, { key: ' ', code: 'Space' })
  fireEvent.keyDown(handle, { key: 'ArrowDown', code: 'ArrowDown' })
  fireEvent.keyDown(handle, { key: ' ', code: 'Space' })
  await waitFor(() => {
    expect(runtime.entityStore.getWorldSetting('world_a')?.sortOrder).toBe(1)
    expect(runtime.entityStore.getWorldSetting('world_b')?.sortOrder).toBe(0)
    expect(runtime.entityStore.getWorldSetting('world_c')?.sortOrder).toBe(2)
  })
  expect(runtime.entityStore.getWorldSetting('world_a')?.content).toBe('设定 A内容')
  expect(screen.queryByRole('button', { name: '上移' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '下移' })).not.toBeInTheDocument()
})
```

为卡片设置确定的 `data-testid` 和 jsdom 矩形，保证 KeyboardSensor 能找到目标：将 `world_a/world_b/world_c` 的 `getBoundingClientRect` 分别模拟为 `(0,0)`、`(320,0)`、`(640,0)`，宽高均为 `280×240`，其余元素返回零矩形；测试结束恢复原型方法。拖拽排序正确性同时由 Task 1 的 `moveWorldSettingTo` 纯函数测试和 Task 4 的真实指针拖拽覆盖。删除测试改用 `删除已有设定` 图标名称，确认取消后仍存在、确认后消失。

- [ ] **Step 2: 确认 RED**

Run: `pnpm --filter @dreamloom/web exec vitest run test/worldview-view.test.tsx`

Expected: FAIL，旧页面没有内联输入和 dnd-kit 手柄。

- [ ] **Step 3: 实现 WorldSettingCardGrid**

使用以下确切结构：

```tsx
import { useState } from 'react'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { DragOverlay } from '@dnd-kit/core'
import type { WorldSetting } from '@dreamloom/script-core'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { WorldSettingCard } from './WorldSettingCard.js'

export function WorldSettingCardGrid({ settings, onReorder, onChange, onDelete }: {
  settings: readonly WorldSetting[]
  onReorder(activeId: string, overId: string): void
  onChange(setting: WorldSetting): void
  onDelete(setting: WorldSetting): void
}) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const start = ({ active }: DragStartEvent) => setActiveId(String(active.id))
  const end = ({ active, over }: DragEndEvent) => {
    setActiveId(null)
    if (over && active.id !== over.id) onReorder(String(active.id), String(over.id))
  }
  const active = settings.find((item) => item.id === activeId)
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={start} onDragEnd={end} onDragCancel={() => setActiveId(null)}>
      <SortableContext items={settings.map((item) => item.id)} strategy={rectSortingStrategy}>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
          {settings.map((setting) => <WorldSettingCard key={setting.id} setting={setting} onChange={onChange} onDelete={onDelete} />)}
        </div>
      </SortableContext>
      <DragOverlay>
        {active ? <Card className="shadow-xl"><CardHeader><CardTitle>{active.name}</CardTitle></CardHeader><CardContent>{active.content}</CardContent></Card> : null}
      </DragOverlay>
    </DndContext>
  )
}
```

- [ ] **Step 4: 接入 WorldviewView**

- 删除 `ArrowUp/ArrowDown`、`moveWorldSetting` 和旧 `move()`。
- 用 `WorldSettingCardGrid` 替换旧 `settings.map(Card)`，grid 放在现有条目 section。
- `onReorder` 调用：

```ts
const reorder = (activeId: string, overId: string) => {
  const previous = entityStore.getWorldSettings()
  const next = moveWorldSettingTo(previous, activeId, overId)
  for (const setting of next) {
    const prior = previous.find((item) => item.id === setting.id)
    if (prior?.sortOrder !== setting.sortOrder) entityStore.upsertWorldSetting(setting)
  }
}
```

- `onChange` 直接 `entityStore.upsertWorldSetting(setting)`。
- `onDelete` 仍 `setDeleting(setting)`，AlertDialog 保持不变。
- `WorldSettingEditSheet` 只在 `editor.open` 且 `editor.setting === undefined` 的新建流程使用；删除已有条目的 `setEditor({ open: true, setting })` 路径及 `editor.setting` 状态，简化为 `const [createOpen, setCreateOpen] = useState(false)`。

- [ ] **Step 5: 运行页面与模型回归**

Run: `pnpm --filter @dreamloom/web exec vitest run test/worldview-view.test.tsx test/worldview-card.test.tsx test/worldview-model.test.ts`

Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add apps/web/src/components/WorldSettingCardGrid.tsx apps/web/src/views/WorldviewView.tsx apps/web/test/worldview-view.test.tsx
git commit -m "feat(web): add sortable worldview grid"
```

---

### Task 4: 全量验证与真实拖拽验收

**Files:**
- Modify only for verified regressions: the owning files from Tasks 1–3.
- Include docs: `docs/superpowers/specs/2026-10-26-worldview-card-editor-design.md`, `docs/superpowers/plans/2026-10-26-worldview-card-editor.md`.

**Interfaces:**
- Consumes: 完整卡片编辑器。
- Produces: 可交付功能及验证证据，不新增报告文件。

- [ ] **Step 1: 运行 Web 聚焦测试**

```bash
pnpm --filter @dreamloom/web exec vitest run \
  test/worldview-model.test.ts \
  test/worldview-card.test.tsx \
  test/worldview-view.test.tsx \
  src/App.test.tsx \
  src/router.test.ts \
  test/router.test.ts
```

Expected: 全部 PASS，无 skipped 世界观用例。

- [ ] **Step 2: 运行项目标准检查**

```bash
pnpm --filter @dreamloom/script-core build
pnpm lint
pnpm build
pnpm test
```

Expected: 全部退出码 0。先构建 Core 以刷新本地包声明；不得跳过失败或缩小套件。

- [ ] **Step 3: 启动应用并检查卡片直接编辑**

Run: `pnpm dev`

在内置浏览器创建临时剧本并进入世界观：

1. 应用短剧模板，确认出现响应式卡片网格。
2. 直接修改第一张卡片的标题和正文，点击其他区域使其失焦。
3. 刷新页面，确认标题、正文保持。
4. 输入空白标题并失焦，确认恢复最近有效标题。
5. 点击新建设定并取消，确认没有新增条目。

- [ ] **Step 4: 验证 dnd-kit 拖拽与动画**

1. 使用标题行 `GripVertical` 将第一张卡拖到第三张卡位置，观察拖动预览、目标过渡和落点。
2. 再拖到网格另一行/另一列，确认不是只支持上下按钮式移动。
3. 刷新页面，确认卡片顺序保持。
4. 尝试从正文拖选文字，确认不会启动拖拽。
5. 使用手柄键盘排序一次，确认同样更新顺序。

- [ ] **Step 5: 验证删除与清理**

1. 未 hover 时确认删除图标弱化/隐藏；hover 和键盘聚焦时显示。
2. 点击 `Trash2`，先取消并确认条目仍在。
3. 再次删除并确认，条目消失且导航计数同步。
4. 关闭仅本任务启动的 dev 进程，删除本任务生成的临时 `apps/server/data/app.db*` 文件；不要删除已有用户数据。

- [ ] **Step 6: 最终差异检查与提交**

```bash
git diff --check
git status --short
git add docs/superpowers/specs/2026-10-26-worldview-card-editor-design.md docs/superpowers/plans/2026-10-26-worldview-card-editor.md
git commit -m "docs: add worldview card editor design"
```

Expected: 只有预期功能/文档改动；没有临时测试数据或冲突标记。若验证修复未提交，按实际文件单独提交 `fix(web): polish worldview card editing`，不要使用宽泛 `git add apps packages`。
