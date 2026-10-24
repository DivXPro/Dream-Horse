import { ArrowLeft, ArrowUpRight, Box, BookOpenText, Images, Plus, Search, Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { WorkspaceSummary } from '../workspaces/api.js'

type PortalViewProps = {
  mode: 'scripts' | 'media' | 'scenes3d'
  workspaces: WorkspaceSummary[]
  loading: boolean
  error: string | null
  onOpenWorkspace: (workspaceId: string) => void
  onNewScript: () => void
  onBackToScripts: () => void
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
  onBackToScripts,
  onRetry,
}: PortalViewProps) {
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => {
    const value = query.trim().toLocaleLowerCase()
    if (!value) return workspaces
    return workspaces.filter((workspace) => workspace.name.toLocaleLowerCase().includes(value))
  }, [query, workspaces])
  const scripts = filtered

  return (
    <div className="min-h-full overflow-auto">
      <div className="mx-auto w-full max-w-5xl px-6 py-9 sm:px-10">
        {mode === 'scripts' ? (
          <div className="mb-8 flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">DREAMLOOM</p>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight">所有剧本</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                每部剧本独立管理自己的剧集、人物、场地与制片资料。
              </p>
            </div>
            <Button onClick={onNewScript}>
              <Plus data-icon="inline-start" /> 新建剧本
            </Button>
          </div>
        ) : null}

        {mode === 'media' || mode === 'scenes3d' ? (
          <section className="relative flex min-h-[calc(100vh-4.5rem)] items-center justify-center overflow-hidden px-3 py-8 sm:px-8">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
              <div className="absolute top-[18%] left-1/2 size-[28rem] -translate-x-1/2 rounded-full bg-primary/[0.06] blur-3xl" />
              <div className="absolute right-[15%] bottom-[14%] size-56 rounded-full bg-primary/[0.04] blur-3xl" />
            </div>
            <div className="relative w-full max-w-3xl overflow-hidden rounded-3xl border bg-card/85 px-6 py-14 text-center shadow-sm backdrop-blur-sm sm:px-12 sm:py-20">
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent" />
              <div className="mx-auto flex size-16 items-center justify-center rounded-2xl border bg-background shadow-sm">
                {mode === 'media' ? (
                  <Images className="size-7 text-primary" />
                ) : (
                  <Box className="size-7 text-primary" />
                )}
              </div>
              <div className="mt-7 inline-flex items-center gap-2 rounded-full border bg-muted/60 px-3 py-1 text-[11px] font-medium tracking-[0.16em] text-muted-foreground uppercase">
                <Sparkles className="size-3.5 text-primary" /> Coming soon
              </div>
              <h1 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl">
                {mode === 'media' ? '媒体集即将上线' : '3D 场景即将上线'}
              </h1>
              <p className="mx-auto mt-4 max-w-lg text-sm leading-6 text-muted-foreground sm:text-base">
                {mode === 'media'
                  ? '图片、视频与音频素材的统一整理空间正在准备中，之后可以在这里管理创作所需的媒体资产。'
                  : '可复用的三维空间与场景搭建工具正在准备中，之后可以在这里规划布景并预览场景。'}
              </p>
              <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
                {(mode === 'media' ? ['图片', '视频', '音频'] : ['空间搭建', '场景资产', '预览']).map((item) => (
                  <span key={item} className="rounded-full border bg-background/70 px-3 py-1.5 text-xs text-muted-foreground">
                    {item}
                  </span>
                ))}
              </div>
              <Button variant="outline" className="mt-9" onClick={onBackToScripts}>
                <ArrowLeft data-icon="inline-start" /> 返回所有剧本
              </Button>
            </div>
          </section>
        ) : (
          <section aria-labelledby="portal-scripts-heading">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="portal-scripts-heading" className="text-sm font-semibold">所有剧本</h2>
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
            </div>

            {error ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-5">
                <p className="text-sm text-destructive">{error}</p>
                <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>重试</Button>
              </div>
            ) : loading ? (
              <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">正在加载剧本…</div>
            ) : scripts.length === 0 ? (
              <div className="rounded-xl border border-dashed bg-card/50 px-5 py-12 text-center">
                <BookOpenText className="mx-auto size-6 text-muted-foreground" />
                <p className="mt-3 text-sm font-medium">{query ? '没有匹配的剧本' : '还没有剧本'}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {query ? '换一个名称试试。' : '新建一部剧本，开始你的创作。'}
                </p>
                {!query && <Button className="mt-4" onClick={onNewScript}><Plus data-icon="inline-start" /> 新建剧本</Button>}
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
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-muted-foreground">剧</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{workspace.name}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">创建于 {formatCreatedAt(workspace.createdAt)}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">打开</span>
                    <ArrowUpRight className="size-4 text-muted-foreground" />
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
