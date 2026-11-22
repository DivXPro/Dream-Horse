export type ProductionPosition = {
  episodeId: string
  sceneId: string
  rollId: string | null
}

export type ProductionPositionStore = {
  load: () => Promise<ProductionPosition | null>
  save: (position: ProductionPosition) => void
}

export function sameProductionPosition(
  previous: ProductionPosition | null | undefined,
  next: ProductionPosition,
): boolean {
  return previous?.episodeId === next.episodeId &&
    previous.sceneId === next.sceneId &&
    previous.rollId === next.rollId
}

export function createProductionPositionStore(
  baseUrl: string,
  dramaId: string,
  fetchFn: typeof fetch,
): ProductionPositionStore {
  const url = `${baseUrl.replace(/\/$/, '')}/dramas/${encodeURIComponent(dramaId)}/production-position`
  let current: ProductionPosition | null | undefined
  let persisted: ProductionPosition | null | undefined
  let loading: Promise<ProductionPosition | null> | undefined
  let pendingWrite = Promise.resolve()

  return {
    load() {
      if (current !== undefined) return Promise.resolve(current)
      loading ??= (async () => {
        try {
          const response = await fetchFn(url)
          if (!response.ok) return null
          const { position = null } = await response.json() as { position?: ProductionPosition | null }
          current = persisted = position
          return position
        } catch {
          return null
        }
      })().finally(() => { loading = undefined })
      return loading
    },
    save(position) {
      current = position
      pendingWrite = pendingWrite.then(async () => {
        if (current !== position || sameProductionPosition(persisted, position)) return
        try {
          const response = await fetchFn(url, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(position),
            keepalive: true,
          })
          if (response.ok) persisted = position
        } catch {
          return
        }
      })
    },
  }
}
