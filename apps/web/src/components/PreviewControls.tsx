import { useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
import { IconTooltipButton, IconTooltipLink } from '@/components/ui/icon-tooltip'
import { cn } from '@/lib/utils'

const previewControlClass = cn(
  'relative pointer-events-auto rounded-full bg-white/20 text-white hover:bg-white/35 hover:text-white dark:bg-white/20 dark:hover:bg-white/35',
  "after:absolute after:-inset-px after:content-['']",
)
const outsideTooltip = { side: 'none', align: 'shift', fallbackAxisSide: 'none' } as const
const narrowPreview = '(width < 40rem)'

function subscribeToPreviewWidth(onChange: () => void) {
  const query = window.matchMedia(narrowPreview)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export function usePreviewTooltipSide() {
  const narrow = useSyncExternalStore(
    subscribeToPreviewWidth,
    () => window.matchMedia(narrowPreview).matches,
    () => false,
  )
  return narrow ? 'top' : 'right'
}

function previewTooltip(content: ReactNode) {
  return <span className="block max-w-28 whitespace-normal [overflow-wrap:anywhere]">{content}</span>
}

export function PreviewIconButton({
  className,
  side = 'right',
  label,
  tooltip,
  ...props
}: Omit<ComponentProps<typeof IconTooltipButton>, 'size' | 'variant' | 'collisionAvoidance'>) {
  return <IconTooltipButton {...props} size="icon-xl" label={label} tooltip={previewTooltip(tooltip ?? label)}
    side={side} collisionAvoidance={outsideTooltip}
    className={cn(previewControlClass, 'disabled:pointer-events-auto', className)} />
}

export function PreviewIconLink({
  className,
  side = 'right',
  label,
  tooltip,
  ...props
}: Omit<ComponentProps<typeof IconTooltipLink>, 'collisionAvoidance'>) {
  return <IconTooltipLink {...props} label={label} tooltip={previewTooltip(tooltip ?? label)}
    side={side} collisionAvoidance={outsideTooltip}
    className={cn(buttonVariants({ variant: 'ghost', size: 'icon-xl' }), previewControlClass, className)} />
}

export function PreviewButton({
  label,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'aria-label' | 'size' | 'variant'> & { label: string }) {
  return <Button type="button" variant="ghost" size="icon-xl" aria-label={label}
    className={cn(previewControlClass, 'disabled:pointer-events-auto', className)} {...props} />
}
