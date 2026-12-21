import { canonicalShotSetting, SHOT_SETTING_FIELDS } from '@dreamloom/script-core'
import type { ShotSettingKey } from '@dreamloom/script-core'
import type { TFunction } from 'i18next'

export { canonicalShotSetting, SHOT_SETTING_FIELDS, SHOT_SETTING_KEYS } from '@dreamloom/script-core'
export type { ShotSettingKey } from '@dreamloom/script-core'

export function shotSettingLabel(key: ShotSettingKey, value: string, t: TFunction): string {
  const field = SHOT_SETTING_FIELDS.find((item) => item.key === key)!
  const canonical = canonicalShotSetting(key, value)
  const index = (field.options as readonly string[]).indexOf(canonical)
  if (index === -1) return value
  const labels = t(`storyboard.shotSettings.options.${key}`, {
    returnObjects: true,
  }) as unknown as string[]
  return labels[index] ?? value
}
