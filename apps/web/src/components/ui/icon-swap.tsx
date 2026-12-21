import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface IconSwapProps {
  /** 当前展示的图标槽:`'a'` 或 `'b'`。 */
  state: 'a' | 'b'
  /** a 槽图标(state 为 'a' 时可见)。 */
  iconA: ReactNode
  /** b 槽图标(state 为 'b' 时可见)。 */
  iconB: ReactNode
  className?: string
}

/**
 * Icon swap(transitions.dev icon-swap 配方):两枚图标叠在同一 grid 单元,
 * 切换 state 时离开的图标淡出 + 2px 模糊 + 0.25 缩放,进入的图标还原。
 * 动效令牌见 app.css 的 --icon-swap-*(250ms ease-in-out 对称)。
 *
 * 两枚图标始终挂载,因此本身要有 aria-hidden,可访问名由外层控件
 * (aria-label / 文字)提供。
 */
export function IconSwap({ state, iconA, iconB, className }: IconSwapProps) {
  return (
    <span className={cn('t-icon-swap', className)} data-state={state}>
      <span className="t-icon inline-flex" data-icon="a" aria-hidden>
        {iconA}
      </span>
      <span className="t-icon inline-flex" data-icon="b" aria-hidden>
        {iconB}
      </span>
    </span>
  )
}
