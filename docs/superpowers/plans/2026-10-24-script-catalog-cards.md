# 剧本目录卡片与重命名 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将剧本目录改为书本式竖版卡片，并通过卡片菜单提供可持久化的重命名功能。

**Architecture:** 服务端在现有 workspace 路由中增加按 ID + 用户限制的 PATCH 更新。Web 端沿用 CreateScriptDialog 的弹窗模式，PortalView 管理重命名目标，AppShell 保持工作区列表单一状态源并按 ID 替换更新项。

**Tech Stack:** React 19、TypeScript、Base UI、Tailwind CSS、Fastify、Drizzle ORM、Vitest、Testing Library。

## Global Constraints

- 卡片约为 3:4 竖版比例，统一书脊/阴影/纸张质感；不增加封面上传、生成或随机配色。
- 菜单只增加“重命名”，不添加删除或复制。
- 名称 trim 后必须为 1–120 字；重命名保留 createdAt 和全部剧本数据。
- AppShell 是工作区列表的唯一状态源，PortalView 不维护第二份目录副本。
- 不新增依赖、表、列或迁移，不修改用户正在编辑的制片文件及纸张宽度修复。

---

### Task 1: 工作区重命名持久化接口

**Files:**
- Modify: `apps/server/src/routes/workspace.ts:60-88`
- Test: `apps/server/test/workspace-routes.test.ts`

**Interfaces:**
- Consumes: 现有 `workspaces` 表、`LOCAL_USER_ID`、`and` / `eq` Drizzle 条件。
- Produces: `PATCH /api/workspaces/:workspaceId`，输入 `{ name: string }`，输出 `WorkspaceSummary { id, name, createdAt }`。

- [ ] **Step 1: 写失败测试**

在 `apps/server/test/workspace-routes.test.ts` 添加：

```ts
test('PATCH /api/workspaces/:workspaceId renames and persists the workspace', async () => {
  const before = await app.inject({ method: 'GET', url: '/api/workspaces' })
  const createdAt = before.json().workspaces.find((item: { id: string }) => item.id === 'w1').createdAt
  const res = await app.inject({
    method: 'PATCH',
    url: '/api/workspaces/w1',
    payload: { name: '  雨夜便利店  ' },
  })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ id: 'w1', name: '雨夜便利店', createdAt })
  const after = await app.inject({ method: 'GET', url: '/api/workspaces' })
  expect(after.json().workspaces.find((item: { id: string }) => item.id === 'w1').name).toBe('雨夜便利店')
})

test('PATCH /api/workspaces/:workspaceId rejects invalid names', async () => {
  for (const name of ['', '   ', 'x'.repeat(121)]) {
    const res = await app.inject({ method: 'PATCH', url: '/api/workspaces/w1', payload: { name } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('BAD_REQUEST')
  }
})

test('PATCH /api/workspaces/:workspaceId returns 404 for an unknown workspace', async () => {
  const res = await app.inject({ method: 'PATCH', url: '/api/workspaces/unknown', payload: { name: '新名称' } })
  expect(res.statusCode).toBe(404)
})
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `cd apps/server && pnpm exec vitest run test/workspace-routes.test.ts`

Expected: PATCH 请求返回 404，因为路由尚不存在；已有测试保持通过。

- [ ] **Step 3: 实现 PATCH 路由**

在 `workspaceRoutes` 的 POST 创建路由之后加入：

```ts
app.patch('/api/workspaces/:workspaceId', async (request, reply) => {
  const { workspaceId } = request.params as { workspaceId: string }
  const body = request.body
  if (typeof body !== 'object' || body === null || !('name' in body)) {
    return badRequest(reply, 'name is required')
  }
  const name = (body as { name: unknown }).name
  if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 120) {
    return badRequest(reply, 'name must be between 1 and 120 characters')
  }
  const rows = await db
    .update(workspaces)
    .set({ name: name.trim() })
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.userId, LOCAL_USER_ID)))
    .returning({ id: workspaces.id, name: workspaces.name, createdAt: workspaces.createdAt })
  if (!rows[0]) return notFound(reply, 'workspace not found')
  return rows[0]
})
```

- [ ] **Step 4: 运行定向测试与 server 全量测试**

Run: `cd apps/server && pnpm exec vitest run test/workspace-routes.test.ts`

Expected: 全部通过。

Run: `cd apps/server && pnpm test && pnpm build`

Expected: server 全量测试及 TypeScript 检查通过。

- [ ] **Step 5: 提交**

```bash
git add apps/server/src/routes/workspace.ts apps/server/test/workspace-routes.test.ts
git commit -m "feat(server): add workspace rename route"
```

---

### Task 2: 书本卡片与重命名界面

**Files:**
- Create: `apps/web/src/components/RenameScriptDialog.tsx`
- Create: `apps/web/src/components/RenameScriptDialog.test.tsx`
- Create: `apps/web/src/components/AppShell.test.tsx`
- Create: `apps/web/src/views/PortalView.test.tsx`
- Create: `apps/web/src/workspaces/api.test.ts`
- Modify: `apps/web/src/workspaces/api.ts`
- Modify: `apps/web/src/views/PortalView.tsx`
- Modify: `apps/web/src/components/AppShell.tsx`

**Interfaces:**
- Consumes: Task 1 的 PATCH 路由；现有 `WorkspaceSummary`、DropdownMenu、Dialog 和 `onOpenWorkspace`。
- Produces: `renameWorkspace(id: string, name: string, fetchFn?: typeof fetch): Promise<WorkspaceSummary>`；`RenameScriptDialog`；`PortalViewProps.onWorkspaceRenamed(workspace)`。

- [ ] **Step 1: 写 API 和弹窗失败测试**

创建 `apps/web/src/workspaces/api.test.ts`：

```ts
import { expect, test, vi } from 'vitest'
import { renameWorkspace } from './api.js'

test('renameWorkspace sends PATCH and returns the updated summary', async () => {
  const workspace = { id: 'workspace 1', name: '新名称', createdAt: 7 }
  const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify(workspace), { status: 200 }))
  await expect(renameWorkspace('workspace 1', '新名称', fetchFn)).resolves.toEqual(workspace)
  expect(fetchFn).toHaveBeenCalledWith('/api/workspaces/workspace%201', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '新名称' }),
  })
})

test('renameWorkspace exposes the server error', async () => {
  const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: '名称无效' } }), { status: 400 }))
  await expect(renameWorkspace('w1', '', fetchFn)).rejects.toThrow('名称无效')
})
```

创建 `apps/web/src/components/RenameScriptDialog.test.tsx`：

```tsx
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { RenameScriptDialog } from './RenameScriptDialog.js'
import { renameWorkspace } from '../workspaces/api.js'

vi.mock('../workspaces/api.js', () => ({ renameWorkspace: vi.fn() }))
const workspace = { id: 'w1', name: '旧名称', createdAt: 1 }

test('prefills the name and saves a trimmed rename', async () => {
  vi.mocked(renameWorkspace).mockResolvedValue({ ...workspace, name: '新名称' })
  const onRenamed = vi.fn()
  const onOpenChange = vi.fn()
  render(<RenameScriptDialog workspace={workspace} onRenamed={onRenamed} onOpenChange={onOpenChange} />)
  const input = screen.getByLabelText('剧本名称')
  expect(input).toHaveValue('旧名称')
  fireEvent.change(input, { target: { value: '  新名称  ' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(renameWorkspace).toHaveBeenCalledWith('w1', '新名称'))
  expect(onRenamed).toHaveBeenCalledWith({ ...workspace, name: '新名称' })
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

test('keeps the dialog and original input after a failed rename', async () => {
  vi.mocked(renameWorkspace).mockRejectedValue(new Error('保存失败'))
  const onRenamed = vi.fn()
  render(<RenameScriptDialog workspace={workspace} onRenamed={onRenamed} onOpenChange={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('剧本名称'), { target: { value: '未保存名称' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('保存失败')
  expect(screen.getByLabelText('剧本名称')).toHaveValue('未保存名称')
  expect(onRenamed).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `cd apps/web && pnpm exec vitest run src/workspaces/api.test.ts src/components/RenameScriptDialog.test.tsx`

Expected: 模块或导出尚不存在，测试失败。

- [ ] **Step 3: 实现 Web API 和重命名弹窗**

在 `apps/web/src/workspaces/api.ts` 添加：

```ts
export async function renameWorkspace(
  id: string,
  name: string,
  fetchFn: typeof fetch = fetch,
): Promise<WorkspaceSummary> {
  const response = await fetchFn(apiUrl(`/workspaces/${encodeURIComponent(id)}`), {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
    throw new Error(body?.error?.message ?? '剧本重命名失败')
  }
  return (await response.json()) as WorkspaceSummary
}
```

创建 `apps/web/src/components/RenameScriptDialog.tsx`：

```tsx
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { renameWorkspace } from '../workspaces/api.js'
import type { WorkspaceSummary } from '../workspaces/api.js'

type RenameScriptDialogProps = {
  workspace: WorkspaceSummary | null
  onOpenChange: (open: boolean) => void
  onRenamed: (workspace: WorkspaceSummary) => void
}

export function RenameScriptDialog({ workspace, onOpenChange, onRenamed }: RenameScriptDialogProps) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setName(workspace?.name ?? '')
    setError(null)
    setSaving(false)
  }, [workspace])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!workspace) return
    const trimmed = name.trim()
    if (!trimmed) {
      setError('请填写剧本名称。')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const updated = await renameWorkspace(workspace.id, trimmed)
      onRenamed(updated)
      onOpenChange(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '剧本重命名失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={workspace !== null} onOpenChange={(nextOpen) => { if (!saving) onOpenChange(nextOpen) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>重命名剧本</DialogTitle>
          <DialogDescription>修改作品名称，剧本内容不受影响。</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="rename-script-name" className="text-sm font-medium">剧本名称</label>
            <Input id="rename-script-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} autoFocus />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>取消</Button>
            <Button type="submit" disabled={saving || !name.trim()}>{saving ? '保存中…' : '保存'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
```

- [ ] **Step 4: 运行 API 和弹窗测试**

Run: `cd apps/web && pnpm exec vitest run src/workspaces/api.test.ts src/components/RenameScriptDialog.test.tsx`

Expected: 全部通过。

- [ ] **Step 5: 写卡片交互失败测试**

创建 `apps/web/src/views/PortalView.test.tsx`：

```tsx
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { PortalView } from './PortalView.js'
import { renameWorkspace } from '../workspaces/api.js'

vi.mock('../workspaces/api.js', () => ({ renameWorkspace: vi.fn() }))
const workspaces = [{ id: 'w1', name: '暗河', createdAt: 1 }]

function renderPortal(onWorkspaceRenamed = vi.fn()) {
  const onOpenWorkspace = vi.fn()
  render(<PortalView mode="scripts" workspaces={workspaces} loading={false} error={null}
    onOpenWorkspace={onOpenWorkspace} onNewScript={vi.fn()} onBackToScripts={vi.fn()}
    onRetry={vi.fn()} onWorkspaceRenamed={onWorkspaceRenamed} />)
  return { onOpenWorkspace, onWorkspaceRenamed }
}

test('renders a book-card grid and opens a script only from the card body', async () => {
  const { onOpenWorkspace } = renderPortal()
  const grid = screen.getByRole('list', { name: '剧本卡片列表' })
  expect(grid).toHaveClass('grid', 'grid-cols-2')
  fireEvent.click(screen.getByRole('button', { name: '打开剧本 暗河' }))
  expect(onOpenWorkspace).toHaveBeenCalledWith('w1')
  fireEvent.click(screen.getByRole('button', { name: '剧本 暗河 操作' }))
  expect(await screen.findByRole('menuitem', { name: '重命名' })).toBeInTheDocument()
  expect(onOpenWorkspace).toHaveBeenCalledTimes(1)
})

test('renames through the card menu and reports the updated workspace', async () => {
  const updated = { ...workspaces[0], name: '新暗河' }
  vi.mocked(renameWorkspace).mockResolvedValue(updated)
  const { onWorkspaceRenamed } = renderPortal()
  fireEvent.click(screen.getByRole('button', { name: '剧本 暗河 操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
  expect(screen.getByLabelText('剧本名称')).toHaveValue('暗河')
  fireEvent.change(screen.getByLabelText('剧本名称'), { target: { value: '新暗河' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(onWorkspaceRenamed).toHaveBeenCalledWith(updated))
})
```

将 PortalView 测试的 Testing Library 导入改为 `import { fireEvent, render, screen, waitFor } from '@testing-library/react'`。创建 `apps/web/src/components/AppShell.test.tsx`，验证同一份目录状态同时驱动卡片和顶部选择器：

```tsx
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { AppShell } from './AppShell.js'
import { AppRuntimeContext } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import { listWorkspaces, renameWorkspace } from '../workspaces/api.js'

vi.mock('../workspaces/api.js', () => ({
  listWorkspaces: vi.fn(),
  renameWorkspace: vi.fn(),
  createWorkspace: vi.fn(),
}))
vi.mock('../agent/PiChat.js', () => ({ PiChat: () => null }))

const workspace = { id: 'workspace_dreamloom', name: '暗河', createdAt: 1 }
beforeEach(() => {
  location.hash = '#/scripts'
  vi.mocked(listWorkspaces).mockResolvedValue([workspace])
})

test('rename updates the catalog and the workspace selector from the same state', async () => {
  vi.mocked(renameWorkspace).mockResolvedValue({ ...workspace, name: '新暗河' })
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)
  fireEvent.click(await screen.findByRole('button', { name: '剧本 暗河 操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
  fireEvent.change(screen.getByLabelText('剧本名称'), { target: { value: '新暗河' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  fireEvent.click(await screen.findByRole('button', { name: '打开剧本 新暗河' }))
  expect(await screen.findByRole('button', { name: '新暗河' })).toBeInTheDocument()
})
```

- [ ] **Step 6: 运行卡片测试并确认失败**

Run: `cd apps/web && pnpm exec vitest run src/views/PortalView.test.tsx src/components/AppShell.test.tsx`

Expected: `onWorkspaceRenamed` prop、卡片网格和操作菜单尚不存在，测试失败。

- [ ] **Step 7: 实现书本卡片和状态同步**

`PortalViewProps` 增加 `onWorkspaceRenamed: (workspace: WorkspaceSummary) => void`，并从 props 解构。`PortalView` 增加 `const [renameTarget, setRenameTarget] = useState<WorkspaceSummary | null>(null)`。用以下网格替换当前 `divide-y` 列表；在文件末尾保留一个 `RenameScriptDialog`：

```tsx
<div role="list" aria-label="剧本卡片列表" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
  {scripts.map((workspace) => (
    <article key={workspace.id} role="listitem" className="relative aspect-[3/4] overflow-hidden rounded-l-sm rounded-r-lg border bg-gradient-to-br from-card to-muted shadow-md transition-transform hover:-translate-y-0.5 hover:shadow-lg">
      <button type="button" aria-label={`打开剧本 ${workspace.name}`} onClick={() => onOpenWorkspace(workspace.id)} className="flex h-full w-full flex-col p-5 text-left">
        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5 bg-primary/25" />
        <BookOpenText aria-hidden="true" className="size-6 text-muted-foreground" />
        <span className="my-auto line-clamp-3 text-lg font-semibold tracking-wide">{workspace.name}</span>
        <span className="text-xs text-muted-foreground">创建于 {formatCreatedAt(workspace.createdAt)}</span>
      </button>
      <div className="absolute top-2 right-2">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`剧本 ${workspace.name} 操作`}><MoreHorizontal /></Button>} />
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setRenameTarget(workspace)}>重命名</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </article>
  ))}
</div>

<RenameScriptDialog
  workspace={renameTarget}
  onOpenChange={(open) => { if (!open) setRenameTarget(null) }}
  onRenamed={onWorkspaceRenamed}
/>
```

为 `PortalView.tsx` 添加 `DropdownMenu`、`DropdownMenuContent`、`DropdownMenuItem`、`DropdownMenuTrigger`、`MoreHorizontal` 和 `RenameScriptDialog` 导入，移除不再使用的 `ArrowUpRight`。

在 `AppShell.tsx` 添加并传入以下回调；`currentWorkspace` 和顶部下拉会自动读取更新后的数组：

```tsx
const onWorkspaceRenamed = (updated: WorkspaceSummary) => {
  setWorkspaces((current) => current.map((item) => item.id === updated.id ? updated : item))
}
```

```tsx
<PortalView
  mode={route.name === 'media' ? 'media' : route.name === 'scenes3d' ? 'scenes3d' : 'scripts'}
  workspaces={workspaces}
  loading={catalogLoading}
  error={catalogError}
  onOpenWorkspace={openWorkspace}
  onNewScript={() => setCreateOpen(true)}
  onBackToScripts={() => navigate({ name: 'scripts' })}
  onRetry={() => void refreshWorkspaces()}
  onWorkspaceRenamed={onWorkspaceRenamed}
/>
```

- [ ] **Step 8: 运行定向测试和 Web 全量验证**

Run: `cd apps/web && pnpm exec vitest run src/workspaces/api.test.ts src/components/RenameScriptDialog.test.tsx src/views/PortalView.test.tsx src/components/AppShell.test.tsx`

Expected: 全部通过。

Run: `cd apps/web && pnpm test && pnpm build`

Expected: Web 全量测试和生产构建通过。另运行 `pnpm lint` 并记录结果；不得把与本任务无关的既有类型错误扩展为额外重构。

- [ ] **Step 9: 实际页面验收**

启动现有 server 与 Web，打开 `#/scripts`：确认卡片为竖版书本网格，窄屏两列、宽屏增加列数。点击卡片主体可打开；点击“⋯”只打开菜单。重命名为一个新名称，刷新后名称仍存在，顶部选择器同步；验证空名称、失败提示和搜索命中新名称。

- [ ] **Step 10: 提交**

```bash
git add apps/web/src/components/RenameScriptDialog.tsx apps/web/src/components/RenameScriptDialog.test.tsx apps/web/src/components/AppShell.test.tsx apps/web/src/views/PortalView.tsx apps/web/src/views/PortalView.test.tsx apps/web/src/components/AppShell.tsx apps/web/src/workspaces/api.ts apps/web/src/workspaces/api.test.ts
git commit -m "feat(web): add script book cards and rename dialog"
```
