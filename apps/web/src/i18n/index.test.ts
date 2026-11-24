import { beforeEach, describe, expect, test, vi } from 'vitest'
import i18next from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import { SUPPORTED_LOCALES, initI18n } from './index.js'
import { zhCN } from './locales/zh-CN.js'
import { en } from './locales/en.js'

// Each case builds a fresh instance via the same building blocks as
// initI18n(), so it can preset localStorage / navigator independently.
function createFreshInstance() {
  return i18next.createInstance().use(LanguageDetector).use(initReactI18next)
}

function resources() {
  return {
    'zh-CN': { translation: zhCN },
    en: { translation: en },
  }
}

function commonInitOptions() {
  return {
    resources: resources(),
    fallbackLng: 'zh-CN' as const,
    supportedLngs: [...SUPPORTED_LOCALES],
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: 'dreamloom-language',
      caches: ['localStorage'],
    },
    interpolation: { escapeValue: false },
  }
}

describe('initI18n', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  test('localStorage 有值时优先于 navigator', async () => {
    localStorage.setItem('dreamloom-language', 'en')
    vi.stubGlobal('navigator', { ...navigator, language: 'zh-CN' })

    const i18n = createFreshInstance()
    await i18n.init(commonInitOptions())
    expect(i18n.language).toBe('en')
  })

  test('无存储时跟随 navigator', async () => {
    vi.stubGlobal('navigator', { ...navigator, language: 'en-US' })

    const i18n = createFreshInstance()
    await i18n.init(commonInitOptions())
    expect(i18n.language).toBe('en')
  })

  test('未识别语言回落 zh-CN', async () => {
    vi.stubGlobal('navigator', { ...navigator, language: 'de-DE' })

    const i18n = createFreshInstance()
    await i18n.init(commonInitOptions())
    expect(i18n.language).toBe('zh-CN')
  })

  test.each([
    ['fr-CA', 'fr'],
    ['es-MX', 'es'],
    ['pt-BR', 'pt'],
    ['pt-PT', 'pt'],
    ['ko-KR', 'ko'],
  ])('从浏览器语言 %s 加载 %s 语言包', async (browserLanguage, locale) => {
    vi.stubGlobal('navigator', { language: browserLanguage })

    const i18n = await initI18n()

    expect(i18n.language).toBe(locale)
    expect(i18n.resolvedLanguage).toBe(locale)
    expect(document.documentElement.lang).toBe(locale)
    expect(localStorage.getItem('dreamloom-language')).toBe(locale)
  })

  test('en 缺失的 key 回落 zh-CN 文案', async () => {
    vi.stubGlobal('navigator', { ...navigator, language: 'en-US' })

    // en.ts must stay key-complete via `typeof zhCN`; simulate a gap at the
    // resource level to exercise fallbackLng for real.
    const i18n = createFreshInstance()
    await i18n.init({
      ...commonInitOptions(),
      resources: {
        'zh-CN': { translation: zhCN },
        en: { translation: {} as unknown as typeof zhCN },
      },
    })
    expect(i18n.t('shell.account.language')).toBe('语言')
  })

  test('initI18n 同步写 <html lang>,getI18n 未初始化时 throw', async () => {
    // vitest.setup.ts 全局已初始化;重置模块寄存器拿到未初始化的全新单例。
    vi.resetModules()
    const { getI18n: getFreshI18n, initI18n: initFreshI18n } = await import('./index.js')
    expect(() => getFreshI18n()).toThrow('i18n not initialized')

    const instance = await initFreshI18n()
    expect(getFreshI18n()).toBe(instance)
    expect(document.documentElement.lang).toBe(instance.language)
  })
})
