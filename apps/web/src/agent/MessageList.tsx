import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { UIMessage } from 'ai'
import { cn } from '@/lib/utils'
import { ToolCard } from './ToolCard.js'
import type { ToolPart } from './ToolCard.js'
import { ThinkingDots } from './ThinkingDots.js'

type ChatStatus = 'submitted' | 'streaming' | 'ready' | 'error'

// No @tailwindcss/typography in this repo — style markdown elements inline.
// remark-gfm covers tables/strikethrough/task lists, which the models emit often.
const markdownClass = cn(
  '[&_p]:my-2 [&_ul]:my-2 [&_ol]:my-2 [&_ul]:list-disc [&_ul]:pl-4 [&_ol]:list-decimal [&_ol]:pl-4 [&_li]:mt-1 [&_li_p]:my-0.5',
  '[&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_table]:text-xs',
  '[&_th]:border [&_th]:border-border [&_th]:bg-background [&_th]:px-2 [&_th]:py-1 [&_th]:text-left',
  '[&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1',
  '[&_code]:rounded [&_code]:bg-background [&_code]:px-1 [&_code]:text-xs',
  '[&_pre]:my-1 [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-background [&_pre]:p-2',
  '[&_h1]:mt-2 [&_h1]:font-semibold [&_h2]:mt-2 [&_h2]:font-semibold [&_h3]:mt-1 [&_h3]:font-semibold',
)

/** The scrollable transcript: user right / PI left, tool calls inline. */
export function MessageList({ messages, status }: { messages: UIMessage[]; status: ChatStatus }) {
  return (
    <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
      {messages.length === 0 && (
        <p className="pt-8 text-center text-sm text-muted-foreground">
          我是 PI,可以帮你读剧本、改文档、自动分镜、发起生图/生视频任务。
        </p>
      )}
      {messages.map((m) => {
        const isUser = m.role === 'user'
        const body = (
          <>
            {m.parts.map((part, i) => {
              if (part.type === 'text') {
                return isUser ? (
                  <p key={i} className="whitespace-pre-wrap">{part.text}</p>
                ) : (
                  <div key={i} className={cn('text-sm', markdownClass)}>
                    <Markdown remarkPlugins={[remarkGfm]}>{part.text}</Markdown>
                  </div>
                )
              }
              if (part.type.startsWith('tool-')) {
                return <ToolCard key={i} part={part as unknown as ToolPart} />
              }
              return null
            })}
          </>
        )
        // assistant 回复全宽、无气泡;user 保持右侧气泡。
        return isUser ? (
          <div key={m.id} data-role={m.role} className="flex justify-end">
            <div className="max-w-[85%] rounded-xl bg-primary px-3 py-2 text-sm text-primary-foreground">{body}</div>
          </div>
        ) : (
          <div key={m.id} data-role={m.role}>
            {body}
          </div>
        )
      })}
      {(status === 'submitted' || status === 'streaming') && <ThinkingDots />}
    </div>
  )
}
