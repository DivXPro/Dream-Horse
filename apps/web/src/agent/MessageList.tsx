import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Paperclip, Pencil, RotateCcw, TriangleAlert } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { UIMessage } from 'ai'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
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

/** 用户消息超过该字数时折叠为 5 行,气泡内提供展开/收起。 */
const FOLD_TEXT_THRESHOLD = 200

/** 折叠预览把硬换行合并成流动文本:空行也占 line-clamp 的行数预算,不合并
    的话截断省略号会落在某一行行首,那一行就只剩省略号没有字。 */
const previewText = (text: string): string => text.replace(/\s*\n\s*/g, ' ')

/** 用户文本:短文本原样渲染;长文本默认 line-clamp-5 折叠,箭头开关在末行之下。 */
function UserText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  const foldable = text.length > FOLD_TEXT_THRESHOLD
  if (!foldable) return <p className="whitespace-pre-wrap">{text}</p>
  return (
    <>
      <p className={cn('whitespace-pre-wrap', !expanded && 'line-clamp-5')}>
        {expanded ? text : previewText(text)}
      </p>
      {/* 上下箭头开关在最后一行文字下面独占一行:文本列满宽,不为按钮留白。 */}
      <button
        type="button"
        aria-label={expanded ? '收起' : '展开'}
        aria-expanded={expanded}
        onClick={(event) => {
          event.stopPropagation()
          setExpanded((value) => !value)
        }}
        className="mt-0.5 flex h-5 w-5 items-center justify-center opacity-70 hover:opacity-100"
      >
        {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
    </>
  )
}

/** 提取用户消息的全部文本(编辑器的初始内容)。 */
function userTextOf(message: UIMessage): string {
  return message.parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
}

/**
 * ChatGPT 式行内再编辑:气泡原位换成编辑框,「发送」截断该消息之后的内容
 * 重跑(由 onSubmit 落到 useChat),「取消」还原。Enter 发送、Shift+Enter
 * 换行、Esc 取消;编辑态永远展示全文(不做长文折叠)。
 */
function UserMessageEditor({
  initialText,
  allowEmpty = false,
  onSubmit,
  onCancel,
}: {
  initialText: string
  /** 仅附件消息允许提交空文本:重发时保留 file parts(纯文本空白编辑仍禁止)。 */
  allowEmpty?: boolean
  onSubmit: (text: string) => void
  onCancel: () => void
}) {
  const [text, setText] = useState(initialText)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // 自动长高,封顶 10 行(编辑框比输入条宽容些)。
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = '0px'
    const line = parseFloat(getComputedStyle(el).lineHeight) || 20
    el.style.height = `${Math.min(el.scrollHeight, line * 10)}px`
  }, [text])

  const submit = () => {
    const trimmed = text.trim()
    if (trimmed || allowEmpty) onSubmit(trimmed)
  }

  return (
    <div className="w-full rounded-xl border border-border bg-card p-3 shadow-sm">
      <textarea
        ref={textareaRef}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          } else if (e.key === 'Escape') {
            onCancel()
          }
        }}
        rows={1}
        aria-label="编辑消息内容"
        className="block w-full resize-none bg-transparent text-sm leading-6 outline-none"
      />
      <div className="mt-2 flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          取消
        </Button>
        <Button type="button" size="sm" disabled={!text.trim() && !allowEmpty} onClick={submit}>
          发送
        </Button>
      </div>
    </div>
  )
}

/** The scrollable transcript: user right / PI left, tool calls inline. */
export function MessageList({
  messages,
  status,
  onRetry,
  onEditMessage,
}: {
  messages: UIMessage[]
  status: ChatStatus
  /** 失败轮次末尾的重试入口(ChatGPT 式,附着在消息流而非输入条)。 */
  onRetry?: () => void
  /** 用户消息再编辑重发:截断该消息之后的内容,以新文本重跑。 */
  onEditMessage?: (messageId: string, text: string) => void
}) {
  const busy = status === 'submitted' || status === 'streaming'
  const [editingId, setEditingId] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  // 跟随滚动意向:用户向上翻阅读历史时暂停自动滚动,避免流式增量把视图
  // 拽回底部(旧逻辑按“此刻是否贴近底部”判断,流式期间用户刚滚出 120px
  // 缓冲区就被拽回,表现为滚动卡住)。恢复跟随的时机:用户滚回底部附近,
  // 或发出新消息。
  const stickRef = useRef(true)
  const lastScrollTopRef = useRef(0)
  const messageCountRef = useRef(0)

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const last = messages[messages.length - 1]
    if (messages.length > messageCountRef.current && last?.role === 'user') {
      stickRef.current = true
    }
    messageCountRef.current = messages.length
    if (stickRef.current) el.scrollTop = el.scrollHeight
  }, [messages])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (nearBottom) {
      stickRef.current = true
    } else if (el.scrollTop < lastScrollTopRef.current) {
      // 向上滚且不贴近底部 = 用户主动离开;程序化的回底部只会向下滚。
      stickRef.current = false
    }
    lastScrollTopRef.current = el.scrollTop
  }

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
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
              if (part.type === 'file') {
                return (
                  <a
                    key={i}
                    href={part.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2 rounded-lg border border-border/40 px-3 py-2 text-sm hover:bg-muted"
                  >
                    <Paperclip className="size-4 shrink-0" />
                    <span className="min-w-0 truncate">{part.filename ?? '附件'}</span>
                    <span className="text-xs opacity-70">{part.mediaType}</span>
                  </a>
                )
              }
              return null
            })}
          </>
        )
        // assistant 回复全宽、无气泡;user 保持右侧气泡。
        return isUser ? (
          <div key={m.id} data-role={m.role} className="group flex flex-col items-end">
            {editingId === m.id ? (
              <UserMessageEditor
                initialText={userTextOf(m)}
                allowEmpty={m.parts.some((p) => p.type === 'file')}
                onSubmit={(text) => {
                  setEditingId(null)
                  onEditMessage?.(m.id, text)
                }}
                onCancel={() => setEditingId(null)}
              />
            ) : (
              <>
                <div className="max-w-[85%] rounded-xl bg-primary px-3 py-2 text-sm text-primary-foreground">{body}</div>
                {/* ChatGPT 式 hover 操作行:铅笔进编辑;150ms 淡入(motion-token)。 */}
                {onEditMessage !== undefined && !busy && (
                  <button
                    type="button"
                    aria-label="编辑消息"
                    onClick={() => setEditingId(m.id)}
                    className="mt-0.5 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity duration-150 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <div key={m.id} data-role={m.role}>
            {body}
          </div>
        )
      })}
      {(status === 'submitted' || status === 'streaming') && <ThinkingDots />}
      {/* 失败附着在消息流末尾(ChatGPT 式),重试即 regenerate 失败轮次。 */}
      {status === 'error' && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2">
          <TriangleAlert className="size-4 shrink-0 text-destructive" />
          <p className="min-w-0 flex-1 text-xs text-destructive">连接中断,请重试。</p>
          {onRetry !== undefined && (
            <Button type="button" variant="outline" size="sm" aria-label="重试" onClick={onRetry}>
              <RotateCcw className="size-3.5" />
              重试
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
