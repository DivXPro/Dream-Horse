import { ArrowUp, CircleNotch as Loader2 } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function GenerateNodeButton({
  label,
  title,
  busy,
  disabled,
  glass,
  testId,
  onClick,
}: {
  label: string
  title?: string
  busy: boolean
  disabled: boolean
  glass: boolean
  testId?: string
  onClick: React.MouseEventHandler<HTMLButtonElement>
}) {
  return (
    <Button
      type="button"
      size="icon-sm"
      aria-label={label}
      title={title}
      data-testid={testId}
      disabled={disabled}
      className={cn(
        'ml-auto size-9 rounded-full [&_svg]:size-4',
        glass
          ? 'bg-white! text-black! shadow-[0_2px_12px_rgba(0,0,0,0.25)] hover:bg-white/90! disabled:bg-white/55!'
          : 'bg-primary! text-primary-foreground! hover:bg-primary/85!',
      )}
      onClick={onClick}
    >
      {busy ? <Loader2 className="animate-spin" /> : <ArrowUp weight="bold" />}
    </Button>
  )
}
