import React, { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { cn } from '@/lib/utils'

type Direction = 'TOP' | 'LEFT' | 'BOTTOM' | 'RIGHT'

type HoverBorderGradientProps = React.PropsWithChildren<{
  as?: React.ElementType
  containerClassName?: string
  className?: string
  duration?: number
  clockwise?: boolean
  type?: 'button' | 'submit' | 'reset'
} & React.HTMLAttributes<HTMLElement>>

export function HoverBorderGradient({
  children,
  containerClassName,
  className,
  as: Tag = 'button',
  duration = 1,
  clockwise = true,
  type,
  ...props
}: HoverBorderGradientProps) {
  const [hovered, setHovered] = useState(false)
  const [direction, setDirection] = useState<Direction>('TOP')

  useEffect(() => {
    if (hovered) return

    const directions: Direction[] = ['TOP', 'LEFT', 'BOTTOM', 'RIGHT']
    const interval = window.setInterval(() => {
      setDirection((current) => {
        const index = directions.indexOf(current)
        const nextIndex = clockwise
          ? (index - 1 + directions.length) % directions.length
          : (index + 1) % directions.length
        return directions[nextIndex]!
      })
    }, duration * 1000)

    return () => window.clearInterval(interval)
  }, [clockwise, duration, hovered])

  const movingMap: Record<Direction, string> = {
    TOP: 'radial-gradient(20.7% 50% at 50% 0%, hsl(0, 0%, 100%) 0%, rgba(255, 255, 255, 0) 100%)',
    LEFT: 'radial-gradient(16.6% 43.1% at 0% 50%, hsl(0, 0%, 100%) 0%, rgba(255, 255, 255, 0) 100%)',
    BOTTOM: 'radial-gradient(20.7% 50% at 50% 100%, hsl(0, 0%, 100%) 0%, rgba(255, 255, 255, 0) 100%)',
    RIGHT: 'radial-gradient(16.2% 41.199999999999996% at 100% 50%, hsl(0, 0%, 100%) 0%, rgba(255, 255, 255, 0) 100%)',
  }
  const highlight = 'radial-gradient(75% 181.15942028985506% at 50% 50%, #3275F8 0%, rgba(255, 255, 255, 0) 100%)'

  return (
    <Tag
      {...props}
      type={type}
      onMouseEnter={(event: React.MouseEvent<HTMLElement>) => {
        setHovered(true)
        props.onMouseEnter?.(event)
      }}
      onMouseLeave={(event: React.MouseEvent<HTMLElement>) => {
        setHovered(false)
        props.onMouseLeave?.(event)
      }}
      className={cn(
        'relative isolate flex w-fit items-center justify-center overflow-visible rounded-full border bg-black/20 p-px transition duration-500 hover:bg-black/10 dark:bg-white/20',
        containerClassName,
      )}
    >
      <div className={cn('relative z-10 flex items-center justify-center rounded-[inherit]', className)}>
        {children}
      </div>
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden rounded-[inherit]"
        style={{ filter: 'blur(2px)' }}
        initial={{ background: movingMap[direction] }}
        animate={{ background: hovered ? [movingMap[direction], highlight] : movingMap[direction] }}
        transition={{ ease: 'linear', duration }}
      />
      <div aria-hidden="true" className="pointer-events-none absolute inset-[2px] z-[1] rounded-[inherit] bg-black" />
    </Tag>
  )
}
