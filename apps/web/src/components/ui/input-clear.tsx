import * as React from "react"
import { MagnifyingGlass, X } from '@phosphor-icons/react'
import { Input as InputPrimitive } from "@base-ui/react/input"

import { useTranslation } from "@/i18n/index.js"
import { cn } from "@/lib/utils"

/* 从 :root 读取动效令牌,返回数值回退。 */
const token = (name: string, fallback: number) => {
  const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))
  return Number.isFinite(value) ? value : fallback
}

/* 最小 cubic-bezier(x1,y1,x2,y2) 采样器,让 JS 逐帧缓动与 CSS 令牌一致。 */
function bezier(cssValue: string): (t: number) => number {
  const match = String(cssValue).match(/cubic-bezier\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)/)
  if (!match) return (t) => t
  const [, x1 = 0, y1 = 0, x2 = 0, y2 = 0] = match.map(Number)
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
  return (t) => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    let s = t
    for (let i = 0; i < 8; i++) {
      const dx = ((ax * s + bx) * s + cx) * s - t
      const d = (3 * ax * s + 2 * bx) * s + cx
      if (Math.abs(dx) < 1e-6 || d === 0) break
      s -= dx / d
    }
    return ((ay * s + by) * s + cy) * s
  }
}

/**
 * Input clear with dissolve(transitions.dev input-clear-dissolve):
 * 带清空按钮的输入框,点击清空后已输入文字向下飞出 + 模糊 + 淡出,
 * 每个词下方点起一道柔和光痕,占位文字从上方落回。逐帧部分(镜像层
 * 位移/光痕渐变栈)只能由 JS 驱动,见 .t-clear 配方(app.css)。
 *
 * 受控组件:value/onChange 收敛为字符串(与项目里搜索框用法一致)。
 * placeholder 渲染进假占位层,不要再传给底层 input(会双影);
 * 无障碍名称请传 aria-label。
 */
function InputClear({
  value,
  onChange,
  placeholder,
  clearLabel,
  className,
  type = "text",
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange" | "placeholder" | "type"> & {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  clearLabel?: string
  type?: React.ComponentProps<"input">["type"]
}) {
  const { t } = useTranslation()
  const wrapRef = React.useRef<HTMLDivElement>(null)
  const glowRef = React.useRef<HTMLDivElement>(null)
  const mirrorRef = React.useRef<HTMLDivElement>(null)
  const pholdRef = React.useRef<HTMLDivElement>(null)
  const canvasRef = React.useRef<CanvasRenderingContext2D | null>(null)
  const clearingRef = React.useRef(false)
  const rafRef = React.useRef(0)
  const [mirrorText, setMirrorText] = React.useState("")
  const [isClearing, setIsClearing] = React.useState(false)
  const hasValue = value.length > 0

  /* 词下光痕:用离屏 canvas 量词宽,按词心写一叠 radial-gradient;
   * Dark 下换白色渐变(JS 按 <html class="dark"> 判定,与 next-themes 一致),
   * 由 CSS 的 mix-blend-mode: screen 提亮而非压暗。canvas 不可用(测试环境)
   * 时返回空串,光痕静默缺席,其余动画不受影响。 */
  const buildGlow = (text: string) => {
    const wrap = wrapRef.current
    const input = wrap?.querySelector("input")
    if (!wrap || !input) return ""
    canvasRef.current ??= document.createElement("canvas").getContext("2d")
    const canvas = canvasRef.current
    if (!canvas) return ""
    canvas.font = getComputedStyle(input).font
    const isDark = document.documentElement.classList.contains("dark")
    const rgb = isDark ? "255,255,255" : "0,0,0"
    const width = wrap.clientWidth || 280
    const padLeft = parseFloat(getComputedStyle(input).paddingLeft) || 12
    const spread = token("--glow-spread", 1.5)
    const layers: string[] = []
    let x = 0
    text.split(/(\s+)/).forEach((segment) => {
      const segmentWidth = canvas.measureText(segment).width
      if (segment.trim()) {
        const center = padLeft + x + segmentWidth / 2
        const halfWidth = Math.max(segmentWidth * 0.45, 8) * spread
        ;([
          [0, 0.8, 7, 0.22],
          [halfWidth * 0.45, 0.55, 8, 0.18],
          [-halfWidth * 0.4, 0.65, 6, 0.16],
          [halfWidth * 0.15, 0.9, 5, 0.14],
        ] as const).forEach(([dx, radiusW, radiusH, alpha]) => {
          const left = (((center + dx) / width) * 100).toFixed(2)
          layers.push(
            `radial-gradient(ellipse ${Math.max(halfWidth * radiusW, 2).toFixed(1)}px ${radiusH}px at ${left}% 100%, rgba(${rgb},${alpha}), transparent)`,
          )
        })
      }
      x += segmentWidth
    })
    return layers.join(", ")
  }

  const resetLayers = () => {
    if (mirrorRef.current) mirrorRef.current.style.cssText = ""
    if (pholdRef.current) pholdRef.current.style.cssText = ""
    if (glowRef.current) {
      glowRef.current.style.opacity = "0"
      glowRef.current.style.background = ""
    }
  }

  const clear = () => {    const input = wrapRef.current?.querySelector("input")
    if (clearingRef.current || !hasValue || !input) return
    const keepFocus = document.activeElement === input
    // 系统级减少动态偏好:跳过逐帧表演,直接清空(组件内即时清空的兜底,
    // app.css 里的媒体查询只负责静止状态)。
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onChange("")
      return
    }
    clearingRef.current = true
    const text = value
    setMirrorText(text)
    onChange("")
    setIsClearing(true)

    const total = token("--clear-dur", 1000)
    const outDur = token("--clear-out-dur", 400)
    const inDur = token("--clear-in-dur", 400)
    const outFly = token("--clear-out-fly", 12)
    const inFly = token("--clear-in-fly", 12)
    const blur = token("--clear-blur", 2)
    const glowDelay = token("--glow-delay", 50)
    const glowPeakAt = token("--glow-peak-at", 0.15)
    const glowOpacity = token("--glow-opacity", 0.42)
    const rootStyles = getComputedStyle(document.documentElement)
    const easeOut = bezier(rootStyles.getPropertyValue("--clear-out-ease"))
    const easeIn = bezier(rootStyles.getPropertyValue("--clear-in-ease"))

    const mirror = mirrorRef.current
    const phold = pholdRef.current
    const glow = glowRef.current
    if (glow) {
      glow.style.background = buildGlow(text)
      glow.style.opacity = "0"
    }
    if (phold) {
      phold.style.transform = `translateY(-${inFly}px)`
      phold.style.opacity = "0.9"
      phold.style.filter = `blur(${blur}px)`
    }

    const finish = () => {
      setIsClearing(false)
      setMirrorText("")
      resetLayers()
      clearingRef.current = false
      if (keepFocus) requestAnimationFrame(() => input.focus({ preventScroll: true }))
    }

    const t0 = performance.now()
    const tick = (now: number) => {
      const elapsed = now - t0
      const easedOut = easeOut(Math.min(1, elapsed / outDur))
      if (mirror) {
        mirror.style.transform = `translateY(${(easedOut * outFly).toFixed(1)}px)`
        mirror.style.opacity = (1 - easedOut).toFixed(3)
        mirror.style.filter = `blur(${(easedOut * blur).toFixed(1)}px)`
      }

      const easedIn = easeIn(Math.min(1, elapsed / inDur))
      if (phold) {
        phold.style.transform = `translateY(${(-inFly + easedIn * inFly).toFixed(1)}px)`
        phold.style.opacity = (0.9 + easedIn * 0.1).toFixed(3)
        phold.style.filter = `blur(${(blur - easedIn * blur).toFixed(1)}px)`
      }

      let glowLevel = 0
      if (elapsed > glowDelay) {
        const progress = Math.min(1, (elapsed - glowDelay) / Math.max(1, total - glowDelay))
        glowLevel = progress < glowPeakAt ? progress / glowPeakAt : 1 - (progress - glowPeakAt) / (1 - glowPeakAt)
      }
      if (glow) glow.style.opacity = (glowLevel * glowOpacity).toFixed(3)

      if (elapsed < total) {
        rafRef.current = requestAnimationFrame(tick)
      } else {
        finish()
      }
    }
    rafRef.current = requestAnimationFrame(tick)
  }

  React.useEffect(() => () => cancelAnimationFrame(rafRef.current), [])

  // 清空动画未结束就开始输入:立即中断,撤掉镜像层并交还实时渲染
  // (is-clearing 期间 input 字形是透明的,不中断新输入会看不见)。
  React.useEffect(() => {
    if (!isClearing || value.length === 0) return
    cancelAnimationFrame(rafRef.current)
    clearingRef.current = false
    resetLayers()
    setIsClearing(false)
    setMirrorText("")
  }, [isClearing, value])

  // 指针按下时若焦点在输入框,先拦下默认行为,避免点击清空按钮把焦点抢走。
  const keepFocus = (event: React.PointerEvent | React.MouseEvent) => {
    const input = wrapRef.current?.querySelector("input")
    if (input && document.activeElement === input) event.preventDefault()
  }

  return (
    <div
      ref={wrapRef}
      data-slot="input-clear"
      className={cn(
        "t-clear h-8 w-full min-w-0 rounded-full border border-border/50 bg-muted/45 py-1 ps-9 pe-7 text-base transition-colors duration-150 outline-none hover:bg-muted/60 focus-within:border-foreground/15 focus-within:bg-muted/65 has-[:disabled]:pointer-events-none has-[:disabled]:opacity-50 md:text-sm dark:bg-muted/25 dark:hover:bg-muted/35 dark:focus-within:bg-muted/40",
        hasValue && "has-value",
        isClearing && "is-clearing",
        className
      )}
    >
      <MagnifyingGlass className="t-clear-search size-3.5" aria-hidden="true" />
      <InputPrimitive
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...props}
      />
      <div ref={mirrorRef} className="t-clear-mirror" aria-hidden="true">
        {(isClearing ? mirrorText : value).replace(/ /g, "\u00a0")}
      </div>
      {placeholder != null && (
        <div ref={pholdRef} className="t-clear-placeholder" aria-hidden="true">
          {placeholder}
        </div>
      )}
      <div ref={glowRef} className="t-clear-glow" aria-hidden="true" />
      <button
        type="button"
        className="t-clear-btn absolute end-1.5 top-1/2 z-10 flex size-4 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:text-foreground"
        aria-label={clearLabel ?? t("common.clear")}
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        onClick={clear}
      >
        <X className="size-3" />
      </button>
    </div>
  )
}

export { InputClear }
