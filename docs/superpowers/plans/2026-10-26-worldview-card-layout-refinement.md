# 世界观卡片布局与编辑样式调整 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将世界观卡片改为桌面两列、名称只读、标题行隐形拖拽手柄和无边框正文编辑，并将新建简化为只填名称。

**Architecture:** 保留现有 EntityStore、DndContext 与 WorldviewView 数据流，仅调整 WorldSettingCard/Grid 的表现与 WorldSettingEditSheet 的新建输入。用组件测试锁定交互，再做真实浏览器验收。

**Tech Stack:** React 19、TypeScript、Tailwind v4、dnd-kit、Base UI/shadcn、Vitest、Testing Library。

## Global Constraints

- 设计依据：`docs/superpowers/specs/2026-10-26-worldview-card-layout-refinement-design.md`。
- 桌面 `md:grid-cols-2`，窄屏 `grid-cols-1`。
- 名称只读；整个 CardHeader 是手柄，不显示 GripVertical。
- Textarea 无边框、背景、阴影或传统输入框外观；失焦保存，未变不写。
- 新建只有名称，创建 `content: ''`；取消不写。
- 删除保留 Trash2 hover/focus 和 AlertDialog 二次确认。
- 不改 DTO、Server、Agent、数据库或持久化通道，不新增依赖。
- 执行时使用独立 worktree；测试先行，提交只包含本计划相关文件。

---

### Task 1: 两列网格与只读卡片

**Files:**
- Modify: `apps/web/src/components/WorldSettingCard.tsx`
- Modify: `apps/web/src/components/WorldSettingCardGrid.tsx`
- Test: `apps/web/test/worldview-card.test.tsx`

**Interfaces:**
- Consumes: 现有 `WorldSettingCard({ setting, onChange, onDelete })`。
- Produces: 相同的组件 props；`onChange` 仅在正文变化时接收 `{ ...setting, content }`。

- [ ] **Step 1: 改写失败测试**

在 `worldview-card.test.tsx` 中保留 dnd-kit 行为测试，但改为以下契约：

```tsx
test('read-only title, invisible header handle and plain textarea styling', () => {
  renderCard()
  expect(screen.getByText('核心规则')).toBeInTheDocument()
  expect(screen.queryByDisplayValue('核心规则')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('拖拽核心冲突排序')).not.toBeInTheDocument()
  const content = screen.getByLabelText('设定内容')
  expect(content).toHaveClass('border-0', 'bg-transparent', 'shadow-none')
  const header = screen.getByText('核心规则').closest('[data-slot="card-header"]')!
  expect(header).toHaveClass('cursor-grab')
})

test('content saves on blur and metadata stays unchanged', () => {
  const { onChange } = renderCard()
  const content = screen.getByLabelText('设定内容')
  fireEvent.change(content, { target: { value: '新的正文' } })
  fireEvent.blur(content)
  expect(onChange).toHaveBeenCalledWith({ ...setting, content: '新的正文' })
})
```

删除旧的名称编辑、空白标题恢复测试。保留正文不启动拖拽、删除按钮和未变不写测试。删除按钮应通过 `onPointerDown` 停止传播，添加对应 onDragStart 不触发断言。

- [ ] **Step 2: 确认 RED**

Run: `corepack pnpm --filter @dreamloom/web exec vitest run test/worldview-card.test.tsx`

Expected: FAIL，当前仍有名称 Input、GripVertical 和不同样式。

- [ ] **Step 3: 实现卡片与两列网格**

`WorldSettingCardGrid` 使用：

```tsx
<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
```

`WorldSettingCard` 删除 Input、名称 state/focused/saveName 和 GripVertical。保留 content state，并用：

```tsx
const [contentFocused, setContentFocused] = useState(false)
useEffect(() => {
  if (!contentFocused) setContent(setting.content)
}, [setting.content, contentFocused])
const saveContent = () => {
  if (content !== setting.content) onChange({ ...setting, content })
}
```

CardHeader 直接展开 `{...attributes} {...listeners}`，class 包含 `cursor-grab active:cursor-grabbing`；标题用 `<CardTitle>{setting.name}</CardTitle>`。删除按钮增加 `onPointerDown={(event) => event.stopPropagation()}`。Textarea 使用：

```tsx
<Textarea
  aria-label="设定内容"
  value={content}
  placeholder="补充这个世界观设定…"
  className="min-h-32 resize-none border-0 bg-transparent px-0 text-muted-foreground shadow-none outline-none focus-visible:border-0 focus-visible:ring-0"
  onChange={(event) => setContent(event.target.value)}
  onFocus={() => setContentFocused(true)}
  onBlur={() => { setContentFocused(false); saveContent() }}
/>
```

- [ ] **Step 4: 确认 GREEN**

Run: `corepack pnpm --filter @dreamloom/web exec vitest run test/worldview-card.test.tsx`

Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add apps/web/src/components/WorldSettingCard.tsx apps/web/src/components/WorldSettingCardGrid.tsx apps/web/test/worldview-card.test.tsx
git commit -m "feat(web): simplify worldview card presentation"
```

---

### Task 2: 名称-only 新建与页面回归

**Files:**
- Modify: `apps/web/src/components/WorldSettingEditSheet.tsx`
- Modify: `apps/web/src/views/WorldviewView.tsx`
- Test: `apps/web/test/worldview-view.test.tsx`

**Interfaces:**
- Consumes: Task 1 卡片。
- Produces: `WorldSettingEditSheet({ open, onOpenChange })`，创建空正文设定。

- [ ] **Step 1: 改写新建与页面测试**

保留空态、模板、键盘重排和删除测试，将新建断言改为：

```tsx
test('create asks only for a name and creates an empty-content card', async () => {
  const { runtime } = renderWithRuntime(<WorldviewView />)
  fireEvent.click(screen.getByRole('button', { name: '新建设定' }))
  const sheet = await screen.findByTestId('world-setting-edit-sheet')
  expect(within(sheet).getByLabelText('设定名称')).toBeInTheDocument()
  expect(within(sheet).queryByLabelText('设定内容')).not.toBeInTheDocument()
  fireEvent.change(within(sheet).getByLabelText('设定名称'), { target: { value: '  核心规则  ' } })
  fireEvent.click(within(sheet).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(runtime.entityStore.getWorldSettings()).toHaveLength(1))
  expect(runtime.entityStore.getWorldSettings()[0]).toMatchObject({ name: '核心规则', content: '', sortOrder: 0 })
})
```

- [ ] **Step 2: 确认 RED**

Run: `corepack pnpm --filter @dreamloom/web exec vitest run test/worldview-view.test.tsx`

Expected: FAIL，当前 Sheet 仍包含正文。

- [ ] **Step 3: 简化 Sheet 和调用**

`WorldSettingEditSheet` 删除 `setting` prop、content state、Textarea 和编辑分支；只保留 name。保存：

```ts
const next: WorldSetting = {
  id: createId('world'),
  name: name.trim(),
  content: '',
  sortOrder: entityStore.getWorldSettings().reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
  createdAt: Date.now(),
}
entityStore.upsertWorldSetting(next)
onOpenChange(false)
```

`WorldviewView` 调用改为：

```tsx
<WorldSettingEditSheet open={createOpen} onOpenChange={setCreateOpen} />
```

- [ ] **Step 4: 运行页面和卡片回归**

Run: `corepack pnpm --filter @dreamloom/web exec vitest run test/worldview-view.test.tsx test/worldview-card.test.tsx test/worldview-model.test.ts`

Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add apps/web/src/components/WorldSettingEditSheet.tsx apps/web/src/views/WorldviewView.tsx apps/web/test/worldview-view.test.tsx
git commit -m "feat(web): create worldview entries by name"
```

---

### Task 3: 全量与浏览器验收

**Files:**
- Include docs: `docs/superpowers/specs/2026-10-26-worldview-card-layout-refinement-design.md`, `docs/superpowers/plans/2026-10-26-worldview-card-layout-refinement.md`
- Modify only for verified regressions: owning files from Tasks 1–2.

- [ ] **Step 1: 运行标准检查**

```bash
corepack pnpm --filter @dreamloom/script-core build
corepack pnpm lint
corepack pnpm build
corepack pnpm test
```

Expected: 全部退出码 0。

- [ ] **Step 2: 浏览器验收**

在隔离 dev 环境创建临时剧本并应用短剧模板：

1. 桌面每行 2 列、窄屏 1 列；名称是标题，无名称输入框和 GripVertical。
2. 正文无输入框边框/背景/阴影；新建 Sheet 只有名称，创建后卡片正文为空。
3. 在卡片正文补充内容，失焦并刷新后保持。
4. 从标题行拖拽跨行/列排序，键盘排序仍可用，刷新后顺序保持。
5. 删除按钮 hover/focus 显示，取消不删除，确认后删除且计数更新。
6. 停止本任务启动的进程，只清理本 worktree 生成的测试数据。

- [ ] **Step 3: 文档提交与差异检查**

```bash
git diff --check
git status --short
git add docs/superpowers/specs/2026-10-26-worldview-card-layout-refinement-design.md docs/superpowers/plans/2026-10-26-worldview-card-layout-refinement.md
git commit -m "docs: add worldview card layout refinement"
```

Expected: 无临时配置、测试数据库或冲突标记。
