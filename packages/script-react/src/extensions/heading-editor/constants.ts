import type { DramaPrimaryLanguage, IntExt } from '@dreamloom/script-core'
import { tEditor } from '../../i18n/index.js'

/** I/O marker values in presentation order. */
export const INT_EXT_VALUES: readonly IntExt[] = ['INT', 'EXT', 'INT_EXT', 'EXT_INT']

/**
 * @deprecated zh-static snapshot kept for compat; display code should use
 * `intExtOptions()` (language-reactive) instead.
 */
export const INT_EXT_OPTIONS: { label: string; value: IntExt }[] = [
  { label: '内', value: 'INT' },
  { label: '外', value: 'EXT' },
  { label: '内外', value: 'INT_EXT' },
  { label: '外内', value: 'EXT_INT' },
]

/** Chrome label key for an I/O marker value (picker options + heading segment). */
export const intExtLabelKey = (value: IntExt) =>
  value === 'EXT'
    ? 'heading.intExt.ext'
    : value === 'INT_EXT'
      ? 'heading.intExt.intExt'
      : value === 'EXT_INT'
        ? 'heading.intExt.extInt'
        : 'heading.intExt.int'

/** Language-aware I/O marker label for read-only display. */
export function intExtLabel(value: IntExt, language?: DramaPrimaryLanguage): string {
  return tEditor(intExtLabelKey(value), language)
}

/** Language-aware I/O marker options for the heading picker. */
export function intExtOptions(language?: DramaPrimaryLanguage): { label: string; value: IntExt }[] {
  return INT_EXT_VALUES.map((value) => ({ value, label: intExtLabel(value, language) }))
}

/**
 * Structured scene-heading time-of-day options, in display order. These are
 * document VALUES (stored in the heading text), not display labels — they
 * must stay stable across languages.
 *
 * Absolute times first, then the relative markers screenplays use when a scene
 * follows the previous one (`CONTINUOUS`, `LATER`, `MOMENTS LATER`,
 * `SAME TIME`): those only make sense against the preceding scene, but they
 * belong in the same picker — that is where a writer looks for the time field
 * of a heading, and typing them by hand would store untranslatable free text.
 */
export const TIME_OF_DAY_OPTIONS = [
  '日',
  '夜',
  '黄昏',
  '黎明',
  '清晨',
  '午后',
  '连续',
  '稍后',
  '片刻之后',
  '同时',
]

/**
 * Canonical time-of-day buckets the display layer can translate. A heading's
 * time of day is free-form text, not an enum: the picker only offers the
 * presets above, but an agent writes 「晨」/「昏」, an imported script says
 * 「凌晨」, and an English draft says `NIGHT` or `MOMENTS LATER`. Every known
 * spelling folds onto one bucket at render time; the stored text never
 * changes.
 */
export type TimeOfDayKey =
  | 'day'
  | 'night'
  | 'dawn'
  | 'morning'
  | 'noon'
  | 'afternoon'
  | 'dusk'
  | 'evening'
  | 'midnight'
  | 'lateNight'
  | 'continuous'
  | 'later'
  | 'momentsLater'
  | 'sameTime'

/** Stored spelling → bucket. Keys are normalized (see `normalizeTimeOfDay`). */
const TIME_OF_DAY_ALIASES: Record<string, TimeOfDayKey> = {
  '日': 'day',
  '白天': 'day',
  '白日': 'day',
  '日间': 'day',
  DAY: 'day',
  DAYTIME: 'day',
  '夜': 'night',
  '夜晚': 'night',
  '夜里': 'night',
  '夜间': 'night',
  NIGHT: 'night',
  NIGHTTIME: 'night',
  '黎明': 'dawn',
  '破晓': 'dawn',
  '拂晓': 'dawn',
  '日出': 'dawn',
  DAWN: 'dawn',
  SUNRISE: 'dawn',
  '清晨': 'morning',
  '晨': 'morning',
  '早晨': 'morning',
  '早上': 'morning',
  '上午': 'morning',
  MORNING: 'morning',
  '正午': 'noon',
  '中午': 'noon',
  NOON: 'noon',
  MIDDAY: 'noon',
  '午后': 'afternoon',
  '下午': 'afternoon',
  AFTERNOON: 'afternoon',
  '黄昏': 'dusk',
  '昏': 'dusk',
  '傍晚': 'dusk',
  '薄暮': 'dusk',
  '暮色': 'dusk',
  DUSK: 'dusk',
  SUNSET: 'dusk',
  TWILIGHT: 'dusk',
  'MAGIC HOUR': 'dusk',
  '晚上': 'evening',
  '晚间': 'evening',
  '入夜': 'evening',
  EVENING: 'evening',
  '午夜': 'midnight',
  '半夜': 'midnight',
  '子夜': 'midnight',
  MIDNIGHT: 'midnight',
  '深夜': 'lateNight',
  '凌晨': 'lateNight',
  'LATE NIGHT': 'lateNight',
  '连续': 'continuous',
  CONTINUOUS: 'continuous',
  '稍后': 'later',
  LATER: 'later',
  '片刻之后': 'momentsLater',
  'MOMENT LATER': 'momentsLater',
  'MOMENTS LATER': 'momentsLater',
  '同时': 'sameTime',
  'SAME TIME': 'sameTime',
}

/** Trim, collapse inner whitespace, uppercase ASCII so `night` = `NIGHT`. */
const normalizeTimeOfDay = (value: string): string =>
  value.trim().replace(/\s+/g, ' ').toUpperCase()

/** The bucket a stored value folds onto, if the spelling is known. */
export function timeOfDayBucket(value: string): TimeOfDayKey | null {
  return TIME_OF_DAY_ALIASES[normalizeTimeOfDay(value)] ?? null
}

/** Chrome label key for a stored time-of-day value (unknown → `day`). */
export const timeOfDayLabelKey = (value: string) =>
  `heading.timeOfDay.${timeOfDayBucket(value) ?? 'day'}`

/** Whether a stored value is one of the preset, translatable choices. */
export const isPresetTimeOfDay = (value: string): boolean =>
  TIME_OF_DAY_OPTIONS.includes(value)

/**
 * The preset the picker should show as selected for a stored value: the value
 * itself when it already is a preset, otherwise the preset sharing its bucket
 * (an agent's 「晨」 presents as 「清晨」). `null` when nothing matches — the
 * caller then offers the raw value as its own row.
 */
export function presetTimeOfDayFor(value: string, language?: DramaPrimaryLanguage): string | null {
  if (isPresetTimeOfDay(value)) return value
  const bucket = timeOfDayBucket(value)
  if (bucket !== null) return TIME_OF_DAY_OPTIONS.find((option) => timeOfDayBucket(option) === bucket) ?? null
  if (!language) return null
  const normalized = normalizeTimeOfDay(value)
  return TIME_OF_DAY_OPTIONS.find((option) => normalizeTimeOfDay(timeOfDayLabel(option, language)) === normalized) ?? null
}

/**
 * Language-aware display label for a stored time-of-day value. Known
 * spellings (presets, common Chinese synonyms, English screenplay tokens) are
 * translated; anything else is shown verbatim so custom wording stays truthful.
 */
export function timeOfDayLabel(value: string, language?: DramaPrimaryLanguage): string {
  const bucket = timeOfDayBucket(value)
  return bucket === null ? value : tEditor(`heading.timeOfDay.${bucket}`, language)
}

/** Language-aware time-of-day picker options; values stay canonical. */
export function timeOfDayOptions(language?: DramaPrimaryLanguage): { value: string; label: string }[] {
  return TIME_OF_DAY_OPTIONS.map((value) => ({ value, label: timeOfDayLabel(value, language) }))
}
