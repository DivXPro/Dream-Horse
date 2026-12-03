import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'

type Option<Value extends string> = { value: Value; label: string; disabled?: boolean }
type OptionGroup<Value extends string> = { id: string; label: string; options: Option<Value>[] }

export function InteractiveSelect<Value extends string>({ label, value, onChange, options = [], groups = [],
  placeholder, disabled, invalid }: {
  label: string
  value: Value | null
  onChange: (value: Value) => void
  options?: Option<Value>[]
  groups?: OptionGroup<Value>[]
  placeholder?: string | undefined
  disabled?: boolean
  invalid?: boolean
}) {
  const selected = options.find((option) => option.value === value)
    ?? groups.flatMap((group) => group.options).find((option) => option.value === value)
  const renderOption = (option: Option<Value>) => (
    <SelectItem key={option.value} value={option.value} disabled={option.disabled ?? false}>
      <span className="whitespace-normal wrap-anywhere">{option.label}</span>
    </SelectItem>
  )

  return (
    <Select value={value} disabled={disabled} onValueChange={(next) => { if (next !== null) onChange(next) }}>
      <SelectTrigger size="sm" aria-label={label} aria-invalid={invalid || undefined} className="w-full min-w-0 text-foreground">
        <SelectValue className="min-w-0">
          <span className="truncate">{selected?.label ?? placeholder}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start">
        {options.map(renderOption)}
        {groups.map((group) => (
          <SelectGroup key={group.id}>
            <SelectLabel>{group.label}</SelectLabel>
            {group.options.map(renderOption)}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}
