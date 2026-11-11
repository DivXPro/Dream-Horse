import type { IntExt } from '@dreamloom/script-core'
import { tEditor } from '../../i18n/index.js'

/** I/O marker values in presentation order. */
export const INT_EXT_VALUES: readonly IntExt[] = ['INT', 'EXT', 'INT_EXT']

/**
 * @deprecated zh-static snapshot kept for compat; display code should use
 * `intExtOptions()` (language-reactive) instead.
 */
export const INT_EXT_OPTIONS: { label: string; value: IntExt }[] = [
  { label: '内', value: 'INT' },
  { label: '外', value: 'EXT' },
  { label: '内外', value: 'INT_EXT' },
]

/** Chrome label key for an I/O marker value (picker options + heading segment). */
export const intExtLabelKey = (value: IntExt) =>
  value === 'EXT'
    ? 'heading.intExt.ext'
    : value === 'INT_EXT'
      ? 'heading.intExt.intExt'
      : 'heading.intExt.int'

/** Language-aware I/O marker options for the heading picker. */
export function intExtOptions(): { label: string; value: IntExt }[] {
  return INT_EXT_VALUES.map((value) => ({ value, label: tEditor(intExtLabelKey(value)) }))
}

/**
 * Structured scene-heading time-of-day options, in display order. These are
 * document VALUES (stored in the heading text), not display labels — they
 * must stay stable across languages.
 */
export const TIME_OF_DAY_OPTIONS = ['日', '夜', '黄昏', '黎明', '清晨', '午后']
