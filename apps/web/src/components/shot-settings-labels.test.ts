import { describe, expect, test } from 'vitest'
import { canonicalShotSetting } from './shot-settings-labels.js'

/**
 * The agent writes the short preset names its tool description lists (全景,
 * 中景…) while the stored vocabulary carries the abbreviation suffix
 * (全景 (FS)). Ingesting a shot has to fold those onto the canonical value:
 * anything else leaks a raw Chinese token into an English UI and leaves the
 * shot-settings select unable to show its own value.
 */
describe('canonicalShotSetting', () => {
  test('folds a bare framing name onto the canonical option', () => {
    expect(canonicalShotSetting('framing', '全景')).toBe('全景 (FS)')
    expect(canonicalShotSetting('framing', '大远景')).toBe('大远景 (ELS)')
    expect(canonicalShotSetting('framing', '中近景')).toBe('中近景 (MCU)')
    expect(canonicalShotSetting('framing', '特写')).toBe('特写 (ECU)')
  })

  test('folds an abbreviation-only value onto the canonical option', () => {
    expect(canonicalShotSetting('framing', 'MS')).toBe('中景 (MS)')
    expect(canonicalShotSetting('framing', 'ecu')).toBe('特写 (ECU)')
  })

  test('accepts full-width parentheses, padding and case differences', () => {
    expect(canonicalShotSetting('framing', ' 全景（FS） ')).toBe('全景 (FS)')
    expect(canonicalShotSetting('lens', '35MM')).toBe('35mm')
  })

  test('leaves values that are already canonical or unknown untouched', () => {
    expect(canonicalShotSetting('framing', '全景 (FS)')).toBe('全景 (FS)')
    expect(canonicalShotSetting('angle', '俯拍')).toBe('俯拍')
    expect(canonicalShotSetting('movement', '手持')).toBe('手持')
    expect(canonicalShotSetting('framing', '航拍长镜头')).toBe('航拍长镜头')
    expect(canonicalShotSetting('framing', '')).toBe('')
  })
})
