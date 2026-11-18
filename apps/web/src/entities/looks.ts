import type { Character, CharacterId } from '@dreamloom/script-core'

export type CharacterLookAssetDto = {
  assetId: string
  role: 'frontal' | 'reference' | 'three_view'
  sortOrder: number
}

export type CharacterLookDto = {
  id: string
  dramaId: string
  characterId: string
  name: string
  stylingNote: string | null
  isDefault: boolean
  assets: CharacterLookAssetDto[]
  createdAt: number
  updatedAt: number
}

export type CharacterLookClient = {
  list(characterId: CharacterId): Promise<CharacterLookDto[]>
  upsert(characterId: CharacterId, look: CharacterLookDto): Promise<CharacterLookDto>
  delete(characterId: CharacterId, lookId: string): Promise<void>
}

export function createCharacterLookClient(
  baseUrl: string,
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): CharacterLookClient {
  const root = `${baseUrl.replace(/\/+$/, '')}/dramas/${encodeURIComponent(dramaId)}`
  const endpoint = (characterId: CharacterId, lookId?: string) =>
    `${root}/characters/${encodeURIComponent(characterId)}/looks${lookId ? `/${encodeURIComponent(lookId)}` : ''}`
  const request = async <T>(url: string, init?: RequestInit): Promise<T> => {
    const response = await fetchFn(url, init)
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
      throw new Error(body?.error?.message ?? `Character looks request failed (${response.status})`)
    }
    return response.status === 204 ? undefined as T : await response.json() as T
  }
  return {
    async list(characterId) {
      const data = await request<{ looks: CharacterLookDto[] }>(endpoint(characterId))
      return data.looks
    },
    async upsert(characterId, look) {
      const data = await request<{ look: CharacterLookDto }>(endpoint(characterId, look.id), {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: look.name,
          stylingNote: look.stylingNote,
          isDefault: look.isDefault,
          assets: look.assets,
        }),
      })
      return data.look
    },
    async delete(characterId, lookId) {
      await request<void>(endpoint(characterId, lookId), { method: 'DELETE' })
    },
  }
}

export function lookFromCharacter(character: Character, dramaId: string): CharacterLookDto {
  const assets: CharacterLookAssetDto[] = []
  if (character.stylingAssetId) {
    assets.push({ assetId: character.stylingAssetId, role: 'reference', sortOrder: 0 })
  }
  if (character.stylingThreeViewAssetId) {
    assets.push({ assetId: character.stylingThreeViewAssetId, role: 'three_view', sortOrder: 1 })
  }
  return {
    id: `look_default_${character.id}`,
    dramaId,
    characterId: character.id,
    name: '默认造型',
    stylingNote: character.stylingNote ?? null,
    isDefault: true,
    assets,
    createdAt: character.createdAt,
    updatedAt: character.createdAt,
  }
}
