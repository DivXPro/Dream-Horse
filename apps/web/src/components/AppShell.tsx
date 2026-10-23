import { useCallback, useEffect, useSyncExternalStore, useState } from 'react'
import {
  ArrowLeft,
  BookOpenText,
  Check,
  ChevronDown,
  Clapperboard,
  FolderOpen,
  House,
  MapPin,
  PenLine,
  Plus,
  Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { appConfig } from '../config.js'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { useHashRoute } from '../router.js'
import type { AppRoute } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { listWorkspaces } from '../workspaces/api.js'
import type { WorkspaceSummary } from '../workspaces/api.js'
import { ScriptView } from '../views/ScriptView.js'
import { CharactersView } from '../views/CharactersView.js'
import { LocationsView } from '../views/LocationsView.js'
import { ProductionView } from '../views/ProductionView.js'
import { PortalView } from '../views/PortalView.js'
import { CreateScriptDialog } from './CreateScriptDialog.js'
import { PiChat } from '../agent/PiChat.js'
import { Toaster } from './ui/sonner.js'
import { ThemeToggle } from './ThemeToggle.js'

const modules = [
  { route: { name: 'script' }, label: '写作', icon: PenLine },
  { route: { name: 'characters' }, label: '人物', icon: Users },
  { route: { name: 'locations' }, label: '场地', icon: MapPin },
  { route: { name: 'production' }, label: '制片', icon: Clapperboard },
] as const

function isWorkspaceRoute(name: string): boolean {
  return name === 'script' || name === 'storyboard' || name === 'characters' || name === 'locations' || name === 'production'
}

function formatCreatedAt(createdAt: number): string {
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(createdAt)
}

/** Portal owns the global sidebar; script features live in a horizontal workspace menu. */
export function AppShell() {
  const { route, navigate } = useHashRoute()
  const {
    entityStore,
    workspaceId = appConfig.workspaceId,
    selectWorkspace = () => {},
  } = useAppRuntime()
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const isPortal = route.name === 'portal' || route.name === 'portal-scripts'
  const currentWorkspace = workspaces.find((item) => item.id === workspaceId)

  const refreshWorkspaces = useCallback(async () => {
    setCatalogLoading(true)
    setCatalogError(null)
    try {
      setWorkspaces(await listWorkspaces())
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : '作品列表加载失败')
    } finally {
      setCatalogLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshWorkspaces()
  }, [refreshWorkspaces])

  const characterCount = useSyncExternalStore(
    entityStore.subscribe,
    () => entityStore.getCharacters().length,
  )
  const locationCount = useSyncExternalStore(
    entityStore.subscribe,
    () => entityStore.getLocations().length,
  )

  const openWorkspace = (id: string) => {
    if (!id) return
    selectWorkspace(id)
    navigate({ name: 'script' })
  }

  const onCreated = (workspace: WorkspaceSummary) => {
    setWorkspaces((current) => [workspace, ...current.filter((item) => item.id !== workspace.id)])
    selectWorkspace(workspace.id)
    navigate({ name: 'script' })
  }

  const moduleItems = modules.map((item) => ({
    ...item,
    count:
      item.route.name === 'characters'
        ? characterCount
        : item.route.name === 'locations'
          ? locationCount
          : undefined,
  }))

  return (
    <div className="flex h-screen bg-background text-foreground">
      <aside className="flex w-14 shrink-0 flex-col border-r border-border bg-sidebar px-1.5 py-3 sm:w-52 sm:px-2.5">
        <button
          type="button"
          onClick={() => navigate({ name: 'portal' })}
          className="mb-5 flex h-9 items-center gap-2 rounded-md px-2 text-left text-sm font-semibold hover:bg-sidebar-accent"
          aria-label="DreamLoom Portal"
        >
          <BookOpenText className="size-4 shrink-0" />
          <span className="hidden sm:inline">DreamLoom</span>
        </button>

        <div className="mb-3 hidden rounded-md border border-sidebar-border px-2 py-1.5 text-xs text-sidebar-foreground sm:block">
          个人空间
        </div>
        <p className="hidden px-2 pb-1 text-[11px] font-medium text-muted-foreground sm:block">空间</p>
        <button
          type="button"
          aria-current={route.name === 'portal' ? 'page' : undefined}
          onClick={() => navigate({ name: 'portal' })}
          className={cn(
            'flex h-9 items-center gap-2 rounded-md px-2 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
            route.name === 'portal' && 'bg-sidebar-accent text-sidebar-accent-foreground',
          )}
          title="总览"
        >
          <House className="size-4 shrink-0" /> <span className="hidden sm:inline">总览</span>
        </button>
        <button
          type="button"
          aria-current={route.name === 'portal-scripts' ? 'page' : undefined}
          onClick={() => navigate({ name: 'portal-scripts' })}
          className={cn(
            'flex h-9 items-center gap-2 rounded-md px-2 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
            route.name === 'portal-scripts' && 'bg-sidebar-accent text-sidebar-accent-foreground',
          )}
          title="所有剧本"
        >
          <FolderOpen className="size-4 shrink-0" /> <span className="hidden sm:inline">所有剧本</span>
        </button>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="flex h-9 items-center gap-2 rounded-md px-2 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          title="新建剧本"
        >
          <Plus className="size-4 shrink-0" /> <span className="hidden sm:inline">新建剧本</span>
        </button>

        <p className="mt-5 hidden px-2 pb-1 text-[11px] font-medium text-muted-foreground sm:block">功能</p>
        <button
          type="button"
          aria-current={isWorkspaceRoute(route.name) ? 'page' : undefined}
          onClick={() => navigate({ name: 'script' })}
          className={cn(
            'flex h-9 items-center gap-2 rounded-md px-2 text-xs text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
            isWorkspaceRoute(route.name) && 'bg-sidebar-accent text-sidebar-accent-foreground',
          )}
          title="剧本创作"
        >
          <PenLine className="size-4 shrink-0" /> <span className="hidden sm:inline">剧本创作</span>
        </button>

        <div className="mt-auto flex justify-center border-t border-sidebar-border pt-3 sm:justify-end sm:px-1">
          <ThemeToggle />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {isPortal ? (
          <PortalView
            mode={route.name === 'portal-scripts' ? 'scripts' : 'overview'}
            workspaces={workspaces}
            loading={catalogLoading}
            error={catalogError}
            onOpenWorkspace={openWorkspace}
            onNewScript={() => setCreateOpen(true)}
            onRetry={() => void refreshWorkspaces()}
          />
        ) : (
          <>
            <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3 sm:px-5">
              <Button variant="ghost" size="sm" onClick={() => navigate({ name: 'portal' })}>
                <ArrowLeft data-icon="inline-start" />
                <span className="hidden sm:inline">Portal</span>
              </Button>
              <span className="text-muted-foreground">/</span>
              <span className="text-sm font-medium">剧本创作</span>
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
                  <DropdownMenuLabel>切换剧本</DropdownMenuLabel>
                  {workspaces.map((workspace) => (
                    <DropdownMenuItem key={workspace.id} onClick={() => openWorkspace(workspace.id)}>
                      <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
                      {workspace.id === workspaceId && <Check className="size-4" />}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setCreateOpen(true)}>
                    <Plus /> 新建剧本
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate({ name: 'portal-scripts' })}>
                    <FolderOpen /> 查看所有剧本
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <span className="ml-auto hidden truncate text-xs text-muted-foreground sm:block">
                {currentWorkspace ? `创建于 ${formatCreatedAt(currentWorkspace.createdAt)}` : ''}
              </span>
            </header>
            <nav aria-label="剧本功能" className="flex h-11 shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-3 sm:px-5">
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
            <main className="min-h-0 flex-1 overflow-hidden">
              {(route.name === 'script' || route.name === 'storyboard') && <ScriptView />}
              {route.name === 'characters' && <CharactersView />}
              {route.name === 'locations' && <LocationsView />}
              {route.name === 'production' && <ProductionView />}
            </main>
          </>
        )}
      </div>

      <CreateScriptDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={onCreated} />
      <PiChat />
      <Toaster />
    </div>
  )
}
