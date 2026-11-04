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

/**
 * 订阅服务端实体变更广播(SSE):Agent/其他客户端的实体写入触发 entityStore
 * 按类别 refresh;带 shot 绑定的生图任务完成时回填 shot.assetId(CRDT 只有
 * 客户端能写)。挂在 provider 内以便复用 runtime。
 */
function EntityEventsBridge() {
  const { entityStore, session, imageGen, dramaId } = useAppRuntime()
  const eventsUrl = dramaId
    ? `${appConfig.apiBase}/dramas/${encodeURIComponent(dramaId)}/events`
    : ''
  useEntityEvents(entityStore, eventsUrl)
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
 */
export function describeBootError(error: unknown): {
  title: string
  detail: string
  /** 只有「暂时性」失败才值得给重试入口:服务慢启动、进程刚重启。 */
  retryable: boolean
} {
  if (error instanceof DramaNotFoundError) {
    return { title: '剧目不存在', detail: '它可能已被删除，或链接里的 ID 不完整。', retryable: false }
  }
  if (error instanceof DramaSnapshotInvalidError) {
    return { title: '剧目数据无法解析', detail: '存档格式异常（旧版本或已损坏），需要备份后修复。', retryable: false }
  }
  if (error instanceof TypeError) {
    return { title: '无法连接服务', detail: '请确认本地服务已启动（pnpm dev）；服务起来后可以直接重试。', retryable: true }
  }
  return { title: '剧目加载失败', detail: '请确认本地服务已启动；若已启动，请查看控制台日志。', retryable: true }
}

export function App() {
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
        if (value && !disposed) setBoot(value)
      },
      (error: unknown) => {
        if (!disposed) setBootError(error)
      },
    )
    return () => {
      disposed = true
    }
  }, [dramaId, stageSceneId, bootAttempt])

  if (bootError instanceof LibraryError && bootError.code === 'not-found') {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-semibold">3D 场景不存在</h1>
        <p className="text-sm text-muted-foreground">{bootError.message}</p>
        <button type="button" className="text-sm underline" onClick={() => { location.hash = '#/stage' }}>
          返回全局场景库
        </button>
      </main>
    )
  }

  if (bootError) {
    const { title, detail, retryable } = describeBootError(bootError)
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="space-y-1">
          <p className="text-sm font-medium text-destructive">{title}</p>
          <p className="text-xs text-muted-foreground">{detail}</p>
        </div>
        <div className="flex items-center gap-4">
          {retryable && (
            <button
              type="button"
              className="text-sm font-medium underline underline-offset-4 hover:text-foreground"
              onClick={() => setBootAttempt((attempt) => attempt + 1)}
            >
              重试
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
            返回所有剧目
          </button>
        </div>
      </div>
    )
  }

  const activeDramaId = dramaId ?? (stageSceneId ? boot?.dramaId : null)
  if (!activeDramaId) {
    if (stageSceneId) return <div className="p-6 text-muted-foreground">加载中…</div>
    return <AppShell onSelectDrama={selectDrama} />
  }
  if (!boot || boot.dramaId !== activeDramaId) {
    return <div className="p-6 text-muted-foreground">加载中…</div>
  }
  return (
    <AppRuntimeContext.Provider
      value={{
        dramaId: boot.dramaId,
        selectDrama,
        session: boot.session,
        entityStore: boot.entityStore,
        assetStore: boot.assetStore,
        persistence: boot.persistence,
        videoGen: boot.videoGen,
        imageGen: boot.imageGen,
        agent: boot.agent,
      }}
    >
      <EntityEventsBridge />
      <PropMentionBridge />
      <AppShell />
    </AppRuntimeContext.Provider>
  )
}
