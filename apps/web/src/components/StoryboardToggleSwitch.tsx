import { useId, type ReactNode } from 'react'
import { Switch } from '@/components/ui/switch'

export function StoryboardToggleSwitch({ label, icon, checked, onCheckedChange }: {
  label: string
  icon: ReactNode
  checked: boolean
  onCheckedChange(checked: boolean): void
}) {
  const id = useId()

  return (
    <div className="flex h-9 shrink-0 items-center gap-3 rounded-lg border border-border bg-background px-2.5 dark:border-input dark:bg-input/30">
      <label htmlFor={id} className="flex h-full cursor-pointer items-center gap-1.5 whitespace-nowrap text-sm font-medium">
        {icon}
        {label}
      </label>
      <Switch
        id={id}
        className="cursor-pointer"
        aria-label={label}
        checked={checked}
        onCheckedChange={onCheckedChange}
      />
    </div>
  )
}
