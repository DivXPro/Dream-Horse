import { describe, expect, test } from 'vitest'
import { composeCharacterAvatarPrompt } from '../src/character-avatar-prompt.js'

describe('composeCharacterAvatarPrompt', () => {
  test('uses the appearance description without styling data', () => {
    expect(composeCharacterAvatarPrompt({
      name: '露丝',
      appearance: '  灰蓝杏眼，铜栗色卷发  ',
    })).toBe('灰蓝杏眼，铜栗色卷发')
  })

  test('falls back to the character name when appearance is blank', () => {
    expect(composeCharacterAvatarPrompt({ name: '露丝', appearance: '   ' })).toBe('露丝的角色形象照')
    expect(composeCharacterAvatarPrompt({ name: '露丝' })).toBe('露丝的角色形象照')
  })
})
