import { lazy, Suspense, useCallback, useContext, useEffect, useSyncExternalStore, useState } from 'react'
import {
  ArrowLeft,
  Box,
  BookOpenText,
  Check,
  ChevronDown,
  Clapperboard,
  Earth,
  FolderOpen,
  Images,
  MapPin,
  Package,
  PenLine,
  Plus,
  Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { useHashRoute } from '../router.js'
import type { AppRoute } from '../router.js'
import { AppRuntimeContext } from '../runtime.js'
import { listDramas } from '../dramas/api.js'
import type { DramaSummary } from '../dramas/api.js'
import { ScriptView } from '../views/ScriptView.js'
import { CharactersView } from '../views/CharactersView.js'
import { LocationsView } from '../views/LocationsView.js'
import { PropsView } from '../views/PropsView.js'
import { WorldviewView } from '../views/WorldviewView.js'
import { SettingsView } from '../views/SettingsView.js'
import { ProductionView } from '../views/ProductionView.js'
import { PortalView } from '../views/PortalView.js'
import { StageGlobalView } from '../views/StageGlobalView.js'
import { DramaStageView } from '../views/DramaStageView.js'
import { CreateDramaDialog } from './CreateDramaDialog.js'
import { PiChat } from '../agent/PiChat.js'
import { Toaster } from './ui/sonner.js'
import { AccountMenu } from './AccountMenu.js'
import { StageEditorErrorBoundary } from '../stage/StageEditorErrorBoundary.js'

const StageEditorView = lazy(() => import('../views/StageEditorView.js').then((module) => ({
  default: module.StageEditorView,
})))

const modules = [
  { route: { name: 'script' }, label: '写作', icon: PenLine },
  { route: { name: 'characters' }, label: '人物', icon: Users },
  { route: { name: 'locations' }, label: '场地', icon: MapPin },
  { route: { name: 'props' }, label: '道具', icon: Package },
  { route: { name: 'worldview' }, label: '世界观', icon: Earth },
  { route: { name: 'production' }, label: '制片', icon: Clapperboard },
  { route: { name: 'stageDrama' }, label: '3D 场景', icon: Box },
] as const

const emptySubscribe = () => () => {}

/** Catalog navigation stays in the sidebar; drama modules stay horizontal. */
export function AppShell({ onSelectDrama }: { onSelectDrama?: (dramaId: string) => void }) {
  const { route, navigate } = useHashRoute()
  const runtime = useContext(AppRuntimeContext)
  const entityStore = runtime?.entityStore
  const dramaId = runtime?.dramaId
  const [dramas, setDramas] = useState<DramaSummary[]>([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const isPortal =
    route.name === 'home' ||
    route.name === 'dramas' ||
    route.name === 'media' ||
    route.name === 'stageGlobal' ||
    route.name === 'settings'
  const currentDrama = dramas.find((item) => item.id === dramaId)

  const refreshDramas = useCallback(async () => {
    setCatalogLoading(true)
    setCatalogError(null)
    try {
      setDramas(await listDramas())
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : '作品列表加载失败')
    } finally {
      setCatalogLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshDramas()
  }, [refreshDramas])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        navigate({ name: 'settings' })
      }
    }
    addEventListener('keydown', onKeyDown)
    return () => removeEventListener('keydown', onKeyDown)
  }, [navigate])

  const characterCount = useSyncExternalStore(
    entityStore?.subscribe ?? emptySubscribe,
    () => entityStore?.getCharacters().length ?? 0,
  )
  const locationCount = useSyncExternalStore(
    entityStore?.subscribe ?? emptySubscribe,
    () => entityStore?.getLocations().length ?? 0,
  )
  const propCount = useSyncExternalStore(
    entityStore?.subscribe ?? emptySubscribe,
    () => entityStore?.getProps().length ?? 0,
  )
  const worldSettingCount = useSyncExternalStore(
    entityStore?.subscribe ?? emptySubscribe,
    () => entityStore?.getWorldSettings().length ?? 0,
  )

  const openDrama = (id: string) => {
    if (!id) return
    onSelectDrama?.(id)
    runtime?.selectDrama?.(id)
    navigate({ name: 'script', dramaId: id })
  }

  const onCreated = (drama: DramaSummary) => {
    setDramas((current) => [drama, ...current.filter((item) => item.id !== drama.id)])
    onSelectDrama?.(drama.id)
    runtime?.selectDrama?.(drama.id)
    navigate({ name: 'script', dramaId: drama.id })
  }

  const onDramaRenamed = (updated: DramaSummary) => {
    setDramas((current) => current.map((item) => item.id === updated.id ? updated : item))
  }

  const onDramaDeleted = (deletedId: string) => {
    setDramas((current) => current.filter((item) => item.id !== deletedId))
    // 删除的是当前打开的剧目时退出剧目路由(运行时由 App 的 hash 监听卸载)。
    if (deletedId === dramaId) navigate({ name: 'dramas' })
  }

  const moduleItems = modules.map((item) => ({
    ...item,
    count:
      item.route.name === 'characters'
        ? characterCount
        : item.route.name === 'locations'
          ? locationCount
          : item.route.name === 'props'
            ? propCount
            : item.route.name === 'worldview'
            ? worldSettingCount
            : undefined,
  }))

  return (
    <div className="flex h-screen bg-background text-foreground">
      <aside className="flex w-14 shrink-0 flex-col items-center border-r border-border bg-sidebar px-1.5 py-3">
        <button
          type="button"
          onClick={() => navigate({ name: 'dramas' })}
          className="mb-5 flex size-10 items-center justify-center rounded-lg text-left text-sm font-semibold text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          aria-label="DreamLoom"
          title="DreamLoom"
        >
          <BookOpenText className="size-4 shrink-0" />
        </button>

        <nav aria-label="剧目" className="flex w-full flex-col items-center gap-1">
          <button
            type="button"
            aria-label="剧目库"
            aria-current={route.name === 'home' || route.name === 'dramas' || !isPortal ? 'page' : undefined}
            onClick={() => navigate({ name: 'dramas' })}
            className={cn(
              'flex size-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground',
              (route.name === 'home' || route.name === 'dramas' || !isPortal) && 'bg-sidebar-accent text-sidebar-accent-foreground',
            )}
            title="剧目库"
          >
            <Clapperboard className="size-4" />
          </button>
          <button
            type="button"
            aria-label="媒体集"
            aria-current={route.name === 'media' ? 'page' : undefined}
            onClick={() => navigate({ name: 'media' })}
            className={cn(
              'flex size-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground',
              route.name === 'media' && 'bg-sidebar-accent text-sidebar-accent-foreground',
            )}
            title="媒体集"
          >
            <Images className="size-4" />
          </button>
          <button
            type="button"
            aria-label="3D 场景"
            aria-current={route.name === 'stageGlobal' || route.name === 'stageEditor' ? 'page' : undefined}
            onClick={() => navigate({ name: 'stageGlobal' })}
            className={cn(
              'flex size-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground',
              (route.name === 'stageGlobal' || route.name === 'stageEditor') && 'bg-sidebar-accent text-sidebar-accent-foreground',
            )}
            title="3D 场景"
          >
            <Box className="size-4" />
          </button>
        </nav>

        <div className="mt-auto flex w-full justify-center border-t border-sidebar-border pt-3">
          <AccountMenu onOpenSettings={() => navigate({ name: 'settings' })} />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {isPortal ? (
          route.name === 'settings' ? (
            <SettingsView />
          ) : route.name === 'stageGlobal' ? (
            <StageGlobalView dramas={dramas} />
          ) : (
            <PortalView
              mode={route.name === 'media' ? 'media' : 'dramas'}
              dramas={dramas}
              loading={catalogLoading}
              error={catalogError}
              onOpenDrama={openDrama}
              onNewDrama={() => setCreateOpen(true)}
              onBackToDramas={() => navigate({ name: 'dramas' })}
              onRetry={() => void refreshDramas()}
              onDramaRenamed={onDramaRenamed}
              onDramaDeleted={onDramaDeleted}
            />
          )
        ) : route.name === 'stageEditor' ? (
          <StageEditorErrorBoundary key={route.sceneId}>
            <Suspense fallback={<main className="p-6 text-muted-foreground">编辑器加载中…</main>}>
              <StageEditorView sceneId={route.sceneId} />
            </Suspense>
          </StageEditorErrorBoundary>
        ) : (
          <div className="flex min-w-0 flex-1 overflow-hidden">
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              <header className="flex h-12 shrink-0 items-center border-b border-border">
              <div className="flex h-full w-64 shrink-0 items-center gap-1 border-r border-border px-3">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="返回所有剧目"
                  onClick={() => navigate({ name: 'dramas' })}
                >
                  <ArrowLeft />
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-w-0 flex-1 justify-between border-transparent text-sm font-semibold hover:border-input aria-expanded:border-input"
                      >
                        <span className="truncate">{currentDrama?.name ?? '选择剧目'}</span>
                        <ChevronDown
                          data-icon="inline-end"
                          className="opacity-0 group-hover/button:opacity-100 group-focus-visible/button:opacity-100 group-aria-expanded/button:opacity-100"
                        />
                      </Button>
                    }
                  />
                  <DropdownMenuContent align="start" className="w-64">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>切换剧目</DropdownMenuLabel>
                      {dramas.map((drama) => (
                        <DropdownMenuItem key={drama.id} onClick={() => openDrama(drama.id)}>
                          <span className="min-w-0 flex-1 truncate">{drama.name}</span>
                          {drama.id === dramaId && <Check className="size-4" />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setCreateOpen(true)}>
                      <Plus /> 新建剧目
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => navigate({ name: 'dramas' })}>
                      <FolderOpen /> 查看所有剧目
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <nav
                aria-label="剧目模块导航"
                className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto px-3 sm:px-5"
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
                        'relative flex h-full shrink-0 items-center gap-1.5 px-3 text-xs text-muted-foreground after:absolute after:right-3 after:bottom-0 after:left-3 after:h-0.5 after:rounded-full after:bg-transparent hover:text-foreground',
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
              {/* 写作区操作插槽:ScriptView 经 portal 把右侧面板展开/收起按钮
                  安在这里,右侧面板从顶部栏右端正下方展出。 */}
              <div className="flex h-full shrink-0 items-center gap-1 pr-3" data-header-actions />
              </header>
              <main className="min-h-0 flex-1 overflow-hidden">
                {(route.name === 'script' || route.name === 'storyboard') && <ScriptView />}
                {route.name === 'characters' && <CharactersView />}
                {route.name === 'locations' && <LocationsView />}
                {route.name === 'props' && <PropsView />}
                {route.name === 'worldview' && <WorldviewView />}
                {route.name === 'production' && <ProductionView />}
                {route.name === 'stageDrama' && <DramaStageView dramaId={route.dramaId ?? dramaId ?? ''} />}
              </main>
            </div>
            {/* 右侧面板插槽:display:contents 让 portal 进来的面板直接成为
                本行的 flex 项,顶边与全局顶部栏(最上方 Panel)持平贯通,
                而不是被压在 header 之下。 */}
            <div className="contents" data-info-panel-slot />
          </div>
        )}
      </div>

      <CreateDramaDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={onCreated} />
      {runtime && <PiChat />}
      <Toaster />
    </div>
  )
}
