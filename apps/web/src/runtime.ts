import { createContext, useContext } from 'react'
import type { AssetStore, EntityStore, PersistenceHandle, WorkspaceSession } from '@dreamloom/script-core'
import type { VideoGenClientConfig } from './videogen/useVideoGenJobs.js'

/**
 * Runtime services shared by every view (Tasks 12-16 consume this).
 */
export type AppRuntime = {
  session: WorkspaceSession
  entityStore: EntityStore
  assetStore: AssetStore
  persistence: PersistenceHandle
  /** Video-gen API coordinates; absent in tests (the hook stays inert). */
  videoGen?: VideoGenClientConfig
}

export const AppRuntimeContext = createContext<AppRuntime | null>(null)

export function useAppRuntime(): AppRuntime {
  const runtime = useContext(AppRuntimeContext)
  if (!runtime) throw new Error('useAppRuntime must be used within AppRuntimeContext.Provider')
  return runtime
}
