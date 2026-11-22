import { useCallback, useEffect, useState } from 'react'
import { DramaNotFoundError, DramaSnapshotInvalidError } from '@dreamloom/script-core'
import { bootApp } from './boot.js'
import type { AppBoot } from './boot.js'
import { appConfig } from './config.js'
import { AppRuntimeContext, useAppRuntime } from './runtime.js'
import { dramaIdFromHash } from './router.js'
import { AppShell } from './components/AppShell.js'
import { PropMentionBridge } from './components/PropMentionBridge.js'
import { useEntityEvents } from './realtime/useEntityEvents.js'
import { useShotBindingBackfill } from './imagegen/useShotBindingBackfill.js'
import { getStageSceneMetadata, LibraryError } from './stage/api.js'
import { useTranslation } from './i18n/index.js'

/**
 * 订阅服务端实体变更广播(SSE):Agent/其他客户端的实体写入触发 entityStore
 * 按类别刷新实体或拉取剧本增量。生图任务完成时回填对应镜头的资产。
 */
function EntityEventsBridge() {
  const { entityStore, session, imageGen, dramaId, syncScript } = useAppRuntime()
  const eventsUrl = dramaId
    ? `${appConfig.apiBase}/dramas/${encodeURIComponent(dramaId)}/events`
    : ''
  useEntityEvents(entityStore, eventsUrl, syncScript)
  useShotBindingBackfill(session, imageGen, eventsUrl)
  return null
}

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
  const [boot, setBoot] = useState<AppBoot | null>(null)
  const [bootError, setBootError] = useState<unknown>(null)
  // 递增即重新 boot:开发时 web 常比 server 先就绪,首屏必然连不上,
  // 用户不必手动刷新页面。
  const [bootAttempt, setBootAttempt] = useState(0)
  const [dramaId, setDramaId] = useState<string | null>(() => dramaIdFromHash())
  const [stageSceneId, setStageSceneId] = useState<string | null>(() => {
    const match = /^#\/stage\/([^/]+)$/.exec(location.hash.split('?')[0] ?? '')
    return match?.[1] ? decodeURIComponent(match[1]) : null
  })

  useEffect(() => {
    const onHashChange = () => {
      const path = location.hash.split('?')[0] ?? ''
      if (path === '#/3d') {
        location.hash = '#/stage'
        setDramaId(null)
        setStageSceneId(null)
        return
      }
      const nextDramaId = dramaIdFromHash()
      const stageMatch = /^#\/stage\/([^/]+)$/.exec(path)
      const isDramaFreeRoute =
        ['', '#', '#/', '#/dramas', '#/media', '#/stage', '#/settings'].includes(path) ||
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
    setBoot(null)
    setBootError(null)
    if (!dramaId && !stageSceneId) return () => { disposed = true }
    void (async () => {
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
        setBoot(value)
      },
      (error: unknown) => {
        if (!disposed) setBootError(error)
      },
    )
    return () => {
      disposed = true
      booted?.dispose()
    }
  }, [dramaId, stageSceneId, bootAttempt])

  if (bootError instanceof LibraryError && bootError.code === 'not-found') {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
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
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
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
              location.hash = '#/dramas'
              setDramaId(null)
            }}
          >
            {t('shell.nav.backToDramas')}
          </button>
        </div>
      </div>
    )
  }

  const activeDramaId = dramaId ?? (stageSceneId ? boot?.dramaId : null)
  if (!activeDramaId) {
    if (stageSceneId) return <div className="p-6 text-muted-foreground">{t('common.loading')}</div>
    return <AppShell onSelectDrama={selectDrama} />
  }
  if (!boot || boot.dramaId !== activeDramaId) {
    return <div className="p-6 text-muted-foreground">{t('common.loading')}</div>
  }
  return (
    <AppRuntimeContext.Provider
      value={{
        dramaId: boot.dramaId,
        dramaName: boot.dramaName,
        medium: boot.medium,
        selectDrama,
        session: boot.session,
        entityStore: boot.entityStore,
        assetStore: boot.assetStore,
        persistence: boot.persistence,
        syncScript: boot.syncScript,
        productionPosition: boot.productionPosition,
        videoGen: boot.videoGen,
        imageGen: boot.imageGen,
        agent: boot.agent,
        history: boot.history,
      }}
    >
      <EntityEventsBridge />
      <PropMentionBridge />
      <AppShell />
    </AppRuntimeContext.Provider>
  )
}
