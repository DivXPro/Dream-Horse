import { useRef, useState, type ReactNode } from 'react'
import { ImagePreview, type ImagePreviewOrigin } from '@/components/ImagePreview.js'
import { useTranslation } from '@/i18n/index.js'

export function ImageAttachment({ name, url, fallback }: {
  name: string
  url: string
  fallback: ReactNode
}) {
  const { t } = useTranslation()
  const [failedUrl, setFailedUrl] = useState<string>()
  const imageRef = useRef<HTMLImageElement>(null)
  const [origin, setOrigin] = useState<ImagePreviewOrigin | null>(null)
  if (failedUrl === url) return fallback

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={t('media.imageArea.previewDialog', { alt: name })}
        className="block w-fit min-w-0 max-w-[min(100%,18rem)] cursor-zoom-in rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        onClick={(event) => setOrigin({ image: imageRef.current, trigger: event.currentTarget })}
      >
        <img
          ref={imageRef}
          src={url}
          alt={name}
          loading="lazy"
          decoding="async"
          className="block h-auto max-h-52 w-auto max-w-full rounded-xl object-contain"
          onError={() => setFailedUrl(url)}
        />
      </button>
      {origin && (
        <ImagePreview
          imageUrl={url}
          alt={name}
          downloadName={name}
          origin={origin}
          onClose={() => setOrigin(null)}
          footer={() => <p className="truncate text-sm text-white/75" title={name}>{name}</p>}
        />
      )}
    </>
  )
}
