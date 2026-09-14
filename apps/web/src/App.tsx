import { useEffect, useState } from 'react'
import { bootApp } from './boot.js'
import type { AppBoot } from './boot.js'
import { AppRuntimeContext } from './runtime.js'
import { AppShell } from './components/AppShell.js'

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
      <AppShell />
    </AppRuntimeContext.Provider>
  )
}
