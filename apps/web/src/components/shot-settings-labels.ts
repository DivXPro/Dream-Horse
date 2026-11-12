import type { TFunction } from 'i18next'

/**
 * Canonical camera-setting fields. Option values double as stored shot data,
 * so they stay the (zh) vocabulary strings persisted on the shot; locale
 * bundles hold the per-language display labels in the same order under
 * `storyboard.shotSettings.options.<key>`, and an index-pinning test keeps the
 * two aligned. Every display path resolves stored values through
 * `shotSettingLabel()`, and every write coming from outside the picker (the
 * agent's shot tools) is folded onto a stored option by
 * `canonicalShotSetting()` first — a value outside the vocabulary cannot be
 * translated for the English UI.
 */
export const SHOT_SETTING_FIELDS = [
  {
    key: 'framing',
    options: ['大远景 (ELS)', '远景 (LS)', '全景 (FS)', '中景 (MS)', '中近景 (MCU)', '近景 (CU)', '特写 (ECU)'],
  },
  {
    key: 'angle',
    options: ['平视', '仰拍', '俯拍', '鸟瞰', '过肩', '主观', '倾斜'],
  },
  {
    key: 'movement',
    options: ['固定', '推', '拉', '摇', '移', '跟', '升降', '环绕', '手持'],
  },
  {
    key: 'lens',
    options: ['14mm', '18mm', '24mm', '35mm', '50mm', '85mm', '135mm'],
  },
] as const

export type ShotSettingKey = (typeof SHOT_SETTING_FIELDS)[number]['key']

/** Fixed field order for tag/chip lists (framing → angle → movement → lens). */
export const SHOT_SETTING_KEYS = SHOT_SETTING_FIELDS.map((field) => field.key) as [
  ShotSettingKey,
  ...ShotSettingKey[],
]

/**
 * Localized display label for a stored canonical value. Values outside the
 * predefined list (older or hand-edited data) pass through unchanged so they
 * render truthfully.
 */
export function shotSettingLabel(key: ShotSettingKey, value: string, t: TFunction): string {
  const field = SHOT_SETTING_FIELDS.find((item) => item.key === key)!
  // Legacy rows and un-normalized agent writes land here too: resolve the alias
  // first so 全景 renders as "Full shot (FS)" instead of leaking Chinese into
  // an English table. Stored data is untouched by this read.
  const canonical = canonicalShotSetting(key, value)
  const index = (field.options as readonly string[]).indexOf(canonical)
  if (index === -1) return value
  const labels = t(`storyboard.shotSettings.options.${key}`, {
    returnObjects: true,
  }) as unknown as string[]
  return labels[index] ?? value
}

/** Compare as written: trimmed, ASCII-uppercased, full-width parens folded. */
const normalizeValue = (value: string): string =>
  value
    .trim()
    .replace(/[（(]/g, '(')
    .replace(/[)）]/g, ')')
    .replace(/\s*\(\s*/g, '(')
    .replace(/\s*\)/g, ')')
    .replace(/\s+/g, ' ')
    .toUpperCase()

/** “全景 (FS)” → name “全景”, abbreviation “FS”. */
function splitOption(option: string): { name: string; abbr: string } {
  const match = /^(.*?)\s*\(\s*(.+?)\s*\)$/.exec(option.trim())
  return match
    ? { name: match[1]!.trim(), abbr: match[2]!.trim() }
    : { name: option.trim(), abbr: '' }
}

/** Per-field lookup: canonical option, bare name and abbreviation all resolve. */
const canonicalIndex = new Map<ShotSettingKey, Map<string, string>>()

function indexFor(key: ShotSettingKey): Map<string, string> {
  const cached = canonicalIndex.get(key)
  if (cached) return cached
  const field = SHOT_SETTING_FIELDS.find((item) => item.key === key)!
  const index = new Map<string, string>()
  for (const option of field.options as readonly string[]) {
    const { name, abbr } = splitOption(option)
    index.set(normalizeValue(option), option)
    index.set(normalizeValue(name), option)
    if (abbr !== '') index.set(normalizeValue(abbr), option)
  }
  canonicalIndex.set(key, index)
  return index
}

/**
 * Fold a shot-setting value written by an untrusted source onto the canonical
 * stored option. The agent's tool descriptions tell it to use the short preset
 * names (全景 / 中景 / 特写) while the shot vocabulary carries the abbreviation
 * suffix (全景 (FS)); storing the short form makes the value untranslatable on
 * the display layer and invisible to the shot-settings select. Unknown values
 * pass through untouched — a free-form camera note is still the writer's.
 */
export function canonicalShotSetting(key: ShotSettingKey, value: string): string {
  const normalized = normalizeValue(value)
  if (normalized === '') return value
  return indexFor(key).get(normalized) ?? value
}
