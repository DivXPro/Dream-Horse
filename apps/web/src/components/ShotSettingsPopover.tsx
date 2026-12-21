import { useId, useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { useTranslation } from '@/i18n/index.js'
import {
  SHOT_SETTING_FIELDS,
  canonicalShotSetting,
  shotSettingLabel,
  type ShotSettingKey,
} from './shot-settings-labels.js'

// Re-exported for the index-pinning test: locale optionLabel arrays must stay
// same-length and order-aligned with these canonical (zh) option arrays.
export { SHOT_SETTING_FIELDS as FIELDS }

type SettingsKey = ShotSettingKey

/** Select item value standing in for "no value" (blank deletes the field). */
const NONE = '__none__'

/**
 * Fold the four camera settings into a full Shot: blank values remove the
 * field (the schema treats them as optional, never empty strings).
 */
export function applyShotSettings(shot: Shot, values: Record<SettingsKey, string>): Shot {
  const next = { ...shot }
  for (const { key } of SHOT_SETTING_FIELDS) {
    const value = values[key].trim()
    if (value === '') delete next[key]
    else next[key] = value
  }
  return next
}

/**
 * The shot's camera settings (景别/机位/运动/焦距) picked from predefined
 * film-vocabulary options in a popover anchored to the given trigger — Laper
 * exposes these as selectable values rather than free text. Each select also
 * offers 未设置 to clear the field. Selections seed on open and commit once
 * on close.
 */
export function ShotSettingsPopover({
  shot,
  onSave,
  children,
}: {
  shot: Shot
  /** Commit with the full updated shot (cleared fields removed). */
  onSave(next: Shot): void
  /** Trigger element, rendered as the popover anchor. */
  children: React.ReactElement
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const { t } = useTranslation()
  const [values, setValues] = useState<Record<SettingsKey, string>>({
    framing: '',
    angle: '',
    movement: '',
    lens: '',
  })

  const handleOpenChange = (next: boolean) => {
    if (next) {
      // Seed canonical: a row written before ingest normalization (the agent's
      // short 全景) opens on the real option instead of a one-off raw entry,
      // and saving any other field rewrites it canonical.
      setValues({
        framing: shot.framing === undefined ? '' : canonicalShotSetting('framing', shot.framing),
        angle: shot.angle === undefined ? '' : canonicalShotSetting('angle', shot.angle),
        movement: shot.movement === undefined ? '' : canonicalShotSetting('movement', shot.movement),
        lens: shot.lens === undefined ? '' : canonicalShotSetting('lens', shot.lens),
      })
    } else {
      const nextShot = applyShotSettings(shot, values)
      const changed = SHOT_SETTING_FIELDS.some(({ key }) => (nextShot[key] ?? '') !== (shot[key] ?? ''))
      if (changed) onSave(nextShot)
    }
    setOpen(next)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger render={children} />
      <PopoverContent data-testid="shot-settings-popover" align="end">
        <PopoverTitle>{t('storyboard.shotSettings.title')}</PopoverTitle>
        <div className="mt-3 flex flex-col gap-3">
          {SHOT_SETTING_FIELDS.map(({ key, options }) => {
            const current = values[key]
            const label = t(`storyboard.shotSettings.fields.${key}`)
            const labelId = `${id}-${key}`
            // A stored value outside the predefined list stays selectable so
            // it renders truthfully and survives an unrelated edit.
            const items =
              current && !(options as readonly string[]).includes(current)
                ? [current, ...options]
                : [...options]
            return (
              <div key={key} className="flex min-w-0 flex-col gap-1.5">
                <span id={labelId} className="text-xs font-medium text-muted-foreground">{label}</span>
                <Select
                  value={current === '' ? NONE : current}
                  onValueChange={(next) =>
                    setValues((prev) => ({ ...prev, [key]: next === NONE ? '' : next }))
                  }
                >
                  <SelectTrigger
                    aria-labelledby={labelId}
                    size="sm"
                    className="min-h-8 w-full py-1.5 whitespace-normal data-[size=sm]:h-auto"
                  >
                    {/* Render the label ourselves: Select.Value would show the
                        raw NONE sentinel for the cleared state. */}
                    <span className={`min-w-0 flex-1 text-left [overflow-wrap:anywhere] ${current === '' ? 'text-muted-foreground' : ''}`}>
                      {current === '' ? t('storyboard.shotSettings.none') : shotSettingLabel(key, current, t)}
                    </span>
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectItem value={NONE}>{t('storyboard.shotSettings.none')}</SelectItem>
                    {items.map((option) => (
                      <SelectItem key={option} value={option}>
                        <span className="whitespace-normal [overflow-wrap:anywhere]">{shotSettingLabel(key, option, t)}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
