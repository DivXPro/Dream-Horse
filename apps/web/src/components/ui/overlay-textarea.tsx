import { useCallback, useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

export function OverlayTextarea({ className, value, onInput, onScroll, ...props }: ComponentPropsWithoutRef<'textarea'>) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ pointerId: number; y: number; scrollTop: number } | null>(null)

  const syncThumb = useCallback(() => {
    const textarea = textareaRef.current
    const track = trackRef.current
    const thumb = thumbRef.current
    if (!textarea || !track || !thumb) return
    const { clientHeight, scrollHeight, scrollTop } = textarea
    const overflow = scrollHeight - clientHeight
    thumb.hidden = overflow <= 0
    if (overflow <= 0) return

    const trackHeight = track.clientHeight
    const height = Math.min(trackHeight, Math.max(16, (clientHeight / scrollHeight) * trackHeight))
    const offset = Math.min(1, Math.max(0, scrollTop / overflow)) * (trackHeight - height)
    thumb.style.height = `${height}px`
    thumb.style.transform = `translateY(${offset}px)`
  }, [])

  useLayoutEffect(syncThumb, [syncThumb, value])
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(syncThumb)
    observer.observe(textarea)
    return () => observer.disconnect()
  }, [syncThumb])

  return (
    <div className="group/scroll relative">
      <Textarea
        {...props}
        ref={textareaRef}
        value={value}
        onInput={(event) => { syncThumb(); onInput?.(event) }}
        onScroll={(event) => { syncThumb(); onScroll?.(event) }}
        className={cn('overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', className)}
      />
      <div ref={trackRef} aria-hidden className="pointer-events-none absolute inset-y-1.5 right-0.5 w-2">
        <div
          ref={thumbRef}
          hidden
          className="pointer-events-auto absolute w-full cursor-grab touch-none rounded-full bg-muted-foreground/45 bg-clip-content px-0.5 opacity-0 transition-opacity duration-150 group-focus-within/scroll:opacity-100 group-hover/scroll:opacity-100 hover:bg-muted-foreground/75 active:cursor-grabbing motion-reduce:transition-none forced-colors:bg-[CanvasText]"
          onPointerDown={(event) => {
            const textarea = textareaRef.current
            if (!textarea || !event.isPrimary || event.button !== 0) return
            event.preventDefault()
            dragRef.current = { pointerId: event.pointerId, y: event.clientY, scrollTop: textarea.scrollTop }
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current
            const textarea = textareaRef.current
            const track = trackRef.current
            if (!drag || drag.pointerId !== event.pointerId || !textarea || !track) return
            const travel = track.clientHeight - event.currentTarget.offsetHeight
            if (travel <= 0) return
            const overflow = textarea.scrollHeight - textarea.clientHeight
            textarea.scrollTop = drag.scrollTop + ((event.clientY - drag.y) / travel) * overflow
          }}
          onLostPointerCapture={() => { dragRef.current = null }}
          onWheel={(event) => {
            const textarea = textareaRef.current
            if (!textarea) return
            const scale = event.deltaMode === 1
              ? Number.parseFloat(getComputedStyle(textarea).lineHeight) || 16
              : event.deltaMode === 2 ? textarea.clientHeight : 1
            textarea.scrollTop += event.deltaY * scale
          }}
        />
      </div>
    </div>
  )
}
