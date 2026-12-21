import { useEffect, useState, type ReactNode } from 'react'
import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileDoc,
  FileImage,
  FilePdf,
  FilePpt,
  FileText,
  FileVideo,
  FileXls,
} from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { cn } from '@/lib/utils'

type FilePresentation = {
  icon: Icon
  tileClassName: string
  typeLabel: string
}

export function isImageAttachment(mediaType: string): boolean {
  return mediaType.toLowerCase().startsWith('image/')
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
}

function filePresentation(name: string, mediaType: string): FilePresentation {
  const extension = extensionOf(name)
  const mime = mediaType.toLowerCase()
  const typeLabel = extension && extension.length <= 6
    ? extension.toUpperCase()
    : mediaType.split('/')[1]?.split(/[+;]/)[0]?.replace(/^x-/, '').toUpperCase() || 'FILE'

  if (mime === 'application/pdf' || extension === 'pdf') {
    return { icon: FilePdf, tileClassName: 'bg-[#e6523f] text-white', typeLabel: 'PDF' }
  }
  if (mime.includes('word') || ['doc', 'docx', 'rtf', 'odt'].includes(extension)) {
    return { icon: FileDoc, tileClassName: 'bg-[#2f6fed] text-white', typeLabel }
  }
  if (mime.includes('spreadsheet') || mime.includes('excel') || ['xls', 'xlsx', 'csv', 'ods'].includes(extension)) {
    return { icon: FileXls, tileClassName: 'bg-[#228a57] text-white', typeLabel }
  }
  if (mime.includes('presentation') || mime.includes('powerpoint') || ['ppt', 'pptx', 'odp'].includes(extension)) {
    return { icon: FilePpt, tileClassName: 'bg-[#d4682f] text-white', typeLabel }
  }
  if (isImageAttachment(mime)) {
    return { icon: FileImage, tileClassName: 'bg-[#8a63d2] text-white', typeLabel }
  }
  if (mime.startsWith('audio/')) {
    return { icon: FileAudio, tileClassName: 'bg-[#c77916] text-white', typeLabel }
  }
  if (mime.startsWith('video/')) {
    return { icon: FileVideo, tileClassName: 'bg-[#d14f76] text-white', typeLabel }
  }
  if (mime.includes('zip') || mime.includes('archive') || ['zip', 'rar', '7z', 'tar', 'gz'].includes(extension)) {
    return { icon: FileArchive, tileClassName: 'bg-[#9a6b1f] text-white', typeLabel }
  }
  if (
    mime.includes('json') ||
    mime.includes('javascript') ||
    mime.includes('typescript') ||
    ['js', 'jsx', 'ts', 'tsx', 'json', 'css', 'html', 'py', 'rs', 'sql'].includes(extension)
  ) {
    return { icon: FileCode, tileClassName: 'bg-[#586173] text-white', typeLabel }
  }
  if (mime.startsWith('text/') || ['txt', 'md', 'markdown'].includes(extension)) {
    return { icon: FileText, tileClassName: 'bg-[#5b6b7a] text-white', typeLabel }
  }
  return { icon: File, tileClassName: 'bg-muted text-muted-foreground', typeLabel }
}

/** Compact file-size label in the reference style: `198.86KB`, not `198.86 KB`. */
export function formatFileSize(bytes: number): string {
  const fixed = (value: number) =>
    value.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${fixed(bytes / 1024)}KB`
  if (bytes < 1024 * 1024 * 1024) return `${fixed(bytes / (1024 * 1024))}MB`
  return `${fixed(bytes / (1024 * 1024 * 1024))}GB`
}

function useThumbnailUrl(thumbnail: string | File | undefined) {
  const file = typeof thumbnail === 'string' ? undefined : thumbnail
  const [local, setLocal] = useState<{ file: File; url: string }>()
  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== 'function') {
      setLocal(undefined)
      return
    }
    const url = URL.createObjectURL(file)
    setLocal({ file, url })
    return () => URL.revokeObjectURL(url)
  }, [file])
  if (typeof thumbnail === 'string') return thumbnail
  return local?.file === file ? local?.url : undefined
}

export function FileAttachmentCard({
  name,
  mediaType,
  sizeBytes,
  href,
  thumbnail,
  status,
  error,
  action,
  className,
}: {
  name: string
  mediaType: string
  sizeBytes?: number | undefined
  /** When present the whole card is a link (a sent attachment). */
  href?: string | undefined
  thumbnail?: string | File | undefined
  /** Secondary state, e.g. the uploading label owned by the composer. */
  status?: ReactNode
  error?: string | undefined
  /** Trailing control such as remove/retry in the composer. */
  action?: ReactNode
  className?: string | undefined
}) {
  const { icon: FileIcon, tileClassName, typeLabel } = filePresentation(name, mediaType)
  const thumbnailUrl = useThumbnailUrl(thumbnail)
  const [failedThumbnail, setFailedThumbnail] = useState<string>()
  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn('flex size-9 shrink-0 items-center justify-center rounded-[9px]', tileClassName)}
      >
        {thumbnailUrl && thumbnailUrl !== failedThumbnail ? (
          <img
            src={thumbnailUrl}
            alt=""
            decoding="async"
            className="size-full rounded-[inherit] bg-muted object-cover"
            onError={() => setFailedThumbnail(thumbnailUrl)}
          />
        ) : (
          <FileIcon className="size-5" weight="fill" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span
          title={name}
          className="block truncate text-[13px] font-medium leading-[18px] text-foreground"
        >
          {name}
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] leading-[15px] text-muted-foreground">
          <span className="shrink-0">{typeLabel}</span>
          {sizeBytes !== undefined && (
            <span className="shrink-0 tabular-nums">{formatFileSize(sizeBytes)}</span>
          )}
          {status && <span className="min-w-0 truncate">{status}</span>}
        </span>
        {error && (
          <span title={error} className="mt-0.5 block truncate text-[11px] leading-[15px] text-destructive">
            {error}
          </span>
        )}
      </span>
      {action}
    </>
  )
  const cardClassName = cn(
    'group/file flex w-fit min-w-[180px] max-w-[300px] items-center gap-2.5 rounded-xl p-1 text-left',
    href && 'transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
    className,
  )

  if (href) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={cardClassName}>
        {content}
      </a>
    )
  }
  return <div className={cardClassName}>{content}</div>
}
