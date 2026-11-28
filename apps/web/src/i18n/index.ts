import i18next from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import { artStyleMessages } from './art-styles.js'
import { en } from './locales/en.js'
import { es } from './locales/es.js'
import { fr } from './locales/fr.js'
import { ja } from './locales/ja.js'
import { ko } from './locales/ko.js'
import { pt } from './locales/pt.js'
import { ru } from './locales/ru.js'
import { zhCN } from './locales/zh-CN.js'

export const SUPPORTED_LOCALES = ['zh-CN', 'en', 'ja', 'ru', 'fr', 'es', 'pt', 'ko'] as const
export type AppLanguage = (typeof SUPPORTED_LOCALES)[number]

/**
 * Each language names itself, so a language option always reads in its own
 * script (简体中文 / English) no matter which language is active — a user who
 * cannot read the current UI language must still recognise their own. These
 * labels therefore live in code, not in the locale bundles.
 */
export const LANGUAGE_LABELS: Record<AppLanguage, string> = {
  'zh-CN': '简体中文',
  en: 'English',
  ja: '日本語',
  ru: 'Русский',
  fr: 'Français',
  es: 'Español',
  pt: 'Português',
  ko: '한국어',
}

/**
 * Flag shown before each language's own name in the switcher. Decorative only
 * (the item's accessible name comes from `LANGUAGE_LABELS`), and keyed by
 * locale rather than by country: the flag marks the language, not a region
 * variant — English uses the Union Jack for that reason.
 */
export const LANGUAGE_FLAGS: Record<AppLanguage, string> = {
  'zh-CN': '🇨🇳',
  en: '🇬🇧',
  ja: '🇯🇵',
  ru: '🇷🇺',
  fr: '🇫🇷',
  es: '🇪🇸',
  pt: '🇧🇷',
  ko: '🇰🇷',
}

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
      ja: { translation: ja },
      ru: { translation: ru },
      fr: { translation: fr },
      es: { translation: es },
      pt: { translation: pt },
      ko: { translation: ko },
    } satisfies Record<AppLanguage, { translation: typeof zhCN }>,
    fallbackLng: 'zh-CN',
    supportedLngs: [...SUPPORTED_LOCALES],
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: LANGUAGE_STORAGE_KEY,
      caches: ['localStorage'],
    },
    interpolation: { escapeValue: false },
  })
  for (const language of SUPPORTED_LOCALES) {
    i18n.addResourceBundle(language, 'artStyles', artStyleMessages[language])
  }

  const syncDocumentLang = () => {
    document.documentElement.lang = i18n.language
    document.title = i18n.t('common.productName')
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
