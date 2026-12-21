import { preferredCharacterCostume } from '@dreamloom/script-core'
import { and, eq, inArray } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { characters } from '../db/schema.js'
import { readDefaultLooks } from '../entities/looks.js'
import type { ObjectStorage } from '../storage/types.js'
import {
  compositeCharacterLookReference,
  UnavailableCharacterLookSourceError,
  validateCharacterLookSource,
} from '../videogen/referenceComposites.js'

type CharacterLookReference = {
  characterId: string
  assetId: string
  avatarAssetId: string
  costumeAssetId: string
}

export async function prepareCharacterLookReferences(
  deps: { db: Db; storage: ObjectStorage },
  dramaId: string,
  characterIds: readonly string[],
): Promise<{ references: CharacterLookReference[]; unavailableAssetIds: string[] }> {
  const ids = [...new Set(characterIds)]
  if (ids.length === 0) return { references: [], unavailableAssetIds: [] }

  const [rows, looks] = await Promise.all([
    deps.db.select({ id: characters.id, avatarAssetId: characters.avatarAssetId }).from(characters)
      .where(and(eq(characters.dramaId, dramaId), inArray(characters.id, ids))),
    readDefaultLooks(deps.db, dramaId, ids),
  ])
  const charactersById = new Map(rows.map((row) => [row.id, row]))
  const references: CharacterLookReference[] = []
  const unavailableAssetIds = new Set<string>()
  for (const characterId of ids) {
    const character = charactersById.get(characterId)
    if (!character) continue

    const { avatarAssetId } = character
    const look = looks.get(characterId)
    const costume = preferredCharacterCostume(look?.assets)
    const costumeAssetId = costume?.assetId
    if (look && avatarAssetId && costumeAssetId && costumeAssetId !== avatarAssetId) {
      try {
        const { assetId } = await compositeCharacterLookReference(deps, {
          dramaId,
          characterId,
          lookId: look.id,
          sources: [{ assetId: avatarAssetId, role: 'avatar' }, { assetId: costumeAssetId, role: costume.role }],
        })
        references.push({ characterId, assetId, avatarAssetId, costumeAssetId })
        continue
      } catch (error) {
        if (!(error instanceof UnavailableCharacterLookSourceError)) throw error
        unavailableAssetIds.add(error.assetId)
      }
    }

    for (const assetId of new Set([avatarAssetId, costumeAssetId])) {
      if (!assetId || unavailableAssetIds.has(assetId)) continue
      try {
        await validateCharacterLookSource(deps, dramaId, assetId)
      } catch (error) {
        if (!(error instanceof UnavailableCharacterLookSourceError)) throw error
        unavailableAssetIds.add(error.assetId)
      }
    }
  }
  return { references, unavailableAssetIds: [...unavailableAssetIds] }
}
