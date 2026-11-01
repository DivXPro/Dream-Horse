# 工作台顶部导航合并 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将工作台顶部面包屑改为返回图标，并把剧本选择行与模块导航行合并为同一个两行 header。

**Architecture:** 继续由 `AppShell` 直接渲染顶部区域，不增加组件抽象。一个 `<header>` 包裹第一行剧本操作和第二行模块导航，仅在整个区域底部保留分隔线，路由和工作区数据流不变。

**Tech Stack:** React 19、TypeScript、Base UI、Tailwind CSS、Vitest、Testing Library。

## Global Constraints

- 保留上下两行布局，不新增独立 `WorkspaceHeader` 组件。
- 保留现有剧本切换、新建剧本、查看所有剧本及模块导航行为。
- 保留 `DropdownMenuGroup`，不得回退上一轮 MenuGroupContext 修复。
- 不修改用户正在编辑的制片相关文件。

---

### Task 1: 合并工作台 header 并替换面包屑

**Files:**
- Modify: `apps/web/src/components/AppShell.tsx:190-253`
- Test: `apps/web/src/App.test.tsx:40-61`

**Interfaces:**
- Consumes: 现有 `navigate({ name: 'scripts' })`、`currentWorkspace`、`moduleItems` 和 `DropdownMenuGroup`。
- Produces: 可访问名称为“返回所有剧本”的图标按钮；包含两行内容的单一 `<header>`；原有路由接口不变。

- [ ] **Step 1: 写失败测试**

在 `apps/web/src/App.test.tsx` 的顶部剧本选择器测试之后添加：

```tsx
test('顶部仅显示返回图标，点击回到剧本目录', async () => {
  render(<App />)
  expect(await screen.findByRole('button', { name: '选择剧本' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '所有剧本', exact: true })).not.toBeInTheDocument()
  expect(screen.queryByText('剧本创作')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: '返回所有剧本' }))
  expect(location.hash).toBe('#/scripts')
  expect(await screen.findByRole('heading', { name: '所有剧本' })).toBeInTheDocument()
})
```

- [ ] **Step 2: 运行测试并确认按预期失败**

Run: `cd apps/web && pnpm exec vitest run src/App.test.tsx`

Expected: 新测试因找不到“返回所有剧本”按钮而失败，其他测试通过。

- [ ] **Step 3: 最小实现**

在 `AppShell.tsx` 的 lucide 导入中加入 `ArrowLeft`。将原 `<header>…</header>` 和同级 `<nav>…</nav>` 改为：

```tsx
<header className="shrink-0 border-b border-border">
  <div className="flex h-12 items-center gap-2 px-3 sm:px-5">
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="返回所有剧本"
      onClick={() => navigate({ name: 'scripts' })}
    >
      <ArrowLeft />
    </Button>
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="outline" size="sm" className="ml-1 max-w-52 justify-between">
            <span className="truncate">{currentWorkspace?.name ?? '选择剧本'}</span>
            <ChevronDown data-icon="inline-end" />
          </Button>
        }
      />
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>切换剧本</DropdownMenuLabel>
          {workspaces.map((workspace) => (
            <DropdownMenuItem key={workspace.id} onClick={() => openWorkspace(workspace.id)}>
              <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
              {workspace.id === workspaceId && <Check className="size-4" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setCreateOpen(true)}>
          <Plus /> 新建剧本
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate({ name: 'scripts' })}>
          <FolderOpen /> 查看所有剧本
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <span className="ml-auto hidden truncate text-xs text-muted-foreground sm:block">
      {currentWorkspace ? `创建于 ${formatCreatedAt(currentWorkspace.createdAt)}` : ''}
    </span>
  </div>
  <nav
    aria-label="剧本模块导航"
    className="flex h-11 items-center gap-1 overflow-x-auto px-3 sm:px-5"
  >
    {moduleItems.map((item) => {
      const active =
        item.route.name === 'script'
          ? route.name === 'script' || route.name === 'storyboard'
          : route.name === item.route.name
      const Icon = item.icon
      return (
        <button
          key={item.route.name}
          type="button"
          aria-current={active ? 'page' : undefined}
          onClick={() => navigate(item.route as AppRoute)}
          className={cn(
            'relative flex h-full shrink-0 items-center gap-1.5 px-3 text-sm text-muted-foreground after:absolute after:right-3 after:bottom-0 after:left-3 after:h-0.5 after:rounded-full after:bg-transparent hover:text-foreground',
            active && 'font-medium text-foreground after:bg-foreground',
          )}
        >
          <Icon className="size-4" />
          {item.label}
          {item.count !== undefined && <span className="text-xs text-muted-foreground">{item.count}</span>}
        </button>
      )
    })}
  </nav>
</header>
```

删除原“所有剧本”文字按钮、`/` 和“剧本创作”三个面包屑节点。第一行不再带 `border-b`，第二行导航也不单独带 `border-b`，仅外层 header 保留底部分隔线。

- [ ] **Step 4: 运行定向测试并确认通过**

Run: `cd apps/web && pnpm exec vitest run src/App.test.tsx`

Expected: 9 个测试全部通过，包括顶部返回图标与剧本选择器测试。

- [ ] **Step 5: 全量验证**

Run: `cd apps/web && pnpm test`

Expected: 44 个测试文件、317 个测试全部通过。

Run: `cd apps/web && pnpm build`

Expected: Vite 构建成功。

在实际 `http://localhost:5174` 页面进入任一剑本，确认第一行只有返回图标、剧本选择器和创建时间；第二行仍为模块导航；两行之间没有分隔线，导航区域与正文之间保留一条分隔线。点击返回图标进入所有剧本，重新进入剧本后确认下拉菜单可正常打开。

另行运行 `pnpm lint` 时，只记录结果；当前仓库已有 `src/agent/context.ts`、`src/router.ts`、`src/views/ProductionView.test.tsx` 类型错误，不在本次布局任务中修改。
