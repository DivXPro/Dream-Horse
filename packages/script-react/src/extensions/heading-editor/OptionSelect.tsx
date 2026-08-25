import { useEffect, useRef, useState } from 'react'
import { Select } from '@base-ui/react/select'
import type { ComponentType } from 'react'

export type OptionItem = { value: string; label: string; description?: string }

export type OptionSelectProps = {
  options: readonly OptionItem[]
  value: string
  ariaLabel: string
  onChange: (value: string) => void
  /** Any close (select, Esc, outside press) ends the field's editing state. */
  onClose: () => void
  /** Placeholder shown on the trigger (with the placeholder style) when the value is empty. */
  placeholder?: string
}

/**
 * Fixed-option editor for a heading segment. The trigger keeps the segment's
 * plain-text look and the option list opens in a popup BELOW the segment
 * instead of swapping the text for a native `<select>`. The popup portals to
 * document.body — it must not live inside the rendered heading content, where
 * it would stretch the line and be clipped by the overlay's overflow. The node
 * view's focusout logic treats focus inside `.dl-option-popup` as internal.
 * Only an actual pick applies a change (`onChange`); every close path reports
 * `onClose`.
 */
export function OptionSelect({
  options,
  value,
  ariaLabel,
  onChange,
  onClose,
  placeholder,
}: OptionSelectProps) {
  const empty = value === '' && placeholder !== undefined
  const label =
    options.find((option) => option.value === value)?.label ??
    (value === '' ? (placeholder ?? '') : value)

  // There is no search input in this picker, so keyboard use needs an option
  // focused: with no current value (a freshly opened blank field), focus the
  // first option on open. With a value, Base UI's default (focus the selected
  // item) is already right. The popup mounts asynchronously through the
  // portal, so retry briefly until the list is there.
  const [open, setOpen] = useState(true)
  const popupRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open || value !== '') return
    let cancelled = false
    let tries = 0
    const tryFocus = () => {
      if (cancelled) return
      const first = popupRef.current?.querySelector<HTMLElement>('.dl-option-item')
      if (first) {
        first.focus()
        return
      }
      if ((tries += 1) < 15) setTimeout(tryFocus, 20)
    }
    tryFocus()
    return () => {
      cancelled = true
    }
  }, [open, value])

  return (
    <Select.Root
      value={value}
      defaultOpen
      onValueChange={(next) => {
        if (typeof next === 'string') onChange(next)
      }}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) onClose()
      }}
    >
      <Select.Trigger
        className={
          empty
            ? 'dl-option-select-trigger dl-heading-segment-placeholder'
            : 'dl-option-select-trigger'
        }
        aria-label={ariaLabel}
      >
        {label}
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          side="bottom"
          align="start"
          sideOffset={4}
          alignItemWithTrigger={false}
          className="dl-option-positioner"
        >
          <Select.Popup ref={popupRef} className="dl-option-popup">
            <Select.List className="dl-option-list">
              {options.map((option) => (
                <Select.Item
                  key={option.value}
                  value={option.value}
                  className="dl-option-item"
                >
                  <Select.ItemText className="dl-option-item-label">
                    {option.label}
                  </Select.ItemText>
                  {/* Optional second line (transition kind explanations):
                      injected pickers may ignore the field. */}
                  {option.description !== undefined && (
                    <span className="dl-option-item-desc">{option.description}</span>
                  )}
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}

/** Component type for an externally injected option picker. */
export type OptionSelectComponent = ComponentType<OptionSelectProps>
