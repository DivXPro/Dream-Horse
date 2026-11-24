export const AGENT_LOCALES = ['zh-CN', 'en', 'ja', 'ru', 'fr', 'es', 'pt', 'ko'] as const;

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
 * Use the language subtag from the first preference. Chinese variants and
 * unsupported languages fall back to the app's default, Simplified Chinese.
 */
export function resolveAgentLocale(acceptLanguage: string | undefined): AgentLocale {
  const language = acceptLanguage?.split(/[,;-]/, 1)[0]?.trim().toLowerCase();
  return isAgentLocale(language) ? language : 'zh-CN';
}
