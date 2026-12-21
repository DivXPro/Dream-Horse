import { useEffect, useRef, useState } from 'react'
import type { ComponentProps } from 'react'
import { motion, useReducedMotion } from 'motion/react'

// Adapted from Rare UI Hook Sidebar (MIT + Commons Clause; attribution required):
// https://www.rareui.com/components/hooksidebar
// This version decorates caller-owned rows instead of owning navigation or routing.
const CORNER = 6
const DASH = 'repeating-linear-gradient(to top, transparent 0 2px, currentColor 2px 4px)'
const ITEM_SELECTOR = '[data-hook-sidebar-item]'

export type HookSidebarProps = ComponentProps<'div'> & {
  /** Zero-based selected row; pass -1 when the list has no current item. */
  activeIndex: number
  color?: string
  dashed?: boolean
}

function Rail({
  from = 0,
  y,
  visible,
  color,
  dashed,
  className,
  testId,
}: {
  from?: number
  y: number | null
  visible: boolean
  color?: string
  dashed: boolean
  className?: string
  testId: string
}) {
  const reduced = useReducedMotion()
  const travel = reduced
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.7 }

  return (
    <motion.span
      aria-hidden
      initial={false}
      animate={{ opacity: visible && y !== null ? 1 : 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.15 }}
      className={`dl-hook-rail ${className ?? ''}`}
      data-visible={visible && y !== null}
      data-testid={testId}
      style={{ color }}
    >
      <motion.span
        initial={false}
        animate={{ top: from, height: Math.max(0, (y ?? 0) - CORNER - from) }}
        transition={travel}
        className="dl-hook-rail-line"
        style={dashed ? { backgroundImage: DASH } : { backgroundColor: 'currentColor' }}
      />
      <motion.svg
        initial={false}
        animate={{ top: (y ?? 0) - CORNER }}
        transition={travel}
        width="12"
        height="7"
        viewBox="0 0 12 7"
        fill="none"
        className="dl-hook-rail-corner"
      >
        <path
          d="M0.5 0a6 6 0 0 0 6 6H12"
          stroke="currentColor"
          strokeDasharray={dashed ? '2 2' : undefined}
        />
      </motion.svg>
    </motion.span>
  )
}

/**
 * Adds the HookSidebar active/hover rails around a caller-owned list. Rows opt
 * in with `data-hook-sidebar-item`; selection, routing and row actions remain
 * with the caller. The wrapper is positioned, so offset measurements stay
 * stable while an ancestor scrolls.
 */
export function HookSidebar({
  activeIndex,
  color = 'var(--accent-foreground, currentColor)',
  dashed = true,
  className,
  children,
  ...props
}: HookSidebarProps) {
  const listRef = useRef<HTMLDivElement>(null)
  const [centers, setCenters] = useState<(number | null)[]>([])
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [pointerInside, setPointerInside] = useState(false)
  const [focusInside, setFocusInside] = useState(false)

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => {
      const bounds = list.getBoundingClientRect()
      setCenters(
        Array.from(list.querySelectorAll<HTMLElement>(ITEM_SELECTOR), (item) => {
          const rect = item.getBoundingClientRect()
          // display:none 子树中的项报告全零矩形,其中心是随滚动偏移变化的
          // 伪值,会把导轨画到容器边缘(ScriptView 隐藏编辑器内嵌大纲时
          // 剧本容器左缘出现虚线的原因)。保留 null 占位以维持索引对齐,
          // activeY/hoverY 对 null 即隐藏导轨。
          if (rect.height === 0) return null
          return rect.top - bounds.top + rect.height / 2
        }),
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [children, activeIndex])

  const eventIndex = (target: EventTarget | null) => {
    const list = listRef.current
    if (!(target instanceof Element) || !list) return null
    const item = target.closest(ITEM_SELECTOR)
    if (!item || !list.contains(item)) return null
    const index = Array.from(list.querySelectorAll(ITEM_SELECTOR)).indexOf(item)
    return index >= 0 ? index : null
  }

  const activeY = activeIndex < 0 ? null : (centers[activeIndex] ?? null)
  const hoverY = hoverIndex === null ? null : (centers[hoverIndex] ?? null)
  // Above the selected row the active rail already covers the vertical span;
  // only draw the hover corner there rather than doubling the dashed line.
  const hoverFrom =
    activeY !== null && hoverY !== null && hoverY <= activeY
      ? Math.max(0, hoverY - CORNER)
      : (activeY ?? 0)

  return (
    <div
      ref={listRef}
      data-hook-sidebar=""
      className={`dl-hook-sidebar ${className ?? ''}`}
      {...props}
      onMouseOver={(event) => {
        const index = eventIndex(event.target)
        if (index === null) return
        setHoverIndex(index)
        setPointerInside(true)
      }}
      onMouseLeave={() => setPointerInside(false)}
      onFocus={(event) => {
        const index = eventIndex(event.target)
        if (index === null) return
        setHoverIndex(index)
        setFocusInside(true)
      }}
      onBlur={() => setFocusInside(false)}
    >
      <Rail
        from={hoverFrom}
        y={hoverY}
        visible={(pointerInside || focusInside) && hoverIndex !== activeIndex}
        dashed={dashed}
        className="dl-hook-rail-hover"
        testId="hook-sidebar-hover-rail"
      />
      <Rail
        y={activeY}
        visible={activeY !== null}
        color={color}
        dashed={dashed}
        className="dl-hook-rail-active"
        testId="hook-sidebar-active-rail"
      />
      {children}
    </div>
  )
}
