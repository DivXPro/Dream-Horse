import { useCallback, useEffect, useState } from 'react'
import { bootApp } from './boot.js'
import type { AppBoot } from './boot.js'
import { appConfig } from './config.js'
import { AppRuntimeContext, useAppRuntime } from './runtime.js'
import { workspaceIdFromHash } from './router.js'
import { AppShell } from './components/AppShell.js'
import { useEntityEvents } from './realtime/useEntityEvents.js'
import { useShotBindingBackfill } from './imagegen/useShotBindingBackfill.js'
import { getStageSceneMetadata, LibraryError } from './stage/api.js'

/**
 * 订阅服务端实体变更广播(SSE):Agent/其他客户端的实体写入触发 entityStore
 * 按类别 refresh;带 shot 绑定的生图任务完成时回填 shot.assetId(CRDT 只有
 * 客户端能写)。挂在 provider 内以便复用 runtime。
 */
function EntityEventsBridge() {
  const { entityStore, session, imageGen, workspaceId } = useAppRuntime()
  const eventsUrl = workspaceId
    ? `${appConfig.apiBase}/workspaces/${encodeURIComponent(workspaceId)}/events`
    : ''
  useEntityEvents(entityStore, eventsUrl)
  useShotBindingBackfill(session, imageGen, eventsUrl)
  return null
}

/**
 * App entry: boots the HTTP-backed workspace (session + entity/asset stores +
 * persistence), then provides them to the shell via AppRuntimeContext.
 */
export function App() {
  const [boot, setBoot] = useState<AppBoot | null>(null)
  const [bootError, setBootError] = useState<unknown>(null)
  const [workspaceId, setWorkspaceId] = useState<string | null>(() => workspaceIdFromHash())
  const [stageSceneId, setStageSceneId] = useState<string | null>(() => {
    const match = /^#\/stage\/([^/]+)$/.exec(location.hash.split('?')[0] ?? '')
    return match?.[1] ? decodeURIComponent(match[1]) : null
  })

  useEffect(() => {
    const onHashChange = () => {
      const path = location.hash.split('?')[0] ?? ''
      if (path === '#/3d') {
        location.hash = '#/stage'
        setWorkspaceId(null)
        setStageSceneId(null)
        return
      }
      const nextWorkspaceId = workspaceIdFromHash()
      const stageMatch = /^#\/stage\/([^/]+)$/.exec(path)
      const isWorkspaceFreeRoute =
        ['', '#', '#/', '#/scripts', '#/media', '#/stage', '#/settings'].includes(path) ||
        stageMatch !== null
      if (!nextWorkspaceId && !isWorkspaceFreeRoute) {
        location.hash = '#/scripts'
        setWorkspaceId(null)
        setStageSceneId(null)
        return
      }
      setWorkspaceId(nextWorkspaceId)
      setStageSceneId(stageMatch?.[1] ? decodeURIComponent(stageMatch[1]) : null)
    }
    onHashChange()
    addEventListener('hashchange', onHashChange)
    return () => removeEventListener('hashchange', onHashChange)
  }, [])

  const selectWorkspace = useCallback((nextWorkspaceId: string) => {
    setWorkspaceId(nextWorkspaceId)
  }, [])

  useEffect(() => {
    let disposed = false
    setBoot(null)
    setBootError(null)
    if (!workspaceId && !stageSceneId) return () => { disposed = true }
    void (async () => {
      const resolvedWorkspaceId = workspaceId ?? (await getStageSceneMetadata(
        { baseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''), workspaceId: 'global' },
        stageSceneId!,
      )).workspaceId
      if (disposed) return undefined
      return bootApp(resolvedWorkspaceId, fetch)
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
  }, [workspaceId, stageSceneId])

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
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-destructive">剧本加载失败，请确认服务已启动。</p>
        <button
          type="button"
          className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
          onClick={() => {
            location.hash = '#/scripts'
            setWorkspaceId(null)
          }}
        >
          返回所有剧本
        </button>
      </div>
    )
  }

  const activeWorkspaceId = workspaceId ?? (stageSceneId ? boot?.workspaceId : null)
  if (!activeWorkspaceId) {
    if (stageSceneId) return <div className="p-6 text-muted-foreground">加载中…</div>
    return <AppShell onSelectWorkspace={selectWorkspace} />
  }
  if (!boot || boot.workspaceId !== activeWorkspaceId) {
    return <div className="p-6 text-muted-foreground">加载中…</div>
  }
  return (
    <AppRuntimeContext.Provider
      value={{
        workspaceId: boot.workspaceId,
        selectWorkspace,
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
      <AppShell />
    </AppRuntimeContext.Provider>
  )
}
