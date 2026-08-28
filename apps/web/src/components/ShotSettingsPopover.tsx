import { useState } from 'react'
import type { Shot } from '@dreamloom/script-core'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'

const FIELDS = [
  { key: 'framing', label: '景别', placeholder: '如 中近景 (MCU)' },
  { key: 'angle', label: '机位', placeholder: '如 平视' },
  { key: 'movement', label: '运动', placeholder: '如 固定' },
  { key: 'lens', label: '焦距', placeholder: '如 50mm' },
] as const

type SettingsKey = (typeof FIELDS)[number]['key']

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
 * The shot's camera settings (景别/机位/运动/焦距) edited in a popover
 * anchored to the given trigger — instead of Laper's always-visible pill
 * strip or the old edit drawer. Fields seed on open and commit once on
 * close. Deleting the shot lives in the card's 更多 menu, not here.
 */
export function ShotSettingsPopover({
  shot,
  onSave,
  children,
}: {
  shot: Shot
  /** Commit with the full updated shot (blank fields removed). */
  onSave(next: Shot): void
  /** Trigger element, rendered as the popover anchor. */
  children: React.ReactElement
}) {
  const [open, setOpen] = useState(false)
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

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger render={children} />
      <PopoverContent data-testid="shot-settings-popover" align="end">
        <PopoverTitle>镜头设置</PopoverTitle>
        <div className="mt-3 flex flex-col gap-2.5">
          {FIELDS.map(({ key, label, placeholder }) => (
            <div key={key} className="flex items-center gap-2">
              <label
                htmlFor={`shot-${shot.id}-${key}-input`}
                className="w-10 shrink-0 text-xs text-muted-foreground"
              >
                {label}
              </label>
              <Input
                id={`shot-${shot.id}-${key}-input`}
                value={values[key]}
                placeholder={placeholder}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [key]: event.target.value }))
                }
              />
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
