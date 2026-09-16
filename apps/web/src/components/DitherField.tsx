import { useEffect, useRef } from 'react'

/**
 * beui.dev image-generation 同款 dither 点阵占位(beui.dev/components/agents/image-generation)。
 *
 * 10px 网格上的圆点,半径(0.65→1.5)与透明度随「聚集点」距离 smoothstep
 * 衰减,近处点沿远离聚集点方向位移,形成有机的沸腾感。聚集点默认绕
 * 中心做正弦轨道漂移,指针进入媒体区时改为跟随(lerp 缓动,0.16 跟随 /
 * 0.045 漂移)。reduced-motion 下只画一帧静态点阵;DPR 封顶 2,
 * ResizeObserver 跟随尺寸;点色继承 CSS `color`,主题/深浅色自动适配。
 */
export function DitherField({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    // jsdom 等环境没有 matchMedia —— 当作非 reduced-motion(但 getContext
    // 也返回 null,走不到这里;这里是双保险)。
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const dotColor = getComputedStyle(canvas).color
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    let width = 0
    let height = 0
    let raf = 0
    const cluster = { x: 0, y: 0, tx: 0, ty: 0, following: false }

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      width = rect.width
      height = rect.height
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      cluster.x = cluster.tx = width / 2
      cluster.y = cluster.ty = height / 2
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()

    // 遮罩层是 pointer-events-none,事件命中底下的媒体内容后向上冒泡,
    // 挂在父节点上即可收到(祖先的 pointer-events 不影响监听触发)。
    const host = canvas.parentElement ?? canvas
    const onPointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      cluster.tx = event.clientX - rect.left
      cluster.ty = event.clientY - rect.top
      cluster.following = true
    }
    const onPointerLeave = () => {
      cluster.following = false
    }
    host.addEventListener('pointermove', onPointerMove)
    host.addEventListener('pointerleave', onPointerLeave)

    const SPACING = 10
    const draw = (time: number) => {
      if (!cluster.following) {
        cluster.tx = width / 2 + (reduce ? 0 : Math.sin(time / 1700) * width * 0.12)
        cluster.ty = height / 2 + (reduce ? 0 : Math.cos(time / 2100) * height * 0.12)
      }
      const lerp = cluster.following ? 0.16 : 0.045
      cluster.x += (cluster.tx - cluster.x) * lerp
      cluster.y += (cluster.ty - cluster.y) * lerp

      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = dotColor
      const influenceRadius = Math.max(width, height) * 0.3
      for (let gy = SPACING / 2; gy < height; gy += SPACING) {
        for (let gx = SPACING / 2; gx < width; gx += SPACING) {
          const dx = gx - cluster.x
          const dy = gy - cluster.y
          const dist = Math.hypot(dx, dy)
          const proximity = Math.max(0, 1 - dist / influenceRadius)
          const t = proximity * proximity * (3 - 2 * proximity)
          const disp = t * t * 9
          const ux = dist > 0 ? dx / dist : 0
          const uy = dist > 0 ? dy / dist : 0
          ctx.globalAlpha = 0.17 + t * 0.72
          ctx.beginPath()
          ctx.arc(gx + ux * disp, gy + uy * disp, 0.65 + t * 0.85, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      if (!reduce) raf = window.requestAnimationFrame(draw)
    }
    raf = window.requestAnimationFrame(draw)

    return () => {
      window.cancelAnimationFrame(raf)
      observer.disconnect()
      host.removeEventListener('pointermove', onPointerMove)
      host.removeEventListener('pointerleave', onPointerLeave)
    }
  }, [])

  return <canvas ref={canvasRef} className={className} aria-hidden />
}
