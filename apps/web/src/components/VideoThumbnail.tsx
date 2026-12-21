import { useEffect, useRef, useState } from 'react'
import { FilmStrip } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'

export function VideoThumbnail({
  src, lazy = false, className,
}: { src: string; lazy?: boolean; className?: string }) {
  const thumbnail = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(!lazy)
  const [failedSrc, setFailedSrc] = useState<string>()

  useEffect(() => {
    if (visible || !thumbnail.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      setVisible(true)
      observer.disconnect()
    })
    observer.observe(thumbnail.current)
    return () => observer.disconnect()
  }, [visible])

  return (
    <span ref={thumbnail} aria-hidden="true" className={cn(
      'relative grid aspect-video place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground',
      className,
    )}>
      <FilmStrip className="size-4" />
      {visible && failedSrc !== src && (
        <video key={src} src={`${src}#t=0.1`} muted playsInline preload="metadata"
          onError={() => setFailedSrc(src)} className="pointer-events-none absolute inset-0 size-full object-cover" />
      )}
    </span>
  )
}
