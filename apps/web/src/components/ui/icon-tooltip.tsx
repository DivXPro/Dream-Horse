import type { ComponentProps, ReactNode } from 'react'

import { Button } from './button'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

type TooltipSide = 'top' | 'right' | 'bottom' | 'left'

type IconTooltipButtonProps = Omit<ComponentProps<typeof Button>, 'aria-label' | 'children'> & {
  label: string
  tooltip?: ReactNode
  side?: TooltipSide
  children: ReactNode
}

function IconTooltipButton({
  label,
  tooltip,
  side = 'top',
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
      <TooltipContent side={side}>{tooltip ?? label}</TooltipContent>
    </Tooltip>
  )
}

type IconTooltipLinkProps = Omit<ComponentProps<'a'>, 'aria-label' | 'children'> & {
  label: string
  tooltip?: ReactNode
  side?: TooltipSide
  children: ReactNode
}

function IconTooltipLink({
  label,
  tooltip,
  side = 'top',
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
      <TooltipContent side={side}>{tooltip ?? label}</TooltipContent>
    </Tooltip>
  )
}

export { IconTooltipButton, IconTooltipLink }
