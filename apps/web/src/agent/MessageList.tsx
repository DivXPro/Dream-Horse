import Markdown from 'react-markdown'
import type { UIMessage } from 'ai'
import { cn } from '@/lib/utils'
import { ToolCard } from './ToolCard.js'
import type { ToolPart } from './ToolCard.js'

type ChatStatus = 'submitted' | 'streaming' | 'ready' | 'error'

/** The scrollable transcript: user right / PI left, tool calls inline. */
export function MessageList({ messages, status }: { messages: UIMessage[]; status: ChatStatus }) {
  return (
    <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
      {messages.length === 0 && (
        <p className="pt-8 text-center text-sm text-muted-foreground">
          我是 PI,可以帮你读剧本、改文档、自动分镜、发起生图/生视频任务。
        </p>
      )}
      {messages.map((m) => (
        <div key={m.id} data-role={m.role} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
          <div
            className={cn(
              'max-w-[85%] rounded-xl px-3 py-2 text-sm',
              m.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground',
            )}
          >
            {m.parts.map((part, i) => {
              if (part.type === 'text') {
                return m.role === 'assistant' ? (
                  <div key={i} className="prose-sm [&_p]:my-1 [&_ul]:my-1">
                    <Markdown>{part.text}</Markdown>
                  </div>
                ) : (
                  <p key={i} className="whitespace-pre-wrap">{part.text}</p>
                )
              }
              if (part.type.startsWith('tool-')) {
                return <ToolCard key={i} part={part as unknown as ToolPart} />
              }
              return null
            })}
          </div>
        </div>
      ))}
      {(status === 'submitted' || status === 'streaming') && (
        <p className="text-xs text-muted-foreground">PI 正在思考…</p>
      )}
    </div>
  )
}
