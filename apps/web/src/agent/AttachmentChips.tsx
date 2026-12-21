/**
 * Controlled chips row for the send-box draft list: attachment chips plus any
 * leading chip the composer contributes (the pending script selection). The
 * parent owns the items; this component only reports remove/retry intent.
 */
import type { ReactNode } from 'react'
import { CircleNotch, X } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n/index.js'
import type { DraftAttachment } from './attachment-api.js'
import { FileAttachmentCard, isImageAttachment } from './FileAttachmentCard.js'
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
  return <div
    data-testid="pi-attachments"
    className="flex flex-nowrap items-start gap-1.5 overflow-x-auto pt-2.5 pe-2.5 [scrollbar-width:none] [&>*]:shrink-0"
  >
    {children}
    {items.map((item) => {
      if (item.pastedText) {
        return <div key={item.key} data-testid="pi-attachment-item" className="w-[180px]">
          <PastedTextCard
            data={item.pastedText}
            onShow={() => onShowPastedText?.(item)}
            onRemove={() => onRemove(item)}
          />
        </div>
      }
      const name = item.attachment?.originalName ?? item.file?.name ?? t('agent.attachment.fallbackName')
      const size = item.attachment?.sizeBytes ?? item.file?.size
      const mediaType = item.attachment?.mimeType ?? item.file?.type ?? ''
      const error = item.error && item.error.length > 160 ? `${item.error.slice(0, 157)}…` : item.error
      return <div
        key={item.key}
        data-testid="pi-attachment-item"
        className="group/attachment relative w-[180px] rounded-xl border border-border/70 bg-muted/15 transition-[border-color,background-color] duration-150 hover:border-foreground/15 hover:bg-muted/25"
      >
        <FileAttachmentCard
          name={name}
          mediaType={mediaType}
          sizeBytes={size}
          thumbnail={isImageAttachment(mediaType) ? item.attachment?.downloadUrl ?? item.file : undefined}
          error={item.status === 'error' ? error : undefined}
          status={item.status === 'uploading' ? (
            <span className="inline-flex items-center gap-1">
              <CircleNotch className="size-3 animate-spin" />
              {t('agent.attachment.uploading')}
            </span>
          ) : undefined}
          className="w-full min-w-0 max-w-none p-1.5 pr-6"
          action={item.status === 'error' ? (
            <button
              type="button"
              aria-label={t('agent.attachment.retry', { name })}
              onClick={() => onRetry(item)}
              className="shrink-0 self-center rounded px-1.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
            >
              {t('common.retry')}
            </button>
          ) : undefined}
        />
        {item.status !== 'uploading' && (
          <button
            type="button"
            aria-label={t('agent.attachment.remove', { name })}
            onClick={() => onRemove(item)}
            className="pointer-events-none absolute right-[5px] top-[5px] z-10 flex size-5 -translate-y-1/2 translate-x-1/2 items-center justify-center rounded-full border border-border/70 bg-background text-muted-foreground opacity-0 shadow-sm transition-[opacity,background-color,color] duration-150 hover:bg-muted hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 group-hover/attachment:pointer-events-auto group-hover/attachment:opacity-100 group-focus-within/attachment:pointer-events-auto group-focus-within/attachment:opacity-100"
          >
            <X className="size-3" />
          </button>
        )}
      </div>
    })}
  </div>
}
