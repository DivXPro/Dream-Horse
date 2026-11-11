import type { IntExt } from '@dreamloom/script-core'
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
export function intExtLabel(value: IntExt): string {
  return tEditor(intExtLabelKey(value))
}

/** Language-aware I/O marker options for the heading picker. */
export function intExtOptions(): { label: string; value: IntExt }[] {
  return INT_EXT_VALUES.map((value) => ({ value, label: intExtLabel(value) }))
}

/**
 * Structured scene-heading time-of-day options, in display order. These are
 * document VALUES (stored in the heading text), not display labels — they
 * must stay stable across languages.
 */
export const TIME_OF_DAY_OPTIONS = ['日', '夜', '黄昏', '黎明', '清晨', '午后']

/** Chrome label key for a preset time-of-day value. */
export const timeOfDayLabelKey = (value: string) =>
  value === '夜'
    ? 'heading.timeOfDay.night'
    : value === '黄昏'
      ? 'heading.timeOfDay.dusk'
      : value === '黎明'
        ? 'heading.timeOfDay.dawn'
        : value === '清晨'
          ? 'heading.timeOfDay.morning'
          : value === '午后'
            ? 'heading.timeOfDay.afternoon'
            : 'heading.timeOfDay.day'

/** Whether a stored value is one of the preset, translatable choices. */
export const isPresetTimeOfDay = (value: string): boolean =>
  TIME_OF_DAY_OPTIONS.includes(value)

/**
 * Language-aware display label for a stored time-of-day value. Custom
 * free-form values (not in the preset list) are shown verbatim.
 */
export function timeOfDayLabel(value: string): string {
  return isPresetTimeOfDay(value) ? tEditor(timeOfDayLabelKey(value)) : value
}

/** Language-aware time-of-day picker options; values stay canonical. */
export function timeOfDayOptions(): { value: string; label: string }[] {
  return TIME_OF_DAY_OPTIONS.map((value) => ({ value, label: timeOfDayLabel(value) }))
}
