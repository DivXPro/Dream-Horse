import i18next from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import { en } from './locales/en.js'
import { zhCN } from './locales/zh-CN.js'

export const SUPPORTED_LOCALES = ['zh-CN', 'en'] as const
export type AppLanguage = (typeof SUPPORTED_LOCALES)[number]

// Re-exported for components; consumers should not import react-i18next
// directly so the instance story stays in one place.
export { useTranslation, Trans } from 'react-i18next'

// localStorage key consulted (and written back to) by the language detector.
const LANGUAGE_STORAGE_KEY = 'dreamloom-language'

let instance: typeof i18next | null = null

/**
 * Creates a dedicated i18next instance (never the global default one),
 * detects the initial language, and keeps `<html lang>` in sync.
 * Must be awaited once before rendering; see main.tsx.
 */
export async function initI18n(): Promise<typeof i18next> {
  const i18n = i18next.createInstance()
  await i18n.use(LanguageDetector).use(initReactI18next).init({
    resources: {
      'zh-CN': { translation: zhCN },
      en: { translation: en },
    },
    fallbackLng: 'zh-CN',
    supportedLngs: [...SUPPORTED_LOCALES],
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: LANGUAGE_STORAGE_KEY,
      caches: ['localStorage'],
    },
    interpolation: { escapeValue: false },
  })

  const syncDocumentLang = () => {
    document.documentElement.lang = i18n.language
  }
  i18n.on('languageChanged', syncDocumentLang)
  syncDocumentLang()

  instance = i18n
  return i18n
}

/** Synchronously returns the instance created by initI18n(). */
export function getI18n(): typeof i18next {
  if (!instance) {
    throw new Error('i18n not initialized')
  }
  return instance
}
