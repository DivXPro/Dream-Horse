import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, Expand, ImageOff, X } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type ImagePreviewItem = { url: string; alt: string }

export type ImageAreaProps = {
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  alt: string
  /** Optional ordered gallery used only by the lightbox. */
  previewImages?: readonly ImagePreviewItem[]
  /** Placeholder hint text, defaults to 尚无分镜图. */
  placeholder?: string
  className?: string
  /** Whole-area click. */
  onClick?(): void
  /** Top-left overlay (e.g. the shot number badge). */
  badge?: React.ReactNode
  /** Bottom-left overlay actions (e.g. an upload button). */
  actions?: React.ReactNode
}

/**
 * Generic image area: placeholder when empty, cover image when set, optional
 * overlay slots for a badge and action buttons. With an image present, a
 * hover-only preview icon button opens the image in a full-screen lightbox
 * that FLIP-animates out of the card image's on-screen rect (overlay click,
 * the 关闭 button, or Escape closes; the preview never counts as an area
 * click). Download and close buttons sit beside the previewed image. The
 * lightbox portals to document.body so it escapes the canvas's transformed
 * plane. Used by the shot cards today; built for any image+placeholder UI.
 */
export function ImageArea({
  imageUrl,
  alt,
  placeholder = '尚无分镜图',
  className,
  onClick,
  badge,
  actions,
  previewImages,
}: ImageAreaProps) {
  const gallery: readonly ImagePreviewItem[] = previewImages?.length
    ? previewImages
    : [{ url: imageUrl ?? '', alt }]
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const imageRef = useRef<HTMLImageElement>(null)
  const overlayImgRef = useRef<HTMLImageElement>(null)
  const originRectRef = useRef<DOMRect | null>(null)
  const galleryRef = useRef(gallery)
  galleryRef.current = gallery
  const cardUrlRef = useRef(imageUrl)
  cardUrlRef.current = imageUrl

  // Resolve the displayed index from the selected url so a gallery update
  // keeps the same image on screen; a removed selection falls back to the
  // card image, then to the first item.
  const resolveGalleryIndex = (items: readonly ImagePreviewItem[], url: string | null) => {
    if (url) {
      const selected = items.findIndex((item) => item.url === url)
      if (selected >= 0) return selected
    }
    const cardUrl = cardUrlRef.current
    if (cardUrl) {
      const card = items.findIndex((item) => item.url === cardUrl)
      if (card >= 0) return card
    }
    return 0
  }

  const previewIndex = resolveGalleryIndex(gallery, previewUrl)
  const currentPreview = gallery[previewIndex] ?? gallery[0]!

  const openPreview = () => {
    if (closing) return
    setPreviewUrl(imageUrl)
    originRectRef.current = imageRef.current?.getBoundingClientRect() ?? null
    setPreviewOpen(true)
  }

  const canGoPrevious = previewIndex > 0
  const canGoNext = previewIndex < gallery.length - 1
  // Navigation reads the latest gallery through refs inside the functional
  // update, so key/button handlers never act on a stale list or boundary.
  const goPrevious = () => {
    setPreviewUrl((url) => {
      const items = galleryRef.current
      const index = resolveGalleryIndex(items, url)
      return index > 0 ? items[index - 1]!.url : url
    })
  }
  const goNext = () => {
    setPreviewUrl((url) => {
      const items = galleryRef.current
      const index = resolveGalleryIndex(items, url)
      return index < items.length - 1 ? items[index + 1]!.url : url
    })
  }

  // Close is a transition, not an unmount: recapture the card image's rect
  // (the canvas may have panned since open) and let the effect below play it.
  const requestClose = () => {
    if (closing) return
    const fresh = imageRef.current?.getBoundingClientRect()
    if (fresh && fresh.width && fresh.height) originRectRef.current = fresh
    setClosing(true)
  }

  // Escape closes the lightbox.
  useEffect(() => {
    if (!previewOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
      if (event.key === 'ArrowLeft') goPrevious()
      if (event.key === 'ArrowRight') goNext()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [previewOpen, closing])

  // FLIP: on open, pin the lightbox image back onto the card image's rect,
  // then release it to its centered layout with a transform transition. The
  // image starts hidden until the start transform is on — the overlay <img>
  // lays out at 0×0 until its resource decodes, so we wait frames for a
  // measurable rect instead of flashing the full-size image first.
  useLayoutEffect(() => {
    if (!previewOpen) return
    const el = overlayImgRef.current
    const origin = originRectRef.current
    if (!el || !origin || !origin.width || !origin.height) return

    el.style.visibility = 'hidden'
    let frame = 0
    let attempts = 0
    const start = () => {
      const target = el.getBoundingClientRect()
      if ((!target.width || !target.height) && attempts++ < 30) {
        frame = requestAnimationFrame(start)
        return
      }
      if (!target.width || !target.height) {
        el.style.visibility = ''
        return
      }
      const dx = origin.x + origin.width / 2 - (target.x + target.width / 2)
      const dy = origin.y + origin.height / 2 - (target.y + target.height / 2)
      const sx = origin.width / target.width
      const sy = origin.height / target.height
      el.style.transition = 'none'
      el.style.transformOrigin = 'center'
      el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`
      el.style.visibility = ''
      frame = requestAnimationFrame(() => {
        el.style.transition = 'transform 260ms cubic-bezier(0.32, 0.72, 0, 1)'
        el.style.transform = ''
      })
    }
    start()
    return () => cancelAnimationFrame(frame)
  }, [previewOpen])

  // Exit FLIP + fade: send the image back to the card rect, fade the
  // backdrop (style opacity on the overlay below), unmount after playing.
  useEffect(() => {
    if (!closing) return
    const el = overlayImgRef.current
    const origin = originRectRef.current
    if (el && origin && origin.width && origin.height) {
      const target = el.getBoundingClientRect()
      if (target.width && target.height) {
        const dx = origin.x + origin.width / 2 - (target.x + target.width / 2)
        const dy = origin.y + origin.height / 2 - (target.y + target.height / 2)
        const sx = origin.width / target.width
        const sy = origin.height / target.height
        el.style.transition = 'transform 200ms cubic-bezier(0.4, 0, 1, 1)'
        el.style.transformOrigin = 'center'
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`
      }
    }
    const timer = window.setTimeout(() => {
      setPreviewOpen(false)
      setClosing(false)
    }, 210)
    return () => clearTimeout(timer)
  }, [closing])

  return (
    <div
      data-testid="image-area"
      className={cn('group relative flex items-center justify-center bg-muted', className)}
      onClick={onClick}
    >
      {badge}
      {imageUrl ? (
        <img ref={imageRef} src={imageUrl} alt={alt} className="h-full w-full object-cover" />
      ) : (
        <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
          <ImageOff className="size-5" />
          {placeholder}
        </span>
      )}
      {actions}
      {imageUrl && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="预览图片"
          className="absolute right-2 top-2 bg-background/80 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          onClick={(event) => {
            event.stopPropagation()
            openPreview()
          }}
        >
          <Expand />
        </Button>
      )}

      {previewOpen &&
        imageUrl &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${currentPreview.alt}预览`}
            data-testid="image-preview-overlay"
            className={`fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-8 transition-opacity duration-200 ${
              closing ? '' : 'animate-in fade-in'
            }`}
            style={{ opacity: closing ? 0 : undefined }}
            onClick={(event) => {
              if (event.target === event.currentTarget) requestClose()
            }}
          >
            <div
              className="flex max-h-full max-w-full items-start gap-3"
              onClick={(event) => event.stopPropagation()}
            >
              <img
                ref={overlayImgRef}
                src={currentPreview.url}
                alt={currentPreview.alt}
                className="max-h-[calc(100vh-4rem)] max-w-[calc(100vw-8rem)] rounded-md object-contain"
              />
              <div className="flex shrink-0 flex-col gap-2">
                <a
                  aria-label="下载图片"
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
                    'bg-background/10 text-white hover:bg-background/25 hover:text-white',
                  )}
                  href={currentPreview.url}
                  download
                >
                  <Download />
                </a>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="关闭预览"
                  className="bg-background/10 text-white hover:bg-background/25 hover:text-white"
                  onClick={requestClose}
                >
                  <X />
                </Button>
              </div>
            </div>
            {gallery.length > 1 && (
              <>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  aria-label="上一张图片"
                  disabled={!canGoPrevious}
                  className="absolute left-4 top-1/2 size-11 -translate-y-1/2 rounded-full bg-background/10 text-white hover:bg-background/25 hover:text-white"
                  onClick={(event) => {
                    event.stopPropagation()
                    goPrevious()
                  }}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  aria-label="下一张图片"
                  disabled={!canGoNext}
                  className="absolute right-4 top-1/2 size-11 -translate-y-1/2 rounded-full bg-background/10 text-white hover:bg-background/25 hover:text-white"
                  onClick={(event) => {
                    event.stopPropagation()
                    goNext()
                  }}
                >
                  <ChevronRight />
                </Button>
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
