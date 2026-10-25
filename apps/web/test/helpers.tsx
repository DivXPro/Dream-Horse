import type { ReactElement } from 'react'
import { render } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import {
  createMemoryEntityStore,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { AppRuntimeContext } from '../src/runtime.js'
import type { AppRuntime } from '../src/runtime.js'

/** In-memory runtime seeded with the shared feature-film fixture. */
export function createTestRuntime(): AppRuntime {
  return {
    workspaceId: 'workspace_dreamloom',
    session: createWorkspaceSession({ ...seedFeatureFilm(), workspaceId: 'workspace_dreamloom' }),
    entityStore: createMemoryEntityStore(seedFeatureFilmEntities()),
    assetStore: {
      upload: async () => ({ assetId: 'asset_test' }),
      url: (assetId: string) => `/api/assets/${assetId}`,
    },
    persistence: {
      flush: async () => {},
      getStatus: () => ({ state: 'idle' }),
      dispose: () => {},
    },
  }
}

export function renderWithRuntime(ui: ReactElement): RenderResult & { runtime: AppRuntime } {
  const runtime = createTestRuntime()
  return {
    runtime,
    ...render(<AppRuntimeContext.Provider value={runtime}>{ui}</AppRuntimeContext.Provider>),
  }
}
