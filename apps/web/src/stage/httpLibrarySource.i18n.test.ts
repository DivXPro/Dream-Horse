import { expect, test, vi } from 'vitest'
import { initI18n } from '../i18n/index.js'
import { createHttpLibrarySource } from './httpLibrarySource.js'

test('installed pose names fall back to English when the document language is unset', async () => {
  const previousLanguage = document.documentElement.lang
  document.documentElement.lang = ''
  try {
    const entry = {
      id: 'pose', kind: 'pose', name: 'Original', rig: 'rig', bones: {}, createdAt: 0,
      nameI18n: { en: 'Wave', 'zh-CN': '挥手' },
    }
    const fetchFn = vi.fn<typeof fetch>(async () => Response.json({ entries: [entry] }))
    const source = createHttpLibrarySource({ baseUrl: '', dramaId: 'drama', fetchFn })
    const [loaded] = await source.listEntries('pose')
    expect(loaded?.name).toBe('Wave')
  } finally {
    document.documentElement.lang = previousLanguage
  }
})

test('installed pose names follow language changes and fall back to English', async () => {
  localStorage.setItem('dreamloom-language', 'en')
  const i18n = await initI18n()
  const entry = {
    id: 'pose', kind: 'pose', name: 'Wave', rig: 'rig', bones: {}, createdAt: 0,
    nameI18n: { en: 'Wave', 'zh-CN': '挥手' },
    pack: {
      id: 'pose-pack', version: '1.0.0', name: 'Body',
      nameI18n: { en: 'Body', 'zh-CN': '身体' },
      category: { id: 'daily', name: 'Daily', nameI18n: { en: 'Daily', 'zh-CN': '日常' } },
    },
  }
  const fetchFn = vi.fn<typeof fetch>(async () => Response.json({ entries: [entry] }))
  const source = createHttpLibrarySource({ baseUrl: '', dramaId: 'drama', fetchFn })
  const [loaded] = await source.listEntries('pose')
  expect(loaded?.name).toBe('Wave')
  await i18n.changeLanguage('zh-CN')
  expect(loaded?.name).toBe('挥手')
  expect((loaded as typeof entry).pack.name).toBe('身体')
  expect((loaded as typeof entry).pack.category.name).toBe('日常')
  await i18n.changeLanguage('ja')
  expect(loaded?.name).toBe('Wave')
  expect((loaded as typeof entry).pack.category.name).toBe('Daily')
})
