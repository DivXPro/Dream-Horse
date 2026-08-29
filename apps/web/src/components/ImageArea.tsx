import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Expand, ImageOff } from 'lucide-react'
import { Button } from '@/components/ui/button'

export type ImageAreaProps = {
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  alt: string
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
 * preview icon button opens the image in a full-screen lightbox (overlay
 * click or Escape closes; the preview never counts as an area click). The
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
}: ImageAreaProps) {
  const [previewOpen, setPreviewOpen] = useState(false)

  // Escape closes the lightbox.
  useEffect(() => {
    if (!previewOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreviewOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [previewOpen])

  return (
    <div
      data-testid="image-area"
      className={`relative flex items-center justify-center bg-muted ${className ?? ''}`}
      onClick={onClick}
    >
      {badge}
      {imageUrl ? (
        <img src={imageUrl} alt={alt} className="h-full w-full object-cover" />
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
          className="absolute right-1.5 top-1.5 bg-background/80"
          onClick={(event) => {
            event.stopPropagation()
            setPreviewOpen(true)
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
            aria-label={`${alt}预览`}
            data-testid="image-preview-overlay"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-8"
            onClick={() => setPreviewOpen(false)}
          >
            <img
              src={imageUrl}
              alt={alt}
              className="max-h-full max-w-full rounded-md object-contain"
            />
          </div>,
          document.body,
        )}
    </div>
  )
}
