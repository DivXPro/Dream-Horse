export type AgentLocale = 'zh-CN' | 'en' | 'ja' | 'ru';

/**
 * Resolve the app agent locale from an HTTP Accept-Language header value.
 * `zh*` → `'zh-CN'`, `en*` → `'en'`, `ja*` → `'ja'`, `ru*` → `'ru'`, comparing
 * the primary tag case-insensitively. Anything else (including undefined or an
 * empty string) falls back to `'zh-CN'`, the app's default language.
 */
export function resolveAgentLocale(acceptLanguage: string | undefined): AgentLocale {
  if (!acceptLanguage) return 'zh-CN';
  const primary = acceptLanguage.split(',')[0]?.trim().toLowerCase() ?? '';
  if (primary === 'zh' || primary.startsWith('zh-')) return 'zh-CN';
  if (primary === 'en' || primary.startsWith('en-')) return 'en';
  if (primary === 'ja' || primary.startsWith('ja-')) return 'ja';
  if (primary === 'ru' || primary.startsWith('ru-')) return 'ru';
  return 'zh-CN';
}
