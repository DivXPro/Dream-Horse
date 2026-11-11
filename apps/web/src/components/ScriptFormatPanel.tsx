import {
  CONVERTIBLE_BLOCK_TYPES,
  blockTypeLabel,
  useScriptLanguage,
} from '@dreamloom/script-react'
import type { FormatPanelProps } from '@dreamloom/script-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { FORMAT_ICONS } from './script-format-icons.js'

export function ScriptFormatPanel({
  current,
  convert,
  open,
  anchor,
  onOpenChange,
}: FormatPanelProps) {
  // Re-render on script-language switches so block labels resolve fresh.
  useScriptLanguage()
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="pointer-events-none fixed size-px"
            style={{ left: anchor.left, top: anchor.top + anchor.height }}
          />
        }
      />
      <DropdownMenuContent align="start" className="w-40" finalFocus={false}>
        <DropdownMenuRadioGroup value={current ?? ''}>
          {CONVERTIBLE_BLOCK_TYPES.map((type) => {
            const Icon = FORMAT_ICONS[type]
            return (
              <DropdownMenuRadioItem
                key={type}
                value={type}
                closeOnClick
                className="gap-2.5"
                data-testid={`dl-format-panel-${type}`}
                data-selected={current === type ? '' : undefined}
                onClick={() => convert(type)}
              >
                <Icon aria-hidden="true" className="size-4" />
                {blockTypeLabel(type)}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
