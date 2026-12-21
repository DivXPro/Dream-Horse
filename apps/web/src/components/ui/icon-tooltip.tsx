import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

import { Button } from './button'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

type TooltipSide = 'top' | 'right' | 'bottom' | 'left'
type TooltipPosition = Pick<ComponentProps<typeof TooltipContent>, 'collisionAvoidance'> & { side?: TooltipSide }

type IconTooltipButtonProps = Omit<ComponentProps<typeof Button>, 'aria-label' | 'children'> & TooltipPosition & {
  label: string
  tooltip?: ReactNode
  children: ReactNode
}

function IconTooltipButton({
  label,
  tooltip,
  side = 'top',
  collisionAvoidance,
  variant = 'ghost',
  size = 'icon-xs',
  children,
  ...props
}: IconTooltipButtonProps) {
  return (
    <Tooltip delay={150}>
      <TooltipTrigger
        render={
          <Button type="button" variant={variant} size={size} aria-label={label} {...props}>
            {children}
          </Button>
        }
      />
      <TooltipContent side={side} collisionAvoidance={collisionAvoidance}>{tooltip ?? label}</TooltipContent>
    </Tooltip>
  )
}

function ImageOverlayButton({
  tone = 'default',
  className,
  ...props
}: Omit<IconTooltipButtonProps, 'size' | 'variant'> & { tone?: 'default' | 'confirm' | 'destructive' }) {
  return (
    <IconTooltipButton
      {...props}
      size="icon-xs"
      className={cn(
        "size-[var(--image-action-size,1.5rem)] rounded-lg shadow-sm shadow-black/30 [&_svg:not([class*='size-'])]:size-3.5",
        'focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-black',
        tone === 'confirm'
          ? 'border-black/30! bg-white/95! text-neutral-950! hover:bg-white!'
          : 'border-0 bg-neutral-950/70! text-white! hover:bg-neutral-950/85!',
        tone === 'destructive' && 'enabled:hover:text-destructive! focus-visible:text-destructive!',
        props.disabled && props.title && 'disabled:pointer-events-auto disabled:cursor-not-allowed',
        className,
      )}
    />
  )
}

type IconTooltipLinkProps = Omit<ComponentProps<'a'>, 'aria-label' | 'children'> & TooltipPosition & {
  label: string
  tooltip?: ReactNode
  children: ReactNode
}

function IconTooltipLink({
  label,
  tooltip,
  side = 'top',
  collisionAvoidance,
  children,
  ...props
}: IconTooltipLinkProps) {
  return (
    <Tooltip delay={150}>
      <TooltipTrigger
        render={
          <a aria-label={label} {...props}>
            {children}
          </a>
        }
      />
      <TooltipContent side={side} collisionAvoidance={collisionAvoidance}>{tooltip ?? label}</TooltipContent>
    </Tooltip>
  )
}

export { IconTooltipButton, IconTooltipLink, ImageOverlayButton }
