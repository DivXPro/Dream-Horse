/**
 * Controlled chips row for the send-box draft attachment list. The parent owns
 * the items; this component only reports remove/retry intent by item.
 */
import { Paperclip, X } from 'lucide-react'
import type { DraftAttachment } from './attachment-api.js'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function AttachmentChips({ items, onRemove, onRetry }: {
  items: DraftAttachment[]
  onRemove: (item: DraftAttachment) => void
  onRetry: (item: DraftAttachment) => void
}) {
  return <div data-testid="pi-attachments" className="mb-2 flex flex-wrap gap-2">
    {items.map((item) => {
      const name = item.attachment?.originalName ?? item.file?.name ?? '附件'
      const size = item.attachment?.sizeBytes ?? item.file?.size
      const error = item.error && item.error.length > 160 ? `${item.error.slice(0, 157)}…` : item.error
      return <div key={item.key} className="flex items-center gap-2 rounded-lg border border-border px-2 py-1 text-xs">
        <Paperclip className="size-3.5" /><span>{name}</span>
        {size !== undefined && <span className="text-muted-foreground">{formatBytes(size)}</span>}
        {item.status === 'uploading' && <span>上传中</span>}
        {item.status === 'error' && error && <span className="max-w-64 truncate text-destructive" title={item.error}>{error}</span>}
        {item.status === 'error' && <button type="button" aria-label={`重试 ${name}`} onClick={() => onRetry(item)}>重试</button>}
        {item.status !== 'uploading' && <button type="button" aria-label={`移除 ${name}`} onClick={() => onRemove(item)}><X className="size-3" /></button>}
      </div>
    })}
  </div>
}
