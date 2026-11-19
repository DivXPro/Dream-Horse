import type { AgentLocale } from './locale.js'

/**
 * Model-facing copy that ships a Chinese and an English variant. Japanese and
 * Russian requests fall back to English here on purpose: these strings instruct
 * the model (tool descriptions, planner prompts), and models read English
 * reliably — only the user-visible persona and guides carry ja/ru copy, so a
 * missing ja/ru entry must never break type-checking at dozens of call sites.
 */
export type LocalizedText = Partial<Record<AgentLocale, string>> & {
  'zh-CN': string
  en: string
}

/** Resolve one variant, falling back to English for unsupported languages. */
export const pick = (text: LocalizedText, locale: AgentLocale): string => text[locale] ?? text.en
