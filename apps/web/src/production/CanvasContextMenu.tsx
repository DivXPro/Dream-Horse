import { useMemo } from 'react'
import { Menu as MenuPrimitive } from '@base-ui/react/menu'
import {
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

/**
 * 画布右键菜单锚定在鼠标位置，由 React Flow 的事件决定菜单内容。
 * 隐藏的 Trigger 为 Base UI 注册父菜单，使子菜单可以独立展开。
 */
export type CanvasMenuEntry =
  | { type: 'separator'; key: string }
  | {
      type: 'submenu'
      key: string
      label: string
      icon?: React.ReactNode
      disabled?: boolean
      items: {
        key: string
        label: string
        icon?: React.ReactNode
        disabled?: boolean
        onSelect(): void
      }[]
    }
  | {
      type: 'radio-submenu'
      key: string
      label: string
      icon?: React.ReactNode
      value: string
      options: { value: string; label: string; icon?: React.ReactNode }[]
      onSelect(value: string): void
    }
  | {
      type: 'item'
      key: string
      label: string
      icon?: React.ReactNode
      shortcut?: string
      destructive?: boolean
      disabled?: boolean
      onSelect(): void
    }

export type CanvasContextMenuProps = {
  open: boolean
  /** Viewport (client) coordinates of the pointer. */
  anchor: { x: number; y: number } | null
  label: string
  entries: CanvasMenuEntry[]
  testIdPrefix?: string
  onOpenChange(open: boolean): void
}

const itemClassName = 'flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*=\'size-\'])]:size-4'

export function CanvasContextMenu({
  open,
  anchor,
  label,
  entries,
  testIdPrefix = 'production',
  onOpenChange,
}: CanvasContextMenuProps) {
  const virtualAnchor = useMemo(() => {
    if (!anchor) return null
    return {
      getBoundingClientRect: () =>
        ({
          x: anchor.x,
          y: anchor.y,
          left: anchor.x,
          top: anchor.y,
          right: anchor.x,
          bottom: anchor.y,
          width: 0,
          height: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    }
  }, [anchor])

  if (!anchor) return null

  return (
    <MenuPrimitive.Root open={open} onOpenChange={onOpenChange}>
      {entries.some(({ type }) => type === 'radio-submenu' || type === 'submenu') && <MenuPrimitive.Trigger hidden />}
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner
          anchor={virtualAnchor}
          positionMethod="fixed"
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 outline-none"
        >
          <MenuPrimitive.Popup
            aria-label={label}
            aria-labelledby={undefined}
            data-testid={`${testIdPrefix}-context-menu`}
            className="t-dropdown min-w-48 origin-(--transform-origin) rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none"
          >
            {entries.map((entry) => {
              if (entry.type === 'separator') {
                return <MenuPrimitive.Separator key={entry.key} className="-mx-1 my-1 h-px bg-border" />
              }
              if (entry.type === 'submenu') {
                return (
                  <DropdownMenuSub key={entry.key}>
                    <DropdownMenuSubTrigger
                      data-testid={`${testIdPrefix}-context-${entry.key}`}
                      disabled={entry.disabled}
                      className={itemClassName}
                    >
                      {entry.icon}
                      <span className="flex-1 truncate">{entry.label}</span>
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent
                      aria-label={entry.label}
                      collisionPadding={8}
                      className="max-h-[min(24rem,var(--available-height))] min-w-48 overflow-y-auto"
                    >
                      {entry.items.map((item) => (
                        <MenuPrimitive.Item
                          key={item.key}
                          disabled={item.disabled}
                          data-testid={`${testIdPrefix}-context-${entry.key}-${item.key}`}
                          className={itemClassName}
                          onClick={() => {
                            onOpenChange(false)
                            item.onSelect()
                          }}
                        >
                          {item.icon}
                          <span className="flex-1 truncate">{item.label}</span>
                        </MenuPrimitive.Item>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )
              }
              if (entry.type === 'radio-submenu') {
                return (
                  <DropdownMenuSub key={entry.key}>
                    <DropdownMenuSubTrigger
                      data-testid={`${testIdPrefix}-context-${entry.key}`}
                      className={itemClassName}
                    >
                      {entry.icon}
                      <span className="flex-1 truncate">{entry.label}</span>
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent aria-label={entry.label} collisionPadding={8} className="min-w-32">
                      <DropdownMenuRadioGroup value={entry.value} onValueChange={entry.onSelect}>
                        {entry.options.map((option) => (
                          <DropdownMenuRadioItem key={option.value} value={option.value} closeOnClick>
                            {option.icon}
                            {option.label}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )
              }
              return (
                <MenuPrimitive.Item
                  key={entry.key}
                  disabled={entry.disabled}
                  data-testid={`${testIdPrefix}-context-${entry.key}`}
                  className={cn(
                    'group/context-menu-item',
                    itemClassName,
                    entry.destructive &&
                      'data-highlighted:bg-destructive/10 data-highlighted:text-destructive',
                  )}
                  onClick={() => {
                    onOpenChange(false)
                    entry.onSelect()
                  }}
                >
                  {entry.icon}
                  <span className="flex-1 truncate">{entry.label}</span>
                  {entry.shortcut !== undefined && (
                    <kbd className="ml-3 text-[11px] font-medium tracking-wide text-muted-foreground">
                      {entry.shortcut}
                    </kbd>
                  )}
                </MenuPrimitive.Item>
              )
            })}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  )
}
