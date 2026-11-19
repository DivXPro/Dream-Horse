export const AGENT_LOCALES = ['zh-CN', 'en', 'ja', 'ru'] as const;

export type AgentLocale = (typeof AGENT_LOCALES)[number];

/**
 * Narrow an untrusted value (e.g. a request body field) to an {@link AgentLocale}.
 * Unlike {@link resolveAgentLocale} this never falls back — the caller decides
 * whether to reject the value or resolve a locale from another source.
 */
export function isAgentLocale(value: unknown): value is AgentLocale {
  return typeof value === 'string' && (AGENT_LOCALES as readonly string[]).includes(value);
}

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
