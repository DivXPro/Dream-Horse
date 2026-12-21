import { expect, test } from 'vitest'
import { localizedAssetName } from './localizedAssetName.js'

test('uses Chinese or English asset names and falls back to English', () => {
  const translations = { en: 'Wave', 'zh-CN': '挥手' }
  expect(localizedAssetName('original', translations, 'zh-CN')).toBe('挥手')
  expect(localizedAssetName('original', translations, 'en')).toBe('Wave')
  expect(localizedAssetName('original', translations, 'ja')).toBe('Wave')
  expect(localizedAssetName('original', { en: 'Wave' }, 'zh-CN')).toBe('Wave')
  expect(localizedAssetName('original', undefined, 'en')).toBe('original')
})
