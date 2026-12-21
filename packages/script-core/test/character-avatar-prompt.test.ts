import { describe, expect, test } from 'vitest'
import {
  composeCharacterAvatarPrompt,
  stripCharacterPresentationLine,
} from '../src/character-avatar-prompt.js'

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

  test('strips the avatar-only presentation line from non-avatar prompts', () => {
    expect(stripCharacterPresentationLine(
      '灰蓝杏眼，铜栗色卷发\n[呈现] 均匀纯色背景。头肩特写，肩颈自然露出。',
    )).toBe('灰蓝杏眼，铜栗色卷发')
    expect(stripCharacterPresentationLine(
      'Grey-blue almond eyes, copper-brown curls\n[Presentation] Solid-color background, shoulders-up framing.',
    )).toBe('Grey-blue almond eyes, copper-brown curls')
  })

  test('leaves appearance text without a presentation line intact', () => {
    expect(stripCharacterPresentationLine('灰蓝杏眼，铜栗色卷发')).toBe('灰蓝杏眼，铜栗色卷发')
    expect(stripCharacterPresentationLine(undefined)).toBeUndefined()
  })
})
