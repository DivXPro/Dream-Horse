export type AssetNameTranslations = {
  en: string
  'zh-CN'?: string
}

export function localizedAssetName(
  name: string,
  translations: AssetNameTranslations | undefined,
  language: string,
): string {
  if (!translations) return name
  return language.toLowerCase().startsWith('zh')
    ? translations['zh-CN'] ?? translations.en
    : translations.en
}
