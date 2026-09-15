import { useEffect, useRef, useState } from 'react'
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
  // table 转 block 后 overflow-x-auto 才生效:宽表格在卡片内部横向滚动,
  // 不再把整个信息流撑出横向滚动条。
  '[&_table]:my-2 [&_table]:block [&_table]:w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:text-xs',
  '[&_th]:border [&_th]:border-border [&_th]:bg-background [&_th]:px-2 [&_th]:py-1 [&_th]:text-left',
  '[&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_td]:whitespace-nowrap',
  '[&_code]:rounded [&_code]:bg-background [&_code]:px-1 [&_code]:text-xs [&_code]:break-all',
  '[&_p]:break-words [&_li]:break-words',
  '[&_pre]:my-1 [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-background [&_pre]:p-2',
  '[&_h1]:mt-2 [&_h1]:font-semibold [&_h2]:mt-2 [&_h2]:font-semibold [&_h3]:mt-1 [&_h3]:font-semibold',
)

/** 用户消息超过该字数时折叠为 3 行,气泡内提供展开/收起。 */
const FOLD_TEXT_THRESHOLD = 200

/** 用户文本:短文本原样渲染;长文本默认 line-clamp-3 折叠,可展开。 */
function UserText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  const foldable = text.length > FOLD_TEXT_THRESHOLD
  if (!foldable) return <p className="whitespace-pre-wrap">{text}</p>
  return (
    <>
      <p className={cn('whitespace-pre-wrap', !expanded && 'line-clamp-3')}>{text}</p>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={(event) => {
          event.stopPropagation()
          setExpanded((value) => !value)
        }}
        className="mt-1 block text-xs opacity-70 underline-offset-2 hover:underline"
      >
        {expanded ? '收起' : '展开'}
      </button>
    </>
  )
}

/** The scrollable transcript: user right / PI left, tool calls inline. */
export function MessageList({ messages, status }: { messages: UIMessage[]; status: ChatStatus }) {
  const scrollRef = useRef<HTMLDivElement>(null)

  // 新消息/流式增量到达时滚到底部;用户上翻阅读历史时不打扰——
  // 只有本就贴近底部(120px 内)才跟随。
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (nearBottom) el.scrollTop = el.scrollHeight
  }, [messages])

  return (
    <div
      ref={scrollRef}
      className="flex-1 space-y-3 overflow-y-auto overflow-x-hidden px-3 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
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
                  <UserText key={i} text={part.text} />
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
