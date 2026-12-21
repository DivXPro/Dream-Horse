import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import type { Character, Prop, ReplaceEntityImageCommand, Set as DramaSet } from '@dreamloom/script-core'
import type { EntityCardImageHistory } from '../components/EntityCardGrid.js'
import { characterLookAssetId } from '../entities/character-look.js'
import { useAppRuntime } from '../runtime.js'
import { listEntityImageVersions, selectEntityImageVersion, type ResourceImageBinding } from './api.js'

type Slot = ReplaceEntityImageCommand['slot']
type CardHistory = Partial<Record<Slot, EntityCardImageHistory>>
type CurrentImages = Partial<Record<Slot, string | undefined>>

export const characterImageSlots = (character: Character): CurrentImages => ({
  character_avatar: character.avatarAssetId,
  character_styling: characterLookAssetId(character, 'reference'),
  character_three_view: characterLookAssetId(character, 'three_view'),
})
export const setImageSlots = (set: DramaSet): CurrentImages => ({
  set_scout: set.imageAssetId, set_top_view: set.topViewAssetId, set_multi_view: set.multiViewAssetId,
})
export const propImageSlots = (prop: Prop): CurrentImages => ({ prop: prop.imageAssetId })

const refreshKinds = { character: 'characters', set: 'sets', prop: 'props' } as const

/** One history request for the whole view. Text edits and screenplay notifications leave its image key unchanged. */
export function useEntityImageHistory<T extends { id: string }>(
  kind: ResourceImageBinding['entity'], entities: readonly T[], getSlots: (entity: T) => CurrentImages,
  entityId?: string,
): Map<string, CardHistory> {
  const { entityStore, assetStore, imageGen } = useAppRuntime()
  const baseUrl = imageGen?.baseUrl
  const dramaId = imageGen?.dramaId
  const fetchFn = imageGen?.fetchFn ?? fetch
  const scope = JSON.stringify([baseUrl, dramaId, kind, entityId])
  const images = useMemo(() => new Map(entities.map(entity => [entity.id, getSlots(entity)])), [entities, getSlots])
  const imageKey = useMemo(() => JSON.stringify([...images]), [images])
  const [history, setHistory] = useState<{ scope: string; rows: ReplaceEntityImageCommand[] }>()
  const waitForWrites = useEffectEvent(async () => {
    if (entityStore.waitForImageEntityWrites) {
      // A failed upload on one card must not hide the saved versions on its neighbours.
      await Promise.allSettled([...images.keys()].map(id => entityStore.waitForImageEntityWrites?.(kind, id)))
    }
  })

  useEffect(() => {
    if (baseUrl === undefined || !dramaId) return
    const api = baseUrl
    const drama = dramaId
    let serial = 0
    async function load() {
      const ticket = ++serial
      try {
        // Uploads update the local entity before their write-through PUT finishes.
        await waitForWrites()
        if (ticket !== serial) return
        const rows = await listEntityImageVersions(api, drama, kind, fetchFn, entityId)
        if (ticket === serial && Array.isArray(rows)) setHistory({ scope, rows })
      } catch {
        // Retain the last usable history. Focus, reconnection or the next image change retries.
      }
    }
    void load()
    window.addEventListener('focus', load)
    window.addEventListener('online', load)
    return () => {
      ++serial
      window.removeEventListener('focus', load)
      window.removeEventListener('online', load)
    }
  }, [baseUrl, dramaId, kind, entityId, fetchFn, imageKey, scope, entityStore])

  return useMemo(() => {
    const result = new Map<string, CardHistory>()
    if (baseUrl === undefined || !dramaId || history?.scope !== scope) return result
    const groups = new Map<string, Map<Slot, string[]>>()
    for (const { entityId, slot, assetId } of history.rows) {
      if (!images.has(entityId)) continue
      const slots = groups.get(entityId) ?? new Map<Slot, string[]>()
      groups.set(entityId, slots)
      const versions = slots.get(slot) ?? []
      versions.push(assetId)
      slots.set(slot, versions)
    }
    for (const [entityId, slots] of groups) {
      const card: CardHistory = {}
      for (const [slot, versions] of slots) {
        const currentAssetId = images.get(entityId)?.[slot]
        // A new current image can arrive over SSE before the history GET completes.
        if (currentAssetId && !versions.includes(currentAssetId)) versions.unshift(currentAssetId)
        card[slot] = {
          currentAssetId,
          versions: versions.map(assetId => ({ assetId, url: assetStore.url(assetId) })),
          onSelect: async (assetId) => {
            await entityStore.waitForImageEntityWrites?.(kind, entityId)
            await selectEntityImageVersion(baseUrl, dramaId, { entityId, slot, assetId }, fetchFn)
            await entityStore.refresh([refreshKinds[kind]])
          },
        }
      }
      result.set(entityId, card)
    }
    return result
  }, [assetStore, baseUrl, dramaId, entityStore, fetchFn, history, images, kind, scope])
}
