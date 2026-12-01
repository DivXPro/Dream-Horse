import { useState, type ReactNode } from 'react'
import { DownloadSimple, X } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import { buttonVariants } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

export function ImageAttachment({ name, url, fallback }: {
  name: string
  url: string
  fallback: ReactNode
}) {
  const { t } = useTranslation()
  const [failedUrl, setFailedUrl] = useState<string>()
  if (failedUrl === url) return fallback

  return (
    <Dialog>
      <DialogTrigger
        type="button"
        aria-label={t('media.imageArea.previewDialog', { alt: name })}
        className="block w-fit min-w-0 max-w-[min(100%,18rem)] cursor-zoom-in rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <img
          src={url}
          alt={name}
          loading="lazy"
          decoding="async"
          className="block h-auto max-h-52 w-auto max-w-full rounded-xl object-contain"
          onError={() => setFailedUrl(url)}
        />
      </DialogTrigger>
      <DialogContent
        className="w-fit min-w-[min(16rem,calc(100%-2rem))] max-w-[calc(100%-2rem)] grid-cols-[minmax(0,1fr)] gap-3 rounded-2xl"
        overlayClassName="bg-black/75"
      >
        <div className="flex min-w-0 items-center gap-2">
          <DialogTitle className="min-w-0 flex-1 truncate" title={name}>{name}</DialogTitle>
          <a
            href={url}
            download={name}
            target="_blank"
            rel="noreferrer"
            aria-label={t('media.imageArea.download')}
            className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
          >
            <DownloadSimple aria-hidden="true" />
          </a>
          <DialogClose variant="ghost" size="icon-sm" aria-label={t('media.imageArea.close')}>
            <X aria-hidden="true" />
          </DialogClose>
        </div>
        <img
          src={url}
          alt={name}
          className="mx-auto h-auto max-h-[calc(100dvh-8rem)] w-auto max-w-full rounded-lg object-contain"
        />
      </DialogContent>
    </Dialog>
  )
}
