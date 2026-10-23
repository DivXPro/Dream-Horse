import { createContext, useContext } from 'react'
import type { AssetStore, EntityStore, PersistenceHandle, WorkspaceSession } from '@dreamloom/script-core'
import type { VideoGenClientConfig } from './videogen/useVideoGenJobs.js'
import type { ImageGenClientConfig } from './imagegen/useImageGenJobs.js'
import type { AgentClientConfig } from './agent/api.js'

/**
 * Runtime services shared by every view (Tasks 12-16 consume this).
 */
export type AppRuntime = {
  workspaceId?: string
  selectWorkspace?: (workspaceId: string) => void
  session: WorkspaceSession
  entityStore: EntityStore
  assetStore: AssetStore
  persistence: PersistenceHandle
  /** Video-gen API coordinates; absent in tests (the hook stays inert). */
  videoGen?: VideoGenClientConfig
  /** Image-gen API coordinates; absent in tests (the hook stays inert). */
  imageGen?: ImageGenClientConfig
  /** Agent (PI) API coordinates; absent in tests (the chat stays inert). */
  agent?: AgentClientConfig
}

export const AppRuntimeContext = createContext<AppRuntime | null>(null)

export function useAppRuntime(): AppRuntime {
  const runtime = useContext(AppRuntimeContext)
  if (!runtime) throw new Error('useAppRuntime must be used within AppRuntimeContext.Provider')
  return runtime
}
