import type { TFunction } from 'i18next'

/**
 * Canonical camera-setting fields. Option values double as stored shot data,
 * so they stay the (zh) vocabulary strings persisted on the shot; locale
 * bundles hold the per-language display labels in the same order under
 * `storyboard.shotSettings.options.<key>`, and an index-pinning test keeps the
 * two aligned. Every display path resolves stored values through
 * `shotSettingLabel()`; stored values and prompt/brief payloads never go
 * through this mapping.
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
  const index = (field.options as readonly string[]).indexOf(value)
  if (index === -1) return value
  const labels = t(`storyboard.shotSettings.options.${key}`, {
    returnObjects: true,
  }) as unknown as string[]
  return labels[index] ?? value
}
