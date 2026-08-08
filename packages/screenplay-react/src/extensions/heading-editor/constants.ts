import type { IntExt } from '@dreamloom/screenplay-core'

/** Structured scene-heading I/O marker options, in presentation order. */
export const INT_EXT_OPTIONS: { label: string; value: IntExt }[] = [
  { label: '内', value: 'INT' },
  { label: '外', value: 'EXT' },
  { label: '内外', value: 'INT_EXT' },
]

/** Structured scene-heading time-of-day options, in display order. */
export const TIME_OF_DAY_OPTIONS = ['日', '夜', '黄昏', '黎明', '清晨', '午后']
