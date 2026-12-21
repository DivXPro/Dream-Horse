import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DramaNotFoundError, DramaSnapshotInvalidError, isCanvasWorkspaceId } from '@dreamloom/script-core'
import { bootApp } from './boot.js'
import type { AppBoot } from './boot.js'
import { appConfig } from './config.js'
import { AppRuntimeContext } from './runtime.js'
import { dramaIdFromHash, parseHash } from './router.js'
import { AppShell } from './components/AppShell.js'
import { PropMentionBridge } from './components/PropMentionBridge.js'
import { WorkspaceLoading } from './components/WorkspaceLoading.js'
import { useMinimumLoading, type WorkspaceLoadingTiming } from './components/useMinimumLoading.js'
import { WorkspaceRealtime } from './realtime/WorkspaceRealtime.js'
import { getStageSceneMetadata, LibraryError } from './stage/api.js'
import { useTranslation } from './i18n/index.js'

/**
 * App entry: boots the HTTP-backed drama (session + entity/asset stores +
 * persistence), then provides them to the shell via AppRuntimeContext.
 */
/**
 * 把 boot 失败归到具体原因:用户据此决定「换一部剧目」「先起服务」还是
 * 「数据坏了要备份」,而不是笼统地以为服务没启动。
 * 返回 locale key 而非翻译后文本,渲染侧按当前语言 t()。
 */
export function describeBootError(error: unknown): {
  titleKey: string
  detailKey: string
  /** 只有「暂时性」失败才值得给重试入口:服务慢启动、进程刚重启。 */
  retryable: boolean
} {
  if (error instanceof DramaNotFoundError) {
    return { titleKey: 'shell.error.dramaNotFound.title', detailKey: 'shell.error.dramaNotFound.detail', retryable: false }
  }
  if (error instanceof DramaSnapshotInvalidError) {
    return { titleKey: 'shell.error.snapshotInvalid.title', detailKey: 'shell.error.snapshotInvalid.detail', retryable: false }
  }
  if (error instanceof TypeError) {
    return { titleKey: 'shell.error.serviceUnreachable.title', detailKey: 'shell.error.serviceUnreachable.detail', retryable: true }
  }
  return { titleKey: 'shell.error.bootFailed.title', detailKey: 'shell.error.bootFailed.detail', retryable: true }
}

export function App() {
  const { t } = useTranslation()
  const [bootResult, setBootResult] = useState<{ value: AppBoot; stageSceneId: string | null; canvas: boolean } | null>(null)
  const boot = bootResult?.value
  const [bootError, setBootError] = useState<unknown>(null)
  // 递增即重新 boot:开发时 web 常比 server 先就绪,首屏必然连不上,
  // 用户不必手动刷新页面。
  const [bootAttempt, setBootAttempt] = useState(0)
  const [dramaId, setDramaId] = useState<string | null>(() => {
    const route = parseHash()
    return 'canvasId' in route && route.canvasId ? route.canvasId : dramaIdFromHash()
  })
  const [canvas, setCanvas] = useState(() => {
    const route = parseHash()
    return route.name === 'canvas' ? !!route.canvasId : route.name === 'stageEditor' && !!route.canvasOrigin
  })
  const [stageSceneId, setStageSceneId] = useState<string | null>(() => {
    const match = /^#\/stage\/([^/]+)$/.exec(location.hash.split('?')[0] ?? '')
    return match?.[1] ? decodeURIComponent(match[1]) : null
  })
  const activeDramaId = dramaId ?? (canvas || stageSceneId ? boot?.dramaId : null)
  const openingWorkspace = Boolean(dramaId || stageSceneId || canvas)
  const openingStageEditor = parseHash(location.hash).name === 'stageEditor'
  const currentBoot = boot && boot.dramaId === activeDramaId && bootResult?.stageSceneId === stageSceneId && bootResult.canvas === canvas ? boot : null
  const loadedDrama = useRef<string | null>(null)
  useLayoutEffect(() => { loadedDrama.current = currentBoot?.dramaId ?? null }, [currentBoot])
  const loadingTiming = useMemo<WorkspaceLoadingTiming>(() => ({}), [dramaId, stageSceneId, canvas, bootAttempt])
  const showLoading = useMinimumLoading(openingWorkspace && !currentBoot && !bootError, loadingTiming)

  // Keep the initial brand screen across the first workspace boot, including deep links.
  // Later navigations use the usual in-app loading states.
  useLayoutEffect(() => {
    const startup = document.getElementById('startup-screen')
    if (!startup || (openingWorkspace && showLoading && !bootError)) return
    document.getElementById('root')?.removeAttribute('inert')
    startup.remove()
  }, [openingWorkspace, showLoading, bootError])

  useEffect(() => {
    const onHashChange = () => {
      const path = location.hash.split('?')[0] ?? ''
      const route = parseHash(path)
      if (route.name === 'canvas' || (route.name === 'stageEditor' && route.canvasOrigin)) {
        setCanvas(route.name === 'stageEditor' || !!route.canvasId)
        setDramaId(route.canvasId ?? null)
        setStageSceneId(null)
        return
      }
      setCanvas(false)
      if (path === '#/3d') {
        location.hash = '#/stage'
        setDramaId(null)
        setStageSceneId(null)
        return
      }
      const nextDramaId = dramaIdFromHash()
      // A globally addressed stage already resolved this drama. Keep its chat and document mounted.
      if (nextDramaId && !isCanvasWorkspaceId(nextDramaId) && nextDramaId === loadedDrama.current) return
      const stageMatch = /^#\/stage\/([^/]+)$/.exec(path)
      const routeName = route.name
      const isDramaFreeRoute =
        ['', '#', '#/', '#/dramas', '#/media', '#/stage', '#/settings'].includes(path) ||
        routeName === 'interactionWorkshop' ||
        routeName === 'customize' ||
        stageMatch !== null
      if (!nextDramaId && !isDramaFreeRoute) {
        location.hash = '#/dramas'
        setDramaId(null)
        setStageSceneId(null)
        return
      }
      setDramaId(nextDramaId)
      setStageSceneId(stageMatch?.[1] ? decodeURIComponent(stageMatch[1]) : null)
    }
    onHashChange()
    addEventListener('hashchange', onHashChange)
    return () => removeEventListener('hashchange', onHashChange)
  }, [])

  const selectDrama = useCallback((nextDramaId: string) => {
    setDramaId(nextDramaId)
  }, [])

  useEffect(() => {
    let disposed = false
    // 这一次 boot 的结果一旦落定就由本 effect 的 cleanup 负责拆:上一次 boot 的
    // recorder 仍订阅着旧 session、占着 pagehide/visibilitychange 监听器,不拆
    // 就会随每次切剧/重试泄漏一份文档树。
    let booted: AppBoot | null = null
    setBootResult(null)
    setBootError(null)
    if (!dramaId && !stageSceneId && !canvas) return () => { disposed = true }
    void (async () => {
      if (canvas && !dramaId) {
        const response = await fetch(`${appConfig.apiBase}/canvas/workspace`, { method: 'POST' })
        if (!response.ok) throw new Error('Canvas workspace unavailable')
        const workspace = await response.json() as { dramaId: string }
        if (disposed) return undefined
        return bootApp(workspace.dramaId, fetch)
      }
      const resolvedDramaId = dramaId ?? (await getStageSceneMetadata(
        { baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''), dramaId: 'global' },
        stageSceneId!,
      )).dramaId
      if (disposed) return undefined
      return bootApp(resolvedDramaId, fetch)
    })().then(
      (value) => {
        if (!value) return
        // effect 已卸载后 boot 才返回:没人会用它,立刻拆掉。
        if (disposed) {
          value.dispose()
          return
        }
        booted = value
        setBootResult({ value, stageSceneId, canvas })
      },
      (error: unknown) => {
        if (!disposed) setBootError(error)
      },
    )
    return () => {
      disposed = true
      booted?.dispose()
    }
  }, [dramaId, stageSceneId, canvas, bootAttempt])

  // The stage editor continues the same loading window while it mounts.
  if (openingWorkspace && showLoading && !(openingStageEditor && currentBoot)) {
    return (
      <WorkspaceLoading
        label={t(openingStageEditor ? 'stage.editor.sceneLoading' : 'media.portal.loading')}
        className="min-h-(--app-viewport-height)"
      />
    )
  }

  if (bootError instanceof LibraryError && bootError.code === 'not-found') {
    return (
      <main className="flex min-h-(--app-viewport-height) flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-semibold">{t('shell.error.stageNotFound')}</h1>
        <p className="text-sm text-muted-foreground">{bootError.message}</p>
        <button type="button" className="text-sm underline" onClick={() => { location.hash = '#/stage' }}>
          {t('shell.error.backToStageLibrary')}
        </button>
      </main>
    )
  }

  if (bootError) {
    const { titleKey, detailKey, retryable } = describeBootError(bootError)
    return (
      <div className="flex min-h-(--app-viewport-height) flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="space-y-1">
          <p className="text-sm font-medium text-destructive">{t(titleKey)}</p>
          <p className="text-xs text-muted-foreground">{t(detailKey)}</p>
        </div>
        <div className="flex items-center gap-4">
          {retryable && (
            <button
              type="button"
              className="text-sm font-medium underline underline-offset-4 hover:text-foreground"
              onClick={() => setBootAttempt((attempt) => attempt + 1)}
            >
              {t('common.retry')}
            </button>
          )}
          <button
            type="button"
            className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
            onClick={() => {
              location.hash = canvas ? '#/canvas' : '#/dramas'
              setDramaId(null)
            }}
          >
            {t(canvas ? 'canvas.backToList' : 'shell.nav.backToDramas')}
          </button>
        </div>
      </div>
    )
  }

  if (!currentBoot) {
    return <AppShell onSelectDrama={selectDrama} />
  }
  return (
    <AppRuntimeContext.Provider
      value={{
        dramaId: currentBoot.dramaId,
        dramaName: currentBoot.dramaName,
        medium: currentBoot.medium,
        selectDrama,
        session: currentBoot.session,
        entityStore: currentBoot.entityStore,
        assetStore: currentBoot.assetStore,
        persistence: currentBoot.persistence,
        syncScript: currentBoot.syncScript,
        productionPosition: currentBoot.productionPosition,
        videoGen: currentBoot.videoGen,
        imageGen: currentBoot.imageGen,
        agent: currentBoot.agent,
        history: currentBoot.history,
      }}
    >
      <WorkspaceRealtime eventsUrl={`${appConfig.apiBase}/dramas/${encodeURIComponent(currentBoot.dramaId)}/events`}>
        <PropMentionBridge />
        <AppShell canvasWorkspace={canvas} stageLoadingTiming={openingStageEditor ? loadingTiming : undefined} />
      </WorkspaceRealtime>
    </AppRuntimeContext.Provider>
  )
}
