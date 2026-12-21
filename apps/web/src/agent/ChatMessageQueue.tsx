import type { UIMessage } from 'ai'
import { X } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import type { AgentAttachmentDto } from './attachment-api.js'
import type { AgentPromptRequest } from './prompt-request.js'

type QueuedAttachment = {
  file: File
  attachment?: AgentAttachmentDto
  upload?: Promise<AgentAttachmentDto>
}

export type QueuedChatMessage = {
  id: string
  parts: UIMessage['parts']
  files?: readonly QueuedAttachment[]
  references?: AgentPromptRequest['references']
  context: Promise<string | undefined>
  waitForPreviousTurn: boolean
}

export type ChatQueueStore = Map<string, QueuedChatMessage[]>

export function ChatMessageQueue({ messages, preparingId, paused, onRemove, onResume }: {
  messages: readonly QueuedChatMessage[]
  preparingId: string | null
  paused: boolean
  onRemove: (message: QueuedChatMessage) => void
  onResume: () => void
}) {
  const { t } = useTranslation()
  return (
    <section aria-label={t('agent.chat.queue')} className="mb-2 overflow-hidden rounded-lg border border-border bg-card text-xs">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
        <span role="status" className="font-medium text-muted-foreground">
          {t('agent.chat.queue')} · {messages.length}
        </span>
        {paused && (
          <Button type="button" variant="ghost" size="xs" onClick={onResume}>
            {t('agent.chat.resumeQueue')}
          </Button>
        )}
      </div>
      <ol className="max-h-28 overflow-y-auto border-t border-border/60">
        {messages.map((message) => {
          const preview = message.parts.find((part) => part.type === 'text')?.text.trim()
            || message.parts.find((part) => part.type === 'file')?.filename
            || message.files?.[0]?.file.name
            || t('agent.chat.attachmentFallback')
          return (
            <li key={message.id} className="flex items-center gap-2 px-2.5 py-0.5">
              <span className="min-w-0 flex-1 truncate" title={preview}>{preview}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t('agent.chat.cancelQueuedMessage', { message: preview })}
                title={t('agent.chat.cancelQueuedMessage', { message: preview })}
                disabled={preparingId === message.id}
                onClick={() => onRemove(message)}
              >
                <X />
              </Button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
