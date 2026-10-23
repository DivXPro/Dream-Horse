import { useCallback, useEffect, useState } from 'react'
import { bootApp } from './boot.js'
import type { AppBoot } from './boot.js'
import { appConfig } from './config.js'
import { AppRuntimeContext, useAppRuntime } from './runtime.js'
import { AppShell } from './components/AppShell.js'
import { useEntityEvents } from './realtime/useEntityEvents.js'
import { useShotBindingBackfill } from './imagegen/useShotBindingBackfill.js'

const LAST_WORKSPACE_KEY = 'dreamloom:last-workspace'

/**
 * 订阅服务端实体变更广播(SSE):Agent/其他客户端的实体写入触发 entityStore
 * 按类别 refresh;带 shot 绑定的生图任务完成时回填 shot.assetId(CRDT 只有
 * 客户端能写)。挂在 provider 内以便复用 runtime。
 */
function EntityEventsBridge() {
  const { entityStore, session, imageGen, workspaceId } = useAppRuntime()
  const eventsUrl = `${appConfig.apiBase}/workspaces/${encodeURIComponent(workspaceId ?? appConfig.workspaceId)}/events`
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
  const [workspaceId, setWorkspaceId] = useState(
    () => localStorage.getItem(LAST_WORKSPACE_KEY) ?? appConfig.workspaceId,
  )

  const selectWorkspace = useCallback((nextWorkspaceId: string) => {
    localStorage.setItem(LAST_WORKSPACE_KEY, nextWorkspaceId)
    setWorkspaceId(nextWorkspaceId)
  }, [])

  useEffect(() => {
    let disposed = false
    setBoot(null)
    setBootError(null)
    void bootApp(fetch, workspaceId).then(
      (value) => {
        if (!disposed) setBoot(value)
      },
      (error: unknown) => {
        if (!disposed) setBootError(error)
      },
    )
    return () => {
      disposed = true
    }
  }, [workspaceId])

  if (bootError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-destructive">剧本加载失败，请确认服务已启动。</p>
        <button
          type="button"
          className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
          onClick={() => {
            location.hash = '#/portal'
            selectWorkspace(appConfig.workspaceId)
          }}
        >
          返回 Portal
        </button>
      </div>
    )
  }
  if (!boot) {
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
