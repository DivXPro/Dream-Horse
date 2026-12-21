import type { Character, CharacterId, CharacterLookAsset, EntityStore } from '@dreamloom/script-core'

export function characterLookAssetId(character: Character, role: CharacterLookAsset['role']): string | undefined {
  return character.look?.assets.find((asset) => asset.role === role)?.assetId
}

export function saveCharacterStylingNote(store: EntityStore, characterId: CharacterId, note: string) {
  const current = store.getCharacter(characterId)
  if (current) return store.upsertCharacter(updateCharacterLook(current, { stylingNote: note.trim() || null }))
}

export function updateCharacterLook(
  character: Character,
  update: {
    stylingNote?: string | null
    asset?: { assetId: string; role: CharacterLookAsset['role'] }
    removeAssetRoles?: CharacterLookAsset['role'][]
  },
): Character {
  const assets = [...(character.look?.assets ?? [])]
  const look: NonNullable<Character['look']> = {
    id: character.look?.id ?? `look_default_${character.id}`,
    name: character.look?.name ?? '默认造型',
    isDefault: true,
    ...(character.look?.stylingNote !== undefined ? { stylingNote: character.look.stylingNote } : {}),
    assets,
  }
  if (update.stylingNote === null) delete look.stylingNote
  else if (update.stylingNote !== undefined) look.stylingNote = update.stylingNote
  const removedRoles = new Set(update.removeAssetRoles ?? [])
  if (update.asset) removedRoles.add(update.asset.role)
  look.assets = assets.filter((asset) => !removedRoles.has(asset.role))
  if (update.asset) {
    const previous = assets.find((asset) => asset.role === update.asset?.role)
    look.assets.push({
      ...update.asset,
      sortOrder: previous?.sortOrder ?? (update.asset.role === 'reference' ? 0 : 1),
    })
  }
  return { ...character, look }
}
