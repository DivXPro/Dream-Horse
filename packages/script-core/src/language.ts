export const DRAMA_PRIMARY_LANGUAGES = ['zh-CN', 'en', 'ja', 'ru', 'fr', 'es', 'pt', 'ko'] as const
export type DramaPrimaryLanguage = (typeof DRAMA_PRIMARY_LANGUAGES)[number]

/**
 * The language of a drama's creative content.
 *
 * `latin` means the screenplay uses a Latin-script language we cannot identify
 * further without a full language detector (for example English, French, or
 * Spanish). Creative output must then follow the screenplay text itself.
 */
export const DRAMA_CONTENT_LANGUAGES = [...DRAMA_PRIMARY_LANGUAGES, 'latin'] as const

export type DramaContentLanguage = (typeof DRAMA_CONTENT_LANGUAGES)[number]

/** Selects the language of the static image and video prompt templates. */
export function composePromptLanguage(language?: DramaContentLanguage): Exclude<DramaContentLanguage, 'latin' | 'fr' | 'es' | 'pt'> {
  switch (language) {
    case 'latin':
    case 'fr':
    case 'es':
    case 'pt':
      return 'en'
    default:
      return language ?? 'zh-CN'
  }
}

export function isDramaPrimaryLanguage(value: unknown): value is DramaPrimaryLanguage {
  return typeof value === 'string' && (DRAMA_PRIMARY_LANGUAGES as readonly string[]).includes(value)
}

export function isDramaContentLanguage(value: unknown): value is DramaContentLanguage {
  return value === 'latin' || isDramaPrimaryLanguage(value)
}

const ENGLISH_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'but',
  'by',
  'for',
  'from',
  'had',
  'has',
  'have',
  'he',
  'her',
  'his',
  'i',
  'in',
  'is',
  'it',
  'my',
  'not',
  'of',
  'on',
  'or',
  'she',
  'that',
  'the',
  'their',
  'them',
  'they',
  'this',
  'to',
  'was',
  'we',
  'were',
  'what',
  'when',
  'with',
  'you',
])

function countMatches(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0
}

/**
 * A deliberately lightweight detector for the scripts DreamHorse supports.
 * It looks at the whole drama text, not at a single scene, so one odd line
 * cannot flip the output language. Unknown scripts return `undefined` and
 * callers keep their existing locale behaviour.
 */
export function detectDramaContentLanguage(text: string): DramaContentLanguage | undefined {
  const normalized = text.normalize('NFKC')
  const latin = countMatches(normalized, /[A-Za-z]/g)
  const han = countMatches(normalized, /\p{Script=Han}/gu)
  const kana = countMatches(normalized, /[\p{Script=Hiragana}\p{Script=Katakana}]/gu)
  const hangul = countMatches(normalized, /\p{Script=Hangul}/gu)
  const cyrillic = countMatches(normalized, /\p{Script=Cyrillic}/gu)
  const total = latin + han + kana + hangul + cyrillic

  if (total < 20) return undefined

  // Japanese uses Han plus kana. A small kana share is enough to distinguish it
  // from Chinese, while incidental kana in a Chinese script stays negligible.
  if (kana >= 4 && kana / (han + kana) >= 0.02) {
    return 'ja'
  }

  if (hangul >= 4 && hangul >= han && hangul >= cyrillic) {
    return 'ko'
  }

  if (cyrillic >= 4 && cyrillic >= latin && cyrillic >= han && cyrillic >= hangul) {
    return 'ru'
  }

  if (han >= 4 && han >= latin) {
    return 'zh-CN'
  }

  if (latin >= 4 && latin >= total * 0.6) {
    const words = normalized.toLowerCase().match(/[\p{Letter}']+/gu) ?? []
    if (words.length >= 20) {
      const hits = words.filter((word) => ENGLISH_STOPWORDS.has(word)).length
      return hits / words.length >= 0.1 ? 'en' : 'latin'
    }
    return 'latin'
  }

  return undefined
}
