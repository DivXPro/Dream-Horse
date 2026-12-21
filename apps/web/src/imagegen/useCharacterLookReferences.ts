import { useEffect, useState } from 'react'
import { preferredCharacterCostume, type Character, type EntityStore } from '@dreamloom/script-core'
import type { AppRuntime } from '../runtime.js'
import { createCharacterLookReferences, type CharacterLookReferenceResult } from './api.js'

export const emptyCharacterLookReferences: CharacterLookReferenceResult = { references: [], unavailableAssetIds: [] }

export function useCharacterLookReferences(
  imageGen: AppRuntime['imageGen'],
  entityStore: EntityStore,
  characters: readonly Character[],
  known: CharacterLookReferenceResult,
) {
  const { baseUrl, dramaId, fetchFn } = imageGen ?? {}
  const sources = characters.flatMap((character) => {
    const avatar = character.avatarAssetId
    const costume = preferredCharacterCostume(character.look?.assets)?.assetId
    if (!avatar || !costume || avatar === costume) return []
    if (known.unavailableAssetIds.includes(avatar) || known.unavailableAssetIds.includes(costume)) return []
    if (known.references.some((item) => item.characterId === character.id && item.avatarAssetId === avatar && item.costumeAssetId === costume)) return []
    return [[character.id, avatar, costume]]
  })
  const key = baseUrl && dramaId && sources.length > 0 ? JSON.stringify([baseUrl, dramaId, sources]) : undefined
  const [result, setResult] = useState<{ key: string; data: CharacterLookReferenceResult }>()

  useEffect(() => {
    if (!key || !baseUrl || !dramaId) return
    const controller = new AbortController()
    const fetchReference: typeof fetch = (input, init) => (fetchFn ?? fetch)(input, { ...init, signal: controller.signal })
    const [, , requested] = JSON.parse(key) as [string, string, [string, string, string][]]
    const ids = requested.map(([id]) => id)
    const batches = Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) => ids.slice(index * 100, (index + 1) * 100))
    void Promise.allSettled(batches.map(async (batch) => {
      const writes = await Promise.allSettled(batch.map((id) => entityStore.waitForImageEntityWrites?.('character', id)))
      const ready = batch.filter((_, index) => writes[index]?.status === 'fulfilled')
      if (controller.signal.aborted || ready.length === 0) return emptyCharacterLookReferences
      return createCharacterLookReferences(baseUrl, dramaId, ready, fetchReference)
    }))
      .then((results) => {
        if (controller.signal.aborted) return
        const loaded = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
        setResult({ key, data: {
          references: loaded.flatMap(({ references }) => references),
          unavailableAssetIds: loaded.flatMap(({ unavailableAssetIds }) => unavailableAssetIds ?? []),
        } })
      })
    return () => controller.abort()
  }, [baseUrl, dramaId, entityStore, fetchFn, key])

  const loaded = key !== undefined && result?.key === key ? result.data : emptyCharacterLookReferences
  return {
    data: known === emptyCharacterLookReferences ? loaded : loaded === emptyCharacterLookReferences ? known : {
      references: [...known.references, ...loaded.references],
      unavailableAssetIds: [...known.unavailableAssetIds, ...loaded.unavailableAssetIds],
    },
    loading: key !== undefined && result?.key !== key,
  }
}
