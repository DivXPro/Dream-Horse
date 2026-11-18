/**
 * Controlled chips row for the send-box draft list: attachment chips plus any
 * leading chip the composer contributes (the pending script selection). The
 * parent owns the items; this component only reports remove/retry intent.
 */
import type { ReactNode } from 'react'
import { CircleNotch, X } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import type { DraftAttachment } from './attachment-api.js'
import { FileAttachmentCard } from './FileAttachmentCard.js'
import { PastedTextCard } from './PastedTextCard.js'

export function AttachmentChips({ items, onRemove, onRetry, onShowPastedText, children }: {
  items: DraftAttachment[]
  onRemove: (item: DraftAttachment) => void
  onRetry: (item: DraftAttachment) => void
  onShowPastedText?: (item: DraftAttachment) => void
  /** Chips that share the row with the attachments, rendered first. */
  children?: ReactNode
}) {
  const { t } = useTranslation()
  return <div data-testid="pi-attachments" className="flex flex-wrap items-start gap-1.5">
    {children}
    {items.map((item) => {
      if (item.pastedText) {
        return <PastedTextCard
          key={item.key}
          data={item.pastedText}
          onShow={() => onShowPastedText?.(item)}
          onRemove={() => onRemove(item)}
        />
      }
      const name = item.attachment?.originalName ?? item.file?.name ?? t('agent.attachment.fallbackName')
      const size = item.attachment?.sizeBytes ?? item.file?.size
      const mediaType = item.attachment?.mimeType ?? item.file?.type ?? ''
      const error = item.error && item.error.length > 160 ? `${item.error.slice(0, 157)}…` : item.error
      return <FileAttachmentCard
        key={item.key}
        name={name}
        mediaType={mediaType}
        sizeBytes={size}
        error={item.status === 'error' ? error : undefined}
        status={item.status === 'uploading' ? (
          <span className="inline-flex items-center gap-1">
            <CircleNotch className="size-3 animate-spin" />
            {t('agent.attachment.uploading')}
          </span>
        ) : undefined}
        action={item.status === 'uploading' ? undefined : (
          <span className="flex shrink-0 items-center gap-0.5 self-center">
            {item.status === 'error' && (
              <button
                type="button"
                aria-label={t('agent.attachment.retry', { name })}
                onClick={() => onRetry(item)}
                className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
              >
                {t('common.retry')}
              </button>
            )}
            <button
              type="button"
              aria-label={t('agent.attachment.remove', { name })}
              onClick={() => onRemove(item)}
              className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </span>
        )}
      />
    })}
  </div>
}
