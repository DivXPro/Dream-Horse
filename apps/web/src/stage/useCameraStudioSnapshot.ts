import { useMemo, useSyncExternalStore } from 'react'
import type {
  CameraStudioApi,
  LibraryEntry,
  SceneObjectId,
  SceneObjectSummary,
} from '@dreamerbird/camera-studio'

export type CameraStudioSnapshot = {
  ready: boolean
  objects: SceneObjectSummary[]
  selectedObjectIds: SceneObjectId[]
  assets: LibraryEntry[]
  position: number
  error: unknown
  version: number
  refresh: () => Promise<void>
}

export function useCameraStudioSnapshot(api: CameraStudioApi | undefined): CameraStudioSnapshot {
  const store = useMemo(() => {
    let snapshot: CameraStudioSnapshot = {
      ready: false,
      objects: [],
      selectedObjectIds: [],
      assets: [],
      position: 0,
      error: null,
      version: 0,
      refresh: async () => {},
    }
    let requestVersion = 0
    const listeners = new Set<() => void>()
    const emit = () => listeners.forEach((listener) => listener())

    const refresh = async () => {
      if (!api) return
      const request = ++requestVersion
      try {
        const [objects, selection, assets, sequence] = await Promise.all([
          api.objects.list(),
          api.selection.get(),
          api.assets.list(),
          api.sequence.getState(),
        ])
        if (request !== requestVersion) return
        snapshot = {
          ready: true,
          objects,
          selectedObjectIds: selection.objectIds,
          assets,
          position: sequence.position,
          error: null,
          version: snapshot.version + 1,
          refresh,
        }
      } catch (error) {
        if (request !== requestVersion) return
        snapshot = { ...snapshot, error, refresh }
      }
      emit()
    }
    snapshot = { ...snapshot, refresh }

    return {
      getSnapshot: () => snapshot,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        let active = true
        let unsubscribe: (() => void) | undefined
        if (api) {
          void api.ready.then(() => {
            if (!active) return
            unsubscribe = api.subscribe(refresh)
            void refresh()
          }, (error: unknown) => {
            if (!active) return
            snapshot = { ...snapshot, error }
            emit()
          })
        }
        return () => {
          active = false
          listeners.delete(listener)
          unsubscribe?.()
        }
      },
    }
  }, [api])

  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}
