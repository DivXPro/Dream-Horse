import { createContext, useContext } from 'react'
import type {
  AssetStore,
  DramaMedium,
  EntityStore,
  PersistenceHandle,
  DramaSession,
} from '@dreamloom/script-core'
import type { VideoGenClientConfig } from './videogen/useVideoGenJobs.js'
import type { ImageGenClientConfig } from './imagegen/useImageGenJobs.js'
import type { AgentClientConfig } from './agent/api.js'
import type { HistoryRecorder } from './agent/history/recorder.js'
import type { ProductionPositionStore } from './production/position.js'

/**
 * Runtime services shared by every view (Tasks 12-16 consume this).
 */
export type AppRuntime = {
  dramaId: string
  dramaName?: string
  medium?: DramaMedium
  selectDrama?: (dramaId: string) => void
  session: DramaSession
  entityStore: EntityStore
  assetStore: AssetStore
  persistence: PersistenceHandle
  syncScript?: () => Promise<void>
  productionPosition?: ProductionPositionStore
  /** Video-gen API coordinates; absent in tests (the hook stays inert). */
  videoGen?: VideoGenClientConfig
  /** Image-gen API coordinates; absent in tests (the hook stays inert). */
  imageGen?: ImageGenClientConfig
  /** Agent (Dream Loom) API coordinates; absent in tests (the chat stays inert). */
  agent?: AgentClientConfig
  /**
   * Script-history capture for edits made in the browser.
   */
  history?: HistoryRecorder | null
}

export const AppRuntimeContext = createContext<AppRuntime | null>(null)

export function useAppRuntime(): AppRuntime {
  const runtime = useContext(AppRuntimeContext)
  if (!runtime) throw new Error('useAppRuntime must be used within AppRuntimeContext.Provider')
  return runtime
}
