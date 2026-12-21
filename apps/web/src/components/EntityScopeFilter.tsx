import type { Icon } from '@phosphor-icons/react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'

/** Sentinel shared by entity index filters (episodes for scripts, flows for interactive films). */
export const ALL_ENTITY_SCOPES = 'all' as const

export type EntityScopeOption<Id extends string> = { id: Id; title: string }

/**
 * Shared entity-index scope selector. The underlying entities are always
 * drama-level; only the scene grouping used for filtering changes.
 */
export function EntityScopeFilter<Id extends string>({
  label,
  allLabel,
  icon: Icon,
  options,
  value,
  onValueChange,
}: {
  label: string
  allLabel: string
  icon: Icon
  options: readonly EntityScopeOption<Id>[]
  value: Id | typeof ALL_ENTITY_SCOPES
  onValueChange: (value: Id | typeof ALL_ENTITY_SCOPES) => void
}) {
  if (options.length === 0) return null

  const selectedTitle =
    value === ALL_ENTITY_SCOPES
      ? allLabel
      : (options.find((option) => option.id === value)?.title ?? allLabel)

  return (
    <Select<Id | typeof ALL_ENTITY_SCOPES>
      value={value}
      onValueChange={(next) => {
        if (next === null) return
        onValueChange(next)
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={label}
        className="min-w-32 max-w-64 data-[size=sm]:h-8"
      >
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-left">{selectedTitle}</span>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        <SelectItem value={ALL_ENTITY_SCOPES}>{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
