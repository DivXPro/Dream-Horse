export type AgentLocale = 'zh-CN' | 'en';

/**
 * Resolve the app agent locale from an HTTP Accept-Language header value.
 * `en`/`en-*` (case-insensitive) resolve to `'en'`; anything else
 * (including undefined, empty string, other languages) falls back to `'zh-CN'`.
 */
export function resolveAgentLocale(acceptLanguage: string | undefined): AgentLocale {
  if (!acceptLanguage) return 'zh-CN';
  const primary = acceptLanguage.split(',')[0]?.trim().toLowerCase() ?? '';
  return primary === 'en' || primary.startsWith('en-') ? 'en' : 'zh-CN';
}
