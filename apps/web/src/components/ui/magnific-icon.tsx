import type { SVGProps } from 'react'
import { cn } from '@/lib/utils'
import type { MagnificIconName } from './magnific-icon-names'

export type { MagnificIconName }

const spriteUrl = `${import.meta.env.BASE_URL}magnific-icons/sprite.svg`

export type MagnificIconProps = Omit<SVGProps<SVGSVGElement>, 'name' | 'title'> & {
  name: MagnificIconName
  size?: number | string
  title?: string
}

/**
 * Magnific 图标快照的轻量入口。图标定义留在 public sprite 中，只有实际渲染时
 * 才请求对应资源；不设置外层 viewBox，由 symbol 自带的 viewBox 负责缩放。
 */
export function MagnificIcon({
  name,
  size = '1em',
  title,
  className,
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
  role,
  ...props
}: MagnificIconProps) {
  const labelled = title !== undefined || ariaLabel !== undefined

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      focusable="false"
      data-magnific-icon={name}
      className={cn('shrink-0', className)}
      role={role ?? (labelled ? 'img' : undefined)}
      aria-label={ariaLabel ?? title}
      aria-hidden={ariaHidden ?? (labelled ? undefined : true)}
      {...props}
    >
      {title ? <title>{title}</title> : null}
      <use href={`${spriteUrl}#${name}`} />
    </svg>
  )
}
