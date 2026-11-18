import { describe, expect, test } from 'vitest'
import type { Character } from '@dreamloom/script-core'
import { characterLookAssetId, updateCharacterLook } from './character-look.js'

const character: Character = {
  id: 'character_1' as Character['id'],
  name: '林晓',
  color: 'slate',
  look: {
    id: 'look_1',
    name: '默认造型',
    stylingNote: '青色长衫',
    isDefault: true,
    assets: [
      { assetId: 'asset_ref', role: 'reference', sortOrder: 0 },
      { assetId: 'asset_3v', role: 'three_view', sortOrder: 1 },
      { assetId: 'asset_front', role: 'frontal', sortOrder: 2 },
    ],
  },
  createdAt: 1,
}

describe('character look updates', () => {
  test('reads role assets and clears only styling text without mutating the cached look', () => {
    expect(characterLookAssetId(character, 'reference')).toBe('asset_ref')
    const next = updateCharacterLook(character, { stylingNote: null })
    expect(next.look?.stylingNote).toBeUndefined()
    expect(next.look?.assets).toEqual(character.look?.assets)
    expect(next.look).not.toBe(character.look)
    expect(character.look?.stylingNote).toBe('青色长衫')
  })

  test('replaces only the target image role and supports deleting dependent views', () => {
    const replaced = updateCharacterLook(character, {
      asset: { assetId: 'asset_new_ref', role: 'reference' },
    })
    expect(characterLookAssetId(replaced, 'reference')).toBe('asset_new_ref')
    expect(characterLookAssetId(replaced, 'three_view')).toBe('asset_3v')
    expect(characterLookAssetId(replaced, 'frontal')).toBe('asset_front')
    const deleted = updateCharacterLook(character, { removeAssetRoles: ['reference', 'three_view'] })
    expect(deleted.look?.assets).toEqual([{ assetId: 'asset_front', role: 'frontal', sortOrder: 2 }])
  })

  test('creates the default look when the first styling value is added', () => {
    const bare: Character = { id: 'character_2' as Character['id'], name: '阿黎', color: 'rose', createdAt: 1 }
    expect(updateCharacterLook(bare, { stylingNote: '窄袖劲装' }).look).toMatchObject({
      id: 'look_default_character_2', isDefault: true, stylingNote: '窄袖劲装', assets: [],
    })
  })
})
