import { useEffect, useState } from 'react'
import { bootApp } from './boot.js'
import type { AppBoot } from './boot.js'
import { appConfig } from './config.js'
import { AppRuntimeContext, useAppRuntime } from './runtime.js'
import { AppShell } from './components/AppShell.js'
import { useEntityEvents } from './realtime/useEntityEvents.js'

const EVENTS_URL = `${appConfig.apiBase}/workspaces/${encodeURIComponent(appConfig.workspaceId)}/events`

/**
 * 订阅服务端实体变更广播(SSE),Agent/其他客户端的写入触发实体 store
 * 按类别 refresh;挂在 provider 内以便复用 runtime 里的 entityStore。
 */
function EntityEventsBridge() {
  const { entityStore } = useAppRuntime()
  useEntityEvents(entityStore, EVENTS_URL)
  return null
}

/**
 * App entry: boots the HTTP-backed workspace (session + entity/asset stores +
 * persistence), then provides them to the shell via AppRuntimeContext.
 */
export function App() {
  const [boot, setBoot] = useState<AppBoot | null>(null)
  const [bootError, setBootError] = useState<unknown>(null)

  useEffect(() => {
    let disposed = false
    void bootApp().then(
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
  }, [])

  if (bootError) {
    return <div className="p-6 text-destructive">工作区加载失败，请确认服务已启动。</div>
  }
  if (!boot) {
    return <div className="p-6 text-muted-foreground">加载中…</div>
  }
  return (
    <AppRuntimeContext.Provider
      value={{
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
