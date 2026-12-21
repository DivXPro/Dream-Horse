import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

export function ImageViewTabs<View extends string>({
  value, label, options, onChange, onReselect,
}: {
  value: View
  label: string
  options: readonly { value: View; label: string; testId?: string }[]
  onChange(value: View): void
  onReselect?(): void
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onChange(next as View)}>
      <TabsList
        aria-label={label}
        className="nodrag absolute top-2 left-2 z-10 max-w-[calc(100%_-_4.5rem)] rounded-full bg-black/55 p-0.5 text-white backdrop-blur-sm group-data-horizontal/tabs:h-7"
      >
        {options.map((option) => (
          <TabsTrigger
            key={option.value}
            value={option.value}
            aria-label={option.label}
            data-testid={option.testId}
            title={option.label}
            className="min-w-0 flex-initial rounded-full px-2 py-0 text-xs leading-none text-white/80 not-data-active:hover:text-white"
            onClick={value === option.value ? onReselect : undefined}
          >
            <span className="truncate">{option.label}</span>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
