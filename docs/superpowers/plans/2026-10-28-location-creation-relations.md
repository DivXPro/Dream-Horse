# 场地新建与关系编辑调整 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 场地通过现有新建抽屉填写名称和描述后保存，新建时不显示分组，场地编辑不再显示关系区块。

**Architecture:** `LocationsView` 复用 `PropsView`/`CharactersView` 的 `creating` 状态和 `EntityEditDrawer isNew` 数据流。`EntityEditDrawer` 继续统一管理表单与保存，仅以 `isNew` 和 `kind` 控制分组、关系区块的显示，不改变数据模型。

**Tech Stack:** React 19、TypeScript、Base UI、Vitest、Testing Library、pnpm workspace。

## Global Constraints

- 新建抽屉只显示场地名称和场地描述；编辑已有场地时保留分组。
- 保存前不得写入场地；关闭或取消新建不得产生记录。
- 关系区块仅对角色显示；不删除已有场地关系数据。
- 使用现有组件和测试工具，不新增依赖。

---

### Task 1: 场地新建改为抽屉表单

**Files:**
- Create: `apps/web/src/views/LocationsView.test.tsx`
- Modify: `apps/web/src/views/LocationsView.tsx:45-48,154-161,184-244`

**Interfaces:**
- Consumes: `createTestRuntime()`、`AppRuntimeContext`、`EntityEditDrawer({ kind: 'location', isNew: true, open, onOpenChange })`。
- Produces: `LocationsView` 的新建按钮只打开抽屉；抽屉保存仍通过既有 `upsertLocation` 写入。

- [ ] **Step 1: 写失败测试，覆盖保存创建与取消创建**

```tsx
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { AppRuntimeContext } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import { LocationsView } from './LocationsView.js'

function renderLocations() {
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><LocationsView /></AppRuntimeContext.Provider>)
  return runtime
}

test('新建场地保存后才写入名称和描述', () => {
  const runtime = renderLocations()
  const initialCount = runtime.entityStore.getLocations().length
  fireEvent.click(screen.getByRole('button', { name: '新建场地' }))
  expect(runtime.entityStore.getLocations()).toHaveLength(initialCount)
  expect(screen.getByText('新建场地', { selector: '[data-slot="sheet-title"]' })).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('场地名称'), { target: { value: '雨夜码头' } })
  fireEvent.change(screen.getByLabelText('场地描述'), { target: { value: '靠海的旧码头' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  const created = runtime.entityStore.getLocations().find((location) => location.name === '雨夜码头')
  expect(created?.description).toBe('靠海的旧码头')
  expect(runtime.entityStore.getLocations()).toHaveLength(initialCount + 1)
})

test('关闭新建场地抽屉不会创建记录', () => {
  const runtime = renderLocations()
  const initialCount = runtime.entityStore.getLocations().length
  fireEvent.click(screen.getByRole('button', { name: '新建场地' }))
  fireEvent.click(screen.getByRole('button', { name: '关闭' }))
  expect(runtime.entityStore.getLocations()).toHaveLength(initialCount)
})
```

- [ ] **Step 2: 运行测试并确认因旧行为失败**

Run: `npx vitest run apps/web/src/views/LocationsView.test.tsx`
Expected: FAIL；点击后没有新建抽屉，并且旧实现立即增加一条“未命名场地”。

- [ ] **Step 3: 最小实现新建状态与抽屉**

在 `LocationsView` 中增加 `creating` 状态，让 `createLocation` 只设置状态，并复用现有抽屉：

```tsx
const [creating, setCreating] = useState(false)

const createLocation = () => {
  setCreating(true)
  setEditingId(null)
}

const handleDrawerClose = () => {
  setEditingId(null)
  setCreating(false)
}
```

在现有编辑抽屉后渲染：

```tsx
{creating && (
  <EntityEditDrawer
    kind="location"
    isNew
    open
    onOpenChange={(open) => {
      if (!open) handleDrawerClose()
    }}
  />
)}
```

同时让已有编辑抽屉的关闭回调调用 `handleDrawerClose`。

- [ ] **Step 4: 运行测试确认新建行为通过**

Run: `npx vitest run apps/web/src/views/LocationsView.test.tsx`
Expected: PASS，创建与取消行为通过。

### Task 2: 新建隐藏分组，场地移除关系编辑

**Files:**
- Modify: `apps/web/src/components/EntityEditDrawer.tsx:454-466,556-621`
- Test: `apps/web/src/views/LocationsView.test.tsx`

**Interfaces:**
- Consumes: `EntityEditDrawer` 已有的 `kind` 与 `isNew` 属性。
- Produces: 分组显示条件为 `config.hasGroup && !isNew`；关系区块显示条件为 `kind === 'character'`。

- [ ] **Step 1: 增加新建分组、场地编辑与角色关系回归断言**

```tsx
import { EntityEditDrawer } from '../components/EntityEditDrawer.js'

test('新建场地不显示分组', () => {
  renderLocations()
  fireEvent.click(screen.getByRole('button', { name: '新建场地' }))
  expect(screen.queryByLabelText('场地分组')).not.toBeInTheDocument()
})

test('已有场地保留分组但不显示关系，角色保留关系', () => {
  const runtime = createTestRuntime()
  const location = runtime.entityStore.getLocations()[0]!
  const character = runtime.entityStore.getCharacters()[0]!
  const view = render(
    <AppRuntimeContext.Provider value={runtime}>
      <EntityEditDrawer kind="location" entityId={location.id} open onOpenChange={() => {}} />
    </AppRuntimeContext.Provider>,
  )
  expect(screen.getByLabelText('场地分组')).toBeInTheDocument()
  expect(screen.queryByText('关系', { selector: '[data-slot="card-title"]' })).not.toBeInTheDocument()
  view.unmount()
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <EntityEditDrawer kind="character" entityId={character.id} open onOpenChange={() => {}} />
    </AppRuntimeContext.Provider>,
  )
  expect(screen.getByText('关系', { selector: '[data-slot="card-title"]' })).toBeInTheDocument()
})
```

- [ ] **Step 2: 运行测试并确认显示条件断言失败**

Run: `npx vitest run apps/web/src/views/LocationsView.test.tsx`
Expected: FAIL；场地编辑仍显示“关系”卡片，新建仍显示“场地分组”。

- [ ] **Step 3: 最小修改两个显示条件**

```tsx
{config.hasGroup && !isNew && (
  // 保留现有分组字段 JSX
)}

{kind === 'character' && (
  // 保留现有关系卡片 JSX
)}
```

- [ ] **Step 4: 运行目标测试并确认全部通过**

Run: `npx vitest run apps/web/src/views/LocationsView.test.tsx`
Expected: PASS，所有新建、取消、分组与关系断言通过。

- [ ] **Step 5: 运行 Web 回归测试与类型检查**

Run: `pnpm --filter @dreamloom/web test && pnpm --filter @dreamloom/web lint`
Expected: 全部测试通过，TypeScript 无错误。
