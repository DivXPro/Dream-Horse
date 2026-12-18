import { lazy, Suspense, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useSyncExternalStore, useState } from 'react'
import { ArrowLeft, Cube as Box, Check, FilmScript, FilmStrip, Folders, Globe as Earth, FolderOpen, Images, Infinity as InfinityIcon, MaskHappy, Package, Park, Plus, PuzzlePiece, SlidersHorizontal, Translate } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import { errorText } from '@/i18n/ui-error.js'
import { buildHash, isCanvasRoute, useHashRoute } from '../router.js'
import type { AppRoute } from '../router.js'
import type { AppNavigation } from '../../../desktop/src/app-navigation-protocol.js'
import { AppRuntimeContext } from '../runtime.js'
import { getWritingEntry, listDramas } from '../dramas/api.js'
import type { DramaSummary } from '../dramas/api.js'
import { ScriptView } from '../views/ScriptView.js'
import { CharactersView } from '../views/CharactersView.js'
import { SetsView } from '../views/SetsView.js'
import { PropsView } from '../views/PropsView.js'
import { WorldbuildingView } from '../views/WorldbuildingView.js'
import { SettingsView } from '../views/SettingsView.js'
import { ExtensionsView } from '../views/ExtensionsView.js'
import { ProductionView } from '../views/ProductionView.js'
import { PortalView } from '../views/PortalView.js'
import { CanvasCatalogView } from '../views/CanvasCatalogView.js'
import { StageGlobalView } from '../views/StageGlobalView.js'
import { DramaStageView } from '../views/DramaStageView.js'
import { CreateDramaDialog } from './CreateDramaDialog.js'
import { DramaLanguageDialog } from './DramaLanguageDialog.js'
import { PiChat } from '../agent/PiChat.js'
import { Toaster } from './ui/sonner.js'
import { AccountMenu } from './AccountMenu.js'
import { DesktopUpdateButton } from './DesktopUpdateButton.js'
import { WorkspaceLoading } from './WorkspaceLoading.js'
import { useMinimumLoading, type WorkspaceLoadingTiming } from './useMinimumLoading.js'
import { StageEditorErrorBoundary } from '../stage/StageEditorErrorBoundary.js'
import { connectBrowserCamera } from '../stage/browserCameraAgent.js'
import { WritingStartView } from '../views/WritingStartView.js'
import { InteractionWorkshopView } from '../views/InteractionWorkshopView.js'
import { useInteractionWorkshopLabels } from '../interactive/interaction-workshop-labels.js'

declare global {
  interface Window {
    dreamloomAppNavigation?: AppNavigation
  }
}

const StageEditorView = lazy(() => import('../views/StageEditorView.js').then((module) => ({
  default: module.StageEditorView,
})))
const InfiniteCanvasView = lazy(() => import('../views/InfiniteCanvasView.js'))

const modules = [
  { route: { name: 'script' }, labelKey: 'shell.nav.script', icon: FilmScript },
  { route: { name: 'characters' }, labelKey: 'shell.nav.characters', icon: MaskHappy },
  { route: { name: 'sets' }, labelKey: 'shell.nav.sets', icon: Park },
  { route: { name: 'props' }, labelKey: 'shell.nav.props', icon: Package },
  { route: { name: 'worldbuilding' }, labelKey: 'shell.nav.worldbuilding', icon: Earth },
  { route: { name: 'production' }, labelKey: 'shell.nav.production', icon: FilmStrip },
  { route: { name: 'stageDrama' }, labelKey: 'shell.nav.stage', icon: Box },
] as const

const emptySubscribe = () => () => {}
const portalNavButton = 'flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-foreground'

function StageEditorSuspenseFallback({ onLoadingChange }: { onLoadingChange: (loading: boolean) => void }) {
  useLayoutEffect(() => onLoadingChange(true), [onLoadingChange])
  return null
}

function StageEditorEntry({ route, canMountEditor, initialTiming }: {
  route: Extract<AppRoute, { name: 'stageEditor' }>
  canMountEditor: boolean
  initialTiming?: WorkspaceLoadingTiming | undefined
}) {
  const { t } = useTranslation()
  const [timing] = useState<WorkspaceLoadingTiming>(() => ({ ...initialTiming }))
  const [loading, setLoading] = useState(true)
  const [entered, setEntered] = useState(false)
  const pending = loading || !canMountEditor
  const showLoading = useMinimumLoading(!entered && pending, timing)

  useLayoutEffect(() => {
    // The boot clock only carries into the first editor entry.
    if (initialTiming) delete initialTiming.startedAt
  }, [initialTiming])

  useLayoutEffect(() => {
    if (!showLoading) setEntered(true)
  }, [showLoading])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div inert={pending || showLoading} className="relative z-0 flex min-h-0 flex-1 flex-col">
        {canMountEditor && (
          <StageEditorErrorBoundary onError={() => setLoading(false)}>
            <Suspense fallback={<StageEditorSuspenseFallback onLoadingChange={setLoading} />}>
              <StageEditorView
                sceneId={route.sceneId}
                canvasOrigin={!!route.canvasOrigin}
                {...(route.productionOrigin ? { productionOrigin: route.productionOrigin } : {})}
                onLoadingChange={setLoading}
              />
            </Suspense>
          </StageEditorErrorBoundary>
        )}
      </div>
      {showLoading ? (
        <WorkspaceLoading
          label={t(canMountEditor ? 'shell.loading.editor' : 'stage.editor.sceneLoading')}
          className="fixed inset-0 z-[60]"
        />
      ) : pending ? (
        <p role="status" className="absolute inset-x-0 top-0 p-6 text-sm text-muted-foreground">{t('shell.loading.editor')}</p>
      ) : null}
    </div>
  )
}

/** Catalog navigation stays in the sidebar; drama modules stay horizontal. */
export function AppShell({ onSelectDrama, stageLoadingTiming, canvasWorkspace = false }: {
  canvasWorkspace?: boolean
  onSelectDrama?: (dramaId: string) => void
  stageLoadingTiming?: WorkspaceLoadingTiming | undefined
}) {
  const { route, navigate } = useHashRoute()
  const { t } = useTranslation()
  const workshop = useInteractionWorkshopLabels()
  const runtime = useContext(AppRuntimeContext)
  const entityStore = runtime?.entityStore
  const dramaId = runtime?.dramaId
  const [dramas, setDramas] = useState<DramaSummary[]>([])
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [languageTarget, setLanguageTarget] = useState<Pick<DramaSummary, 'id' | 'primaryLanguage'> | null>(null)
  const openSettingsFromMenu = useEffectEvent(() => navigate({ name: 'settings' }))
  useEffect(
    () => window.dreamloomAppNavigation?.onOpenSettings(() => openSettingsFromMenu()),
    [],
  )
  useEffect(() => window.dreamloomCamera?.onOpenProductionStage(({ dramaId: targetDrama, sceneId, episodeId, scriptSceneId, rollId }) => {
    if (targetDrama !== dramaId || canvasWorkspace) return
    location.hash = buildHash({
      name: 'stageEditor', dramaId: targetDrama, sceneId,
      productionOrigin: { episodeId, sceneId: scriptSceneId, rollId },
    })
  }), [dramaId, canvasWorkspace])
  useEffect(() => window.dreamloomCamera?.onOpenStage?.(({ dramaId: targetDrama, sceneId }) => {
    if (targetDrama !== dramaId) return
    location.hash = buildHash(canvasWorkspace
      ? { name: 'stageEditor', canvasId: targetDrama, canvasOrigin: true, sceneId }
      : { name: 'stageEditor', dramaId: targetDrama, sceneId })
  }), [dramaId, canvasWorkspace])
  useEffect(() => {
    if (!dramaId || window.dreamloomCamera) return
    return connectBrowserCamera(dramaId, (sceneId) => {
      location.hash = buildHash(canvasWorkspace
        ? { name: 'stageEditor', canvasId: dramaId, canvasOrigin: true, sceneId }
        : { name: 'stageEditor', dramaId, sceneId })
    })
  }, [dramaId, canvasWorkspace])
  const isPortal =
    route.name === 'home' ||
    route.name === 'dramas' ||
    route.name === 'media' ||
    (route.name === 'canvas' && !route.canvasId) ||
    route.name === 'interactionWorkshop' ||
    route.name === 'stageGlobal' ||
    route.name === 'customize' ||
    route.name === 'settings'
  // A native hashchange can reach the shell before App has booted the new drama.
  const workspacePending = !isPortal && (
    !runtime || isCanvasRoute(route) !== canvasWorkspace ||
    ('canvasId' in route && route.canvasId && route.canvasId !== runtime.dramaId) ||
    ('dramaId' in route && route.dramaId && route.dramaId !== runtime.dramaId)
  )
  const currentDrama = dramas.find((item) => item.id === dramaId)
  const interactiveWriting = runtime?.medium === 'interactive' && (
    route.name === 'script' || route.name === 'storyboard' || route.name === 'outline' || route.name === 'blueprint'
  )

  const refreshDramas = useCallback(async () => {
    setCatalogLoading(true)
    setCatalogError(null)
    try {
      setDramas(await listDramas())
    } catch (error) {
      setCatalogError(errorText(error, t))
    } finally {
      setCatalogLoading(false)
    }
  }, [t])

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
  const setCount = useSyncExternalStore(
    entityStore?.subscribe ?? emptySubscribe,
    () => entityStore?.getSets().length ?? 0,
  )
  const propCount = useSyncExternalStore(
    entityStore?.subscribe ?? emptySubscribe,
    () => entityStore?.getProps().length ?? 0,
  )
  const worldbuildingSettingCount = useSyncExternalStore(
    entityStore?.subscribe ?? emptySubscribe,
    () => entityStore?.getWorldbuildingSettings().length ?? 0,
  )

  const openDrama = (id: string) => {
    if (!id) return
    onSelectDrama?.(id)
    runtime?.selectDrama?.(id)
    if (dramas.some((drama) => drama.id === id && drama.medium === 'interactive')) {
      navigate({ name: 'script', dramaId: id })
      return
    }
    void getWritingEntry(id)
      .then((entry) => {
        navigate(entry === 'script'
          ? { name: 'script', dramaId: id }
          : entry === 'outline'
            ? { name: 'outline', dramaId: id }
            : entry === 'blueprint'
              ? { name: 'blueprint', dramaId: id }
              : { name: 'script', dramaId: id })
      })
      .catch(() => navigate({ name: 'script', dramaId: id }))
  }

  const onCreated = (drama: DramaSummary) => {
    setDramas((current) => [drama, ...current.filter((item) => item.id !== drama.id)])
    onSelectDrama?.(drama.id)
    runtime?.selectDrama?.(drama.id)
    navigate({ name: drama.medium === 'interactive' ? 'script' : 'start', dramaId: drama.id })
  }

  const onDramaUpdated = (updated: DramaSummary) => {
    setDramas((current) => current.map((item) => item.id === updated.id ? updated : item))
    if (runtime?.dramaId === updated.id && updated.primaryLanguage) {
      runtime.session.setPrimaryLanguage(updated.primaryLanguage)
    }
  }

  const onDramaDeleted = (deletedId: string) => {
    setDramas((current) => current.filter((item) => item.id !== deletedId))
    // 删除的是当前打开的剧目时退出剧目路由(运行时由 App 的 hash 监听卸载)。
    if (deletedId === dramaId) navigate({ name: 'dramas' })
  }

  const moduleItems = modules.map((item) => ({
    ...item,
    label: t(item.labelKey),
    count:
      item.route.name === 'characters'
        ? characterCount
        : item.route.name === 'sets'
          ? setCount
          : item.route.name === 'props'
            ? propCount
            : item.route.name === 'worldbuilding'
            ? worldbuildingSettingCount
            : undefined,
  }))

  return (
    <div
      className="flex h-(--app-viewport-height) bg-background text-foreground"
      data-app-shell
    >
      <aside
        className="flex w-(--app-sidebar-width) shrink-0 flex-col items-center border-r border-border bg-sidebar px-1.5 pt-1 pb-4"
        data-app-sidebar
      >
        <button
          type="button"
          onClick={() => navigate({ name: 'dramas' })}
          className="mb-6 flex size-10 shrink-0 items-center justify-center rounded-lg text-left text-sm font-semibold text-muted-foreground"
          aria-label={`${t('common.productName')} · ${t('shell.nav.dramas')}`}
          title={t('common.productName')}
        >
          <img
            src="/brand/logo.svg"
            alt=""
            draggable={false}
            className="pointer-events-none size-8 shrink-0 select-none dark:invert"
          />
        </button>

        <nav aria-label={t('shell.nav.dramasSection')} className="flex min-h-0 w-full flex-col items-center gap-2 overflow-y-auto py-1">
          <button
            type="button"
            aria-label={t('shell.nav.dramas')}
            aria-current={route.name === 'home' || route.name === 'dramas' || (!isPortal && !isCanvasRoute(route)) ? 'page' : undefined}
            onClick={() => navigate({ name: 'dramas' })}
            className={portalNavButton}
            title={t('shell.nav.dramas')}
          >
            <Folders className="size-6" weight="light" />
          </button>
          <button
            type="button"
            aria-label={t('canvas.title')}
            aria-current={isCanvasRoute(route) ? 'page' : undefined}
            onClick={() => navigate({ name: 'canvas' })}
            className={portalNavButton}
            title={t('canvas.title')}
          >
            <InfinityIcon className="size-6" weight="light" />
          </button>
          <button
            type="button"
            aria-label={t('shell.nav.media')}
            aria-current={route.name === 'media' ? 'page' : undefined}
            onClick={() => navigate({ name: 'media' })}
            className={portalNavButton}
            title={t('shell.nav.media')}
          >
            <Images className="size-6" weight="light" />
          </button>
          <button
            type="button"
            aria-label={workshop.title}
            aria-current={route.name === 'interactionWorkshop' ? 'page' : undefined}
            onClick={() => navigate({ name: 'interactionWorkshop' })}
            className={portalNavButton}
            title={workshop.title}
          >
            <PuzzlePiece className="size-6" weight="light" />
          </button>
          <button
            type="button"
            aria-label={t('shell.nav.stageLibrary')}
            aria-current={route.name === 'stageGlobal' || (route.name === 'stageEditor' && !route.canvasOrigin) ? 'page' : undefined}
            onClick={() => {
              if (route.name === 'stageGlobal') return
              navigate(dramaId && !canvasWorkspace ? { name: 'stageGlobal', fromDramaId: dramaId } : { name: 'stageGlobal' })
            }}
            className={portalNavButton}
            title={t('shell.nav.stageLibrary')}
          >
            <Box className="size-6" weight="light" />
          </button>
          {window.dreamloomPlugins && (
            <button
              type="button"
              aria-label={t('extensions.customize')}
              aria-current={route.name === 'customize' ? 'page' : undefined}
              onClick={() => navigate({ name: 'customize', section: 'plugins' })}
              className={portalNavButton}
              title={t('extensions.customize')}
            >
              <SlidersHorizontal aria-hidden="true" className="size-6" weight="light" />
            </button>
          )}
        </nav>

        <div className="mt-auto flex w-full shrink-0 flex-col items-center gap-2">
          <DesktopUpdateButton />
          <div className="flex w-full justify-center border-t border-sidebar-border pt-4">
            <AccountMenu onOpenSettings={() => navigate({ name: 'settings' })} />
          </div>
        </div>
      </aside>

      <div
        className={cn('relative flex min-w-0 flex-1 flex-col overflow-hidden', isPortal && 'bg-sidebar')}
        data-app-content
      >
        {(isPortal || route.name === 'stageEditor' || workspacePending) && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 hidden"
            data-window-drag-strip={route.name === 'stageEditor' ? 'overlay' : 'inset'}
          />
        )}
        {isPortal ? (
          route.name === 'settings' ? (
            <SettingsView onArtStylesChanged={() => void refreshDramas()} />
          ) : route.name === 'customize' ? (
            <ExtensionsView route={route} navigate={navigate} />
          ) : route.name === 'stageGlobal' ? (
            <StageGlobalView dramas={dramas} fromDramaId={route.fromDramaId} />
          ) : route.name === 'canvas' ? (
            <CanvasCatalogView onOpen={(canvasId) => navigate({ name: 'canvas', canvasId })} />
          ) : route.name === 'interactionWorkshop' ? (
            <InteractionWorkshopView
              component={route.component}
              onOpen={(component) => navigate({ name: 'interactionWorkshop', component })}
              onBack={() => navigate({ name: 'interactionWorkshop' })}
            />
          ) : (
            <PortalView
              mode={route.name === 'media' ? 'media' : 'dramas'}
              dramas={dramas}
              loading={catalogLoading}
              error={catalogError}
              onOpenDrama={openDrama}
              onNewDrama={() => setCreateOpen(true)}
              onRetry={() => void refreshDramas()}
              onDramaUpdated={onDramaUpdated}
              onEditDramaLanguage={setLanguageTarget}
              onDramaDeleted={onDramaDeleted}
            />
          )
        ) : route.name === 'stageEditor' ? (
          <StageEditorEntry
            key={JSON.stringify([route.dramaId, route.canvasId, route.sceneId, route.productionOrigin])}
            route={route}
            canMountEditor={!workspacePending}
            initialTiming={stageLoadingTiming}
          />
        ) : workspacePending ? (
          <p role="status" className="p-6 text-sm text-muted-foreground">{t('media.portal.loading')}</p>
        ) : route.name === 'canvas' ? (
          <Suspense fallback={<WorkspaceLoading label={t('canvas.title')} />}>
            <InfiniteCanvasView key={route.canvasId} />
          </Suspense>
        ) : (
          <div className={cn(
            'flex min-w-0 flex-1 flex-col overflow-hidden',
            interactiveWriting && 'max-xl:[--workspace-sidebar-width:13rem] max-lg:[--workspace-sidebar-width:10rem] max-md:[--workspace-sidebar-width:100%]',
          )}>
            <header
              className={cn(
                'flex h-12 shrink-0 items-center border-b border-border bg-sidebar backdrop-blur-xl',
                interactiveWriting && 'max-md:h-auto max-md:flex-col max-md:items-stretch',
              )}
              data-window-drag-header
            >
              <div data-testid="workspace-project-switcher" className={cn(
                'flex h-full w-(--workspace-sidebar-width) shrink-0 items-center gap-1 border-r border-border px-3',
                interactiveWriting && 'max-md:h-12 max-md:border-r-0 max-md:border-b',
              )}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('shell.nav.backToDramas')}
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
                        className="min-w-0 max-w-full shrink text-sm font-semibold hover:bg-sidebar-accent hover:text-foreground"
                      >
                        <span className="truncate">{currentDrama?.name ?? t('shell.dramas.select')}</span>
                      </Button>
                    }
                  />
                  <DropdownMenuContent align="start" className="w-64">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{t('shell.dramas.switch')}</DropdownMenuLabel>
                      {dramas.map((drama) => (
                        <DropdownMenuItem key={drama.id} onClick={() => openDrama(drama.id)}>
                          <span className="min-w-0 flex-1 truncate">{drama.name}</span>
                          {drama.id === dramaId && <Check className="size-4" />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuGroup>
                    {runtime && (
                      <DropdownMenuItem onClick={() => setLanguageTarget({
                        id: runtime.dramaId,
                        primaryLanguage: runtime.session.primaryLanguage ?? null,
                      })}>
                        <Translate /> {t('dialogs.dramaLanguage.label')}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem onClick={() => setCreateOpen(true)}>
                      <Plus /> {t('shell.dramas.create')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => navigate({ name: 'dramas' })}>
                      <FolderOpen /> {t('shell.dramas.viewAll')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {route.name !== 'start' && (
                <nav
                  aria-label={t('shell.nav.modules')}
                  className={cn(
                    'flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto px-3 sm:px-5',
                    interactiveWriting && 'max-md:h-12 max-md:flex-none',
                  )}
                >
                  {moduleItems.map((item) => {
                    const active =
                      item.route.name === 'script'
                        ? route.name === 'script' ||
                          route.name === 'storyboard' ||
                          route.name === 'outline' ||
                          route.name === 'blueprint'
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
                        <Icon className="size-6" weight="light" />
                        {item.label}
                        {item.count !== undefined && <span className="text-xs text-muted-foreground">{item.count}</span>}
                      </button>
                    )
                  })}
                </nav>
              )}
            </header>
            <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
              <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
                {route.name === 'start' && (
                  <WritingStartView
                    dramaName={currentDrama?.name ?? t('shell.dramas.select')}
                    medium={runtime?.medium ?? currentDrama?.medium ?? 'series'}
                  />
                )}
                {(route.name === 'script' ||
                  route.name === 'storyboard' ||
                  route.name === 'outline' ||
                  route.name === 'blueprint') && <ScriptView />}
                {route.name === 'characters' && <CharactersView />}
                {route.name === 'sets' && <SetsView />}
                {route.name === 'props' && <PropsView />}
                {route.name === 'worldbuilding' && <WorldbuildingView />}
                {route.name === 'production' && <ProductionView />}
                {route.name === 'stageDrama' && (
                  <DramaStageView
                    dramaId={route.dramaId ?? dramaId ?? ''}
                    entityStore={entityStore}
                    assetStore={runtime?.assetStore}
                  />
                )}
              </main>
              {/* ScriptView 将顶部 Panel 下方的右侧操作栏 portal 到此 flex sibling。 */}
              <div className="contents" data-info-panel-slot />
            </div>
          </div>
        )}
      </div>

      <CreateDramaDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={onCreated} />
      <DramaLanguageDialog drama={languageTarget} onClose={() => setLanguageTarget(null)} onSaved={onDramaUpdated} />
      {runtime && (!canvasWorkspace || isCanvasRoute(route)) && <PiChat key={runtime.dramaId} />}
      <Toaster />
    </div>
  )
}
