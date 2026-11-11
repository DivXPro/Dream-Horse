import { useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { useTranslation } from '@/i18n/index.js'

/**
 * The four camera settings and their predefined film-vocabulary options.
 * Option values double as stored shot data, so they stay value-only here;
 * labels resolve per locale at render time. Exported for the index-pinning
 * test: locale optionLabel arrays must stay same-length and order-aligned
 * with these canonical (zh) option arrays.
 */
export const FIELDS = [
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

type SettingsKey = (typeof FIELDS)[number]['key']

/** Select item value standing in for "no value" (blank deletes the field). */
const NONE = '__none__'

/**
 * Fold the four camera settings into a full Shot: blank values remove the
 * field (the schema treats them as optional, never empty strings).
 */
export function applyShotSettings(shot: Shot, values: Record<SettingsKey, string>): Shot {
  const next = { ...shot }
  for (const { key } of FIELDS) {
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
 * on close. Deleting the shot lives in the card's 更多 menu, not here.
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
  const { t } = useTranslation()
  const [values, setValues] = useState<Record<SettingsKey, string>>({
    framing: '',
    angle: '',
    movement: '',
    lens: '',
  })

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setValues({
        framing: shot.framing ?? '',
        angle: shot.angle ?? '',
        movement: shot.movement ?? '',
        lens: shot.lens ?? '',
      })
    } else {
      const nextShot = applyShotSettings(shot, values)
      const changed = FIELDS.some(({ key }) => (nextShot[key] ?? '') !== (shot[key] ?? ''))
      if (changed) onSave(nextShot)
    }
    setOpen(next)
  }

  // Stored values are the canonical (zh) option strings persisted on the shot;
  // the locale bundle holds the per-language display labels in the same order.
  const optionLabel = (key: SettingsKey, value: string): string => {
    const field = FIELDS.find((item) => item.key === key)!
    const index = (field.options as readonly string[]).indexOf(value)
    if (index === -1) return value
    const labels = t(`storyboard.shotSettings.options.${key}`, {
      returnObjects: true,
    }) as unknown as string[]
    return labels[index] ?? value
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger render={children} />
      <PopoverContent data-testid="shot-settings-popover" align="end">
        <PopoverTitle>{t('storyboard.shotSettings.title')}</PopoverTitle>
        <div className="mt-3 flex flex-col gap-2.5">
          {FIELDS.map(({ key, options }) => {
            const current = values[key]
            const label = t(`storyboard.shotSettings.fields.${key}`)
            // A stored value outside the predefined list stays selectable so
            // it renders truthfully and survives an unrelated edit.
            const items =
              current && !(options as readonly string[]).includes(current)
                ? [current, ...options]
                : [...options]
            return (
              <div key={key} className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-xs text-muted-foreground">{label}</span>
                <Select
                  value={current === '' ? NONE : current}
                  onValueChange={(next) =>
                    setValues((prev) => ({ ...prev, [key]: next === NONE ? '' : next }))
                  }
                >
                  <SelectTrigger aria-label={label} size="sm" className="flex-1">
                    {/* Render the label ourselves: Select.Value would show the
                        raw NONE sentinel for the cleared state. */}
                    <span className={`flex flex-1 text-left ${current === '' ? 'text-muted-foreground' : ''}`}>
                      {current === '' ? t('storyboard.shotSettings.none') : optionLabel(key, current)}
                    </span>
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectItem value={NONE}>{t('storyboard.shotSettings.none')}</SelectItem>
                    {items.map((option) => (
                      <SelectItem key={option} value={option}>
                        {optionLabel(key, option)}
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
