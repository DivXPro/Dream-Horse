import type { ReactElement } from 'react'
import { render } from '@testing-library/react'
import { IconContext } from '@phosphor-icons/react'
import {
  createMemoryEntityStore,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { AppRuntimeContext } from '../src/runtime.js'
import type { AppRuntime } from '../src/runtime.js'

/** In-memory runtime seeded with the shared feature-film fixture. */
export function createTestRuntime(): AppRuntime {
  return {
    dramaId: 'dreamloom',
    dramaName: '暗河',
    medium: 'series',
    session: createDramaSession({ ...seedFeatureFilm(), dramaId: 'dreamloom' }),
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

export function renderWithRuntime(ui: ReactElement): ReturnType<typeof render> & { runtime: AppRuntime } {
  const runtime = createTestRuntime()
  return {
    runtime,
    ...render(
      <IconContext.Provider value={{ weight: 'light', size: '1em' }}>
        <AppRuntimeContext.Provider value={runtime}>{ui}</AppRuntimeContext.Provider>
      </IconContext.Provider>,
    ),
  }
}
