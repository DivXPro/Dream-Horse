/**
 * Controlled chips row for the send-box draft list: attachment chips plus any
 * leading chip the composer contributes (the pending script selection). The
 * parent owns the items; this component only reports remove/retry intent.
 */
import type { ReactNode } from 'react'
import { Paperclip, X } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import type { DraftAttachment } from './attachment-api.js'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function AttachmentChips({ items, onRemove, onRetry, children }: {
  items: DraftAttachment[]
  onRemove: (item: DraftAttachment) => void
  onRetry: (item: DraftAttachment) => void
  /** Chips that share the row with the attachments, rendered first. */
  children?: ReactNode
}) {
  const { t } = useTranslation()
  return <div data-testid="pi-attachments" className="flex flex-wrap items-center gap-1.5">
    {children}
    {items.map((item) => {
      const name = item.attachment?.originalName ?? item.file?.name ?? t('agent.attachment.fallbackName')
      const size = item.attachment?.sizeBytes ?? item.file?.size
      const error = item.error && item.error.length > 160 ? `${item.error.slice(0, 157)}…` : item.error
      return <div
        key={item.key}
        className="flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md bg-muted/70 py-1 pr-1 pl-1.5 text-[11.5px] text-muted-foreground"
      >
        <Paperclip className="size-3 shrink-0 opacity-70" />
        <span className="min-w-0 truncate">{name}</span>
        {size !== undefined && <span className="shrink-0 opacity-60">{formatBytes(size)}</span>}
        {item.status === 'uploading' && <span className="shrink-0">{t('agent.attachment.uploading')}</span>}
        {item.status === 'error' && error && <span className="max-w-64 truncate text-destructive" title={item.error}>{error}</span>}
        {item.status === 'error' && (
          <button
            type="button"
            aria-label={t('agent.attachment.retry', { name })}
            onClick={() => onRetry(item)}
            className="shrink-0 rounded px-1 font-medium text-foreground transition-colors hover:bg-background/70"
          >
            {t('common.retry')}
          </button>
        )}
        {item.status !== 'uploading' && (
          <button
            type="button"
            aria-label={t('agent.attachment.remove', { name })}
            onClick={() => onRemove(item)}
            className="-my-1 flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        )}
      </div>
    })}
  </div>
}
