import { ArrowUpRight, BookOpenText, Plus, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { WorkspaceSummary } from '../workspaces/api.js'

type PortalViewProps = {
  mode: 'overview' | 'scripts'
  workspaces: WorkspaceSummary[]
  loading: boolean
  error: string | null
  onOpenWorkspace: (workspaceId: string) => void
  onNewScript: () => void
  onRetry: () => void
}

function formatCreatedAt(createdAt: number): string {
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(createdAt)
}

export function PortalView({
  mode,
  workspaces,
  loading,
  error,
  onOpenWorkspace,
  onNewScript,
  onRetry,
}: PortalViewProps) {
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => {
    const value = query.trim().toLocaleLowerCase()
    if (!value) return workspaces
    return workspaces.filter((workspace) => workspace.name.toLocaleLowerCase().includes(value))
  }, [query, workspaces])
  const scripts = mode === 'overview' ? workspaces.slice(0, 5) : filtered

  return (
    <div className="min-h-full overflow-auto">
      <div className="mx-auto w-full max-w-5xl px-6 py-9 sm:px-10">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">
              {mode === 'overview' ? 'DREAMLOOM PORTAL' : '作品库'}
            </p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight">
              {mode === 'overview' ? '创作空间' : '所有剧本'}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {mode === 'overview'
                ? '选择创作工具，或继续最近打开的剧本。'
                : '每部剧本独立管理自己的剧集、人物、场地与制片资料。'}
            </p>
          </div>
          <Button onClick={onNewScript}>
            <Plus data-icon="inline-start" /> 新建剧本
          </Button>
        </div>

        {mode === 'overview' && (
          <section aria-labelledby="portal-tools-heading" className="mb-10">
            <h2 id="portal-tools-heading" className="mb-3 text-sm font-semibold">
              创作工具
            </h2>
            <button
              type="button"
              onClick={() => onOpenWorkspace(workspaces[0]?.id ?? '')}
              disabled={workspaces.length === 0}
              className="flex w-full max-w-xl items-center gap-4 rounded-xl border bg-card p-4 text-left transition-colors hover:bg-muted/60 disabled:cursor-default disabled:hover:bg-card"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-muted">
                <BookOpenText className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">剧本创作</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  写作、分镜、人物、场地与制片
                </span>
              </span>
              <ArrowUpRight className="size-4 text-muted-foreground" />
            </button>
          </section>
        )}

        <section aria-labelledby="portal-scripts-heading">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="portal-scripts-heading" className="text-sm font-semibold">
              {mode === 'overview' ? '最近剧本' : '剧本'}
            </h2>
            {mode === 'overview' ? (
              <Button variant="ghost" size="sm" onClick={() => (location.hash = '#/portal/scripts')}>
                查看全部
                <ArrowUpRight data-icon="inline-end" />
              </Button>
            ) : (
              <div className="relative w-64 max-w-[48vw]">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索剧本"
                  className="pl-8"
                  aria-label="搜索剧本"
                />
              </div>
            )}
          </div>

          {error ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
              <p className="text-sm text-destructive">{error}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
                重试
              </Button>
            </div>
          ) : loading ? (
            <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
              正在加载剧本…
            </div>
          ) : scripts.length === 0 ? (
            <div className="rounded-xl border border-dashed bg-card/50 px-5 py-12 text-center">
              <BookOpenText className="mx-auto size-6 text-muted-foreground" />
              <p className="mt-3 text-sm font-medium">
                {query ? '没有匹配的剧本' : '还没有剧本'}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {query ? '换一个名称试试。' : '新建一部剧本，开始你的创作。'}
              </p>
              {!query && (
                <Button className="mt-4" onClick={onNewScript}>
                  <Plus data-icon="inline-start" /> 新建剧本
                </Button>
              )}
            </div>
          ) : (
            <div className="divide-y rounded-xl border bg-card px-4">
              {scripts.map((workspace) => (
                <button
                  type="button"
                  key={workspace.id}
                  onClick={() => onOpenWorkspace(workspace.id)}
                  className="flex w-full items-center gap-3 py-3 text-left"
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-muted-foreground">
                    剧
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{workspace.name}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      创建于 {formatCreatedAt(workspace.createdAt)}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground">打开</span>
                  <ArrowUpRight className="size-4 text-muted-foreground" />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
