import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { createImageJobStore, ImageJobStoreContext, useImageJobSnapshot } from '../imagegen/imageJobStore.js'
import { useShotBindingBackfill } from '../imagegen/useShotBindingBackfill.js'
import { useAppRuntime } from '../runtime.js'
import { StageCatalogVersion, useEntityEvents } from './useEntityEvents.js'

export function WorkspaceRealtime({ eventsUrl, children }: { eventsUrl: string; children: ReactNode }) {
  const { entityStore, session, imageGen, syncScript } = useAppRuntime()
  const store = useMemo(() => imageGen ? createImageJobStore(imageGen) : null, [imageGen])
  const jobs = useImageJobSnapshot(store)
  const catalogVersion = useEntityEvents(entityStore, eventsUrl, syncScript, store)
  useShotBindingBackfill(session, jobs)
  return (
    <StageCatalogVersion.Provider value={catalogVersion}>
      <ImageJobStoreContext.Provider value={store}>{children}</ImageJobStoreContext.Provider>
    </StageCatalogVersion.Provider>
  )
}
