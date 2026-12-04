import { useImperativeHandle, useRef, useState } from 'react'
import { ArrowsOut as Expand, ImageBroken as ImageOff } from '@phosphor-icons/react'
import { ImageOverlayButton } from '@/components/ui/icon-tooltip'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import { ImagePreview, type ImagePreviewEdit, type ImagePreviewItem, type ImagePreviewOrigin } from './ImagePreview.js'

export type { ImagePreviewEdit, ImagePreviewItem } from './ImagePreview.js'

export type ImageAreaProps = {
  ref?: React.Ref<{ openPreview(): void }>
  /** Resolved image url, or null for the placeholder. */
  imageUrl: string | null
  alt: string
  /** Optional ordered gallery used only by the lightbox. */
  previewImages?: readonly ImagePreviewItem[]
  previewEdit?: ImagePreviewEdit
  /** Identifies a related set, rather than a reel of alternate image versions. */
  collectionTitle?: string
  showPreviewButton?: boolean
  /** Placeholder hint text; falls back to a built-in per-locale default. */
  placeholder?: string
  className?: string
  /** Whole-area click. */
  onClick?(): void
  /** Top-left overlay (e.g. the shot number badge). */
  badge?: React.ReactNode
  /** Bottom-left overlay actions (e.g. an upload button). */
  actions?: React.ReactNode
  /** Observe the decoded dimensions of the card image. */
  onImageLoad?(event: React.SyntheticEvent<HTMLImageElement>): void
}

export function ImageArea({
  ref,
  imageUrl,
  alt,
  placeholder,
  className,
  onClick,
  badge,
  actions,
  onImageLoad,
  previewImages,
  previewEdit,
  collectionTitle,
  showPreviewButton = true,
}: ImageAreaProps) {
  const { t } = useTranslation()
  const imageRef = useRef<HTMLImageElement>(null)
  const [origin, setOrigin] = useState<ImagePreviewOrigin | null>(null)
  const openPreview = (trigger?: HTMLElement) => {
    if (imageUrl) setOrigin((current) => current ?? { image: imageRef.current, trigger: trigger ?? null })
  }
  useImperativeHandle(ref, () => ({ openPreview }))

  return (
    <div
      data-testid="image-area"
      tabIndex={imageUrl && showPreviewButton ? -1 : undefined}
      className={cn('group group/image-actions relative flex items-center justify-center bg-muted', className)}
      onClick={onClick}
    >
      {badge}
      {imageUrl ? (
        <img
          ref={imageRef}
          src={imageUrl}
          alt={alt}
          draggable={false}
          className="h-full w-full select-none object-cover"
          onDoubleClickCapture={(event) => {
            event.stopPropagation()
            openPreview()
          }}
          onLoad={onImageLoad}
          onDragStart={(event) => event.preventDefault()}
        />
      ) : (
        <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground/40">
          <ImageOff className="size-5" />
          {placeholder ?? t('media.imageArea.placeholder')}
        </span>
      )}
      {actions}
      {imageUrl && showPreviewButton && (
        <ImageOverlayButton
          data-image-preview=""
          label={t('media.imageArea.preview')}
          className="nodrag image-hover-action absolute right-2 top-2 z-10"
          onClick={(event) => {
            event.stopPropagation()
            openPreview(event.currentTarget)
          }}
        >
          <Expand />
        </ImageOverlayButton>
      )}
      {origin && imageUrl && (
        <ImagePreview
          imageUrl={imageUrl}
          alt={alt}
          origin={origin}
          onClose={() => setOrigin(null)}
          previewImages={previewImages}
          previewEdit={previewEdit}
          allowCollection
          collectionTitle={collectionTitle}
        />
      )}
    </div>
  )
}
