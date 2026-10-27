/**
 * Controlled chips row for the send-box draft attachment list. The parent owns
 * the items; this component only reports remove/retry intent by item.
 */
import { Paperclip, X } from 'lucide-react'
import type { DraftAttachment } from './attachment-api.js'

export function AttachmentChips({ items, onRemove, onRetry }: {
  items: DraftAttachment[]
  onRemove: (item: DraftAttachment) => void
  onRetry: (item: DraftAttachment) => void
}) {
  return <div data-testid="pi-attachments" className="mb-2 flex flex-wrap gap-2">
    {items.map((item) => {
      const name = item.attachment?.originalName ?? item.file?.name ?? '附件'
      return <div key={item.key} className="flex items-center gap-2 rounded-lg border border-border px-2 py-1 text-xs">
        <Paperclip className="size-3.5" /><span>{name}</span>
        {item.status === 'uploading' && <span>上传中</span>}
        {item.status === 'error' && <button type="button" aria-label={`重试 ${name}`} onClick={() => onRetry(item)}>重试</button>}
        {item.status !== 'uploading' && <button type="button" aria-label={`移除 ${name}`} onClick={() => onRemove(item)}><X className="size-3" /></button>}
      </div>
    })}
  </div>
}
