import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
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
  /** Confirm an explicitly navigated option, then report Tab to the field owner. */
  onTab?: () => void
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
 * Picking an option calls `onChange`. When configured, Tab calls `onTab`
 * and first applies a different focused option if the user navigated the
 * list with the keyboard or moved focus with typeahead. Other close paths
 * call `onClose`.
 */
export function OptionSelect({
  options,
  value,
  ariaLabel,
  onChange,
  onClose,
  onTab,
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
  const restoreFocusRef = useRef(false)
  // Tab is owned by the parent's field flow: the popup must not react to the
  // close that follows it (that would double-report the end of this field).
  const tabHandledRef = useRef(false)
  const navigatedRef = useRef(false)
  const typeaheadStartRef = useRef<EventTarget | null>(null)
  const handleTabKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab' || event.shiftKey || !onTab) return
    event.preventDefault()
    event.stopPropagation()
    tabHandledRef.current = true
    const target = event.target as HTMLElement
    const choice = target.closest<HTMLElement>('[data-option-value]')?.dataset.optionValue
    const usedTypeahead = typeaheadStartRef.current !== null && target !== typeaheadStartRef.current
    if ((navigatedRef.current || usedTypeahead) && choice !== undefined && choice !== value) {
      onChange(choice)
    }
    onTab()
  }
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
      // 非模态:Base UI Select 默认 modal,popup 打开时会铺一层全屏 inert
      // 遮罩拦截外部指针。点别的字段时按下落在遮罩上——只关掉当前选择器,
      // 同一次点击到不了旁边的段,用户得连点两次才能切换字段。
      modal={false}
      onValueChange={(next) => {
        if (typeof next === 'string') onChange(next)
      }}
      onOpenChange={(next, details) => {
        restoreFocusRef.current = !next &&
          (details.reason === 'escape-key' || details.reason === 'item-press' ||
           details.reason === 'trigger-press')
        setOpen(next)
        if (next) return
        if (tabHandledRef.current) {
          tabHandledRef.current = false
          return
        }
        onClose()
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
          <Select.Popup
            ref={popupRef}
            className="dl-option-popup"
            finalFocus={() => restoreFocusRef.current && !tabHandledRef.current}
            data-tab-skip={onTab ? '' : undefined}
            onKeyDownCapture={(event) => {
              if (!onTab || event.nativeEvent.isComposing) return
              if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
                navigatedRef.current = true
              } else if (event.key.length === 1 && event.key !== ' ' &&
                         !event.metaKey && !event.ctrlKey && !event.altKey) {
                typeaheadStartRef.current ??= event.target
              }
            }}
            onKeyDown={handleTabKeyDown}
          >
            <Select.List className="dl-option-list">
              {options.map((option) => (
                <Select.Item
                  key={option.value}
                  value={option.value}
                  className="dl-option-item"
                  data-option-value={option.value}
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
