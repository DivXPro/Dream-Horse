import { Select } from '@base-ui/react/select'

export type OptionItem = { value: string; label: string }

type Props = {
  options: readonly OptionItem[]
  value: string
  ariaLabel: string
  onChange: (value: string) => void
  /** Any close (select, Esc, outside press) ends the field's editing state. */
  onClose: () => void
}

/**
 * Fixed-option editor for a heading segment. The trigger keeps the segment's
 * plain-text look and the option list opens in a popup BELOW the segment
 * instead of swapping the text for a native `<select>`. No Portal: the popup
 * renders inside the node view wrapper, so the wrapper's focusout editing
 * logic keeps seeing the focus as internal. Only an actual pick applies a
 * change (`onChange`); every close path reports `onClose`.
 */
export function OptionSelect({ options, value, ariaLabel, onChange, onClose }: Props) {
  const label = options.find((option) => option.value === value)?.label ?? value
  return (
    <Select.Root
      value={value}
      defaultOpen
      onValueChange={(next) => {
        if (typeof next === 'string') onChange(next)
      }}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Select.Trigger className="dl-option-select-trigger" aria-label={ariaLabel}>
        {label}
      </Select.Trigger>
      <Select.Positioner
        side="bottom"
        align="start"
        sideOffset={4}
        alignItemWithTrigger={false}
        className="dl-option-positioner"
      >
        <Select.Popup className="dl-option-popup">
          <Select.List className="dl-option-list">
            {options.map((option) => (
              <Select.Item
                key={option.value}
                value={option.value}
                className="dl-option-item"
              >
                <Select.ItemText>{option.label}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.List>
        </Select.Popup>
      </Select.Positioner>
    </Select.Root>
  )
}
