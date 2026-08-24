import { createContext, useContext } from 'react'
import type { AssetStore, EntityStore, PersistenceHandle, WorkspaceSession } from '@dreamloom/script-core'

/**
 * Runtime services shared by every view (Tasks 12-16 consume this).
 */
export type AppRuntime = {
  session: WorkspaceSession
  entityStore: EntityStore
  assetStore: AssetStore
  persistence: PersistenceHandle
}

export const AppRuntimeContext = createContext<AppRuntime | null>(null)

export function useAppRuntime(): AppRuntime {
  const runtime = useContext(AppRuntimeContext)
  if (!runtime) throw new Error('useAppRuntime must be used within AppRuntimeContext.Provider')
  return runtime
}
