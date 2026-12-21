import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDown, CaretDown as ChevronDown, CaretUp as ChevronUp, Pencil, Play, Warning as TriangleAlert } from '@phosphor-icons/react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { UIMessage } from 'ai'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'
import { Button } from '@/components/ui/button'
import { IconSwap } from '@/components/ui/icon-swap'
import { ToolCard } from './ToolCard.js'
import type { ToolPart } from './ToolCard.js'
import { ThinkingDots } from './ThinkingDots.js'
import { groupAssistantParts } from './message-activity.js'
import type { ActivityNode } from './message-activity.js'
import { WorkActivityGroup } from './activity/WorkActivityGroup.js'
import { ThinkingActivity } from './activity/ThinkingActivity.js'
import { ReadToolGroup } from './activity/ReadToolGroup.js'
import { ResourceChangeCard } from './activity/ResourceChangeCard.js'
import { ScriptTaskCard } from './activity/ScriptTaskCard.js'
import type { ScriptTaskInterruption } from './activity/ScriptTaskCard.js'
import { ScriptWriteToolGroup } from './activity/ScriptWriteToolGroup.js'
import { CameraStudioWriteToolGroup } from './activity/CameraStudioWriteToolGroup.js'
import { OperationWriteToolGroup } from './activity/OperationWriteToolGroup.js'
import { DramaResourceTagGroup } from './DramaResourceTag.js'
import { FileAttachmentCard, isImageAttachment } from './FileAttachmentCard.js'
import { ImageAttachment } from './ImageAttachment.js'
import { PastedTextCard } from './PastedTextCard.js'
import { SelectionCard } from './SelectionCard.js'
import { BudgetLimitCard } from './activity/BudgetLimitCard.js'
import type { SelectionContext } from './selection-context.js'
import type { AgentAttachmentDto } from './attachment-api.js'
import type { PastedTextData } from './pasted-text.js'
import type { DramaResourceTarget } from '@dreamloom/script-core'
import { requestSelectionRange } from '../views/selection-request.js'
import { useSmoothedText } from './smoothed-text.js'
import { groupDramaResourceRefParts } from './resource-ref.js'
import { parseAgentBudgetPart, parseDramaResourceRefPart } from '@dreamloom/script-core'

type ChatStatus = 'submitted' | 'streaming' | 'ready' | 'error' | 'stopped'
type FilePart = Extract<UIMessage['parts'][number], { type: 'file' }>
type RenderFileCard = (part: FilePart, key: string, className?: string) => ReactNode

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

/** 距底不超过该值即视为「贴底」;离底后要回到这个范围内才恢复跟随。 */
const BOTTOM_EPS = 8

/** 折叠预览把硬换行合并成流动文本:空行也占 line-clamp 的行数预算,不合并
    的话截断省略号会落在某一行行首,那一行就只剩省略号没有字。 */
const previewText = (text: string): string => text.replace(/\s*\n\s*/g, ' ')

/** Newest user message in the transcript; assistant/tool-only turns return null. */
function latestUserMessageId(messages: readonly UIMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user') return message.id
  }
  return null
}

/**
 * 单条消息的 markdown 解析是整棵消息流最贵的部分(react-markdown/micromark
 * 每次渲染都会重新解析)。流式期间 messages 每来一个 delta 就换新数组,若不做
 * 记忆,历史消息会被反复重解析——长会话下直接把主线程占满,表现为滚动失控、
 * 按钮动画停帧。按文本内容 memo 后,已完成的正文只在文本真正变化时解析。
 */
const MarkdownBlock = memo(function MarkdownBlock({ text }: { text: string }) {
  const { t } = useTranslation()
  return (
    <Markdown remarkPlugins={[remarkGfm]} components={{
      img: ({ src, alt }) => src
        ? <ImageAttachment name={alt || t('agent.chat.attachmentFallback')} url={src} fallback={<a href={src}>{alt || src}</a>} />
        : null,
    }}>{text}</Markdown>
  )
})

/** Assistant activity is expensive to regroup: a large script import contains
    hundreds of parts. Keep both the grouping and the historical subtree stable
    while unrelated messages stream, so tool cards and reasoning do not rerender. */
const AssistantActivity = memo(function AssistantActivity({
  message,
  streaming,
  taskInterruption,
  fileCard,
  onContentChange,
  onResourceNavigate,
  budgetContinuationAvailable,
  onContinueBudget,
}: {
  message: UIMessage
  streaming: boolean
  taskInterruption: ScriptTaskInterruption | undefined
  fileCard: RenderFileCard
  onContentChange: () => void
  onResourceNavigate: (target: DramaResourceTarget) => void
  budgetContinuationAvailable: boolean
  onContinueBudget?: (() => void) | undefined
}) {
  const nodes: ActivityNode[] = useMemo(() => groupAssistantParts(message), [message])
  return nodes.map((node, nodeIndex) => {
    const tailGroup = streaming && nodeIndex === nodes.length - 1
    switch (node.kind) {
      case 'text':
        return (
          <AssistantText
            key={node.key}
            text={node.part.text}
            streaming={streaming}
            onContentChange={onContentChange}
          />
        )
      case 'file':
        return fileCard(node.part, node.key)
      case 'reasoning':
        return <ThinkingActivity key={node.key} parts={node.parts} streaming={tailGroup} />
      case 'work':
        return <WorkActivityGroup key={node.key} group={node} streaming={streaming}
          messageId={message.id} onResourceNavigate={onResourceNavigate} />
      case 'read-tools':
        return <ReadToolGroup key={node.key} parts={node.parts} />
      case 'script-write-tools':
        return <ScriptWriteToolGroup key={node.key} parts={node.parts} />
      case 'camera-studio-write-tools':
        return <CameraStudioWriteToolGroup key={node.key} parts={node.parts} />
      case 'interactive-write-tools':
        return <OperationWriteToolGroup key={node.key} parts={node.parts} translationKey="agent.interactiveWriteGroup" />
      case 'script-task':
        return <ScriptTaskCard
          key={node.key}
          task={node.task}
          parts={node.parts}
          refsByCall={node.refsByCall}
          messageId={message.id}
          onResourceNavigate={onResourceNavigate}
          streaming={streaming}
          interruption={taskInterruption}
        />
      case 'write-tool':
        return <ResourceChangeCard key={node.key} part={node.part} />
      case 'unknown-tool':
        return <ToolCard key={node.key} part={node.part as ToolPart} />
      case 'resource-refs':
        return (
          <DramaResourceTagGroup
            key={node.key}
            messageId={message.id}
            parts={node.parts}
            onNavigate={onResourceNavigate}
          />
        )
      case 'other':
        {
          const budget = parseAgentBudgetPart(node.part)
          if (budget) {
            return (
              <BudgetLimitCard
                key={node.key}
                budget={budget}
                canContinue={budgetContinuationAvailable}
                {...(onContinueBudget ? { onContinue: onContinueBudget } : {})}
              />
            )
          }
        }
        return null
    }
  })
})

type UserInlineNode = { key: string; text?: string; element?: ReactNode }

function UserInlineContent({ nodes, textLength }: { nodes: UserInlineNode[]; textLength: number }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const foldable = textLength > FOLD_TEXT_THRESHOLD
  const references = nodes.filter((node) => node.element !== undefined)
  const texts = nodes.filter((node) => node.text !== undefined)
  return (
    <>
      <div className={cn('break-words', foldable && !expanded && 'line-clamp-5')}>
        {references.map((node) => <Fragment key={node.key}>{node.element}</Fragment>)}
        {references.length > 0 && texts.length > 0 && <span aria-hidden="true" className="inline-block w-1" />}
        {texts.map((node) => node.text !== undefined
          ? <span key={node.key} className="whitespace-pre-wrap">{foldable && !expanded ? previewText(node.text) : node.text}</span>
          : null)}
      </div>
      {foldable && (
        <button
          type="button"
          aria-label={expanded ? t('agent.message.collapse') : t('agent.message.expand')}
          aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation()
            setExpanded((value) => !value)
          }}
          className="mt-0.5 flex h-5 w-5 items-center justify-center opacity-70 hover:opacity-100"
        >
          <IconSwap state={expanded ? 'a' : 'b'} iconA={<ChevronUp size={14} />} iconB={<ChevronDown size={14} />} />
        </button>
      )}
    </>
  )
}

function UserMessageBody({
  message,
  fileCard,
  onResourceNavigate,
}: {
  message: UIMessage
  fileCard: RenderFileCard
  onResourceNavigate: (target: DramaResourceTarget) => void
}) {
  const chips: ReactNode[] = []
  const textBubbles: ReactNode[] = []
  let inline: UserInlineNode[] = []
  let inlineTextLength = 0
  const flushTexts = (partIndex: number) => {
    if (inline.length === 0) return
    textBubbles.push(
      <div
        key={`text:${partIndex}`}
        data-testid="dl-user-text"
        className={cn('max-w-[85%] rounded-xl bg-accent-tint px-3 py-2 text-sm text-foreground', textBubbles.length > 0 && 'mt-2')}
      >
        <UserInlineContent nodes={inline} textLength={inlineTextLength} />
      </div>,
    )
    inline = []
    inlineTextLength = 0
  }
  const resourceGroups = groupDramaResourceRefParts(message.parts)
  let groupIndex = 0
  for (let index = 0; index < message.parts.length;) {
    const part = message.parts[index]!
    const resourceGroup = parseDramaResourceRefPart(part) ? resourceGroups[groupIndex++] : undefined
    if (resourceGroup) {
      inline.push(
        {
          key: `resource:${message.id}:${resourceGroup.groupId}:${resourceGroup.role}:${index}`,
          element: (
            <DramaResourceTagGroup
              messageId={message.id}
              parts={resourceGroup.parts}
              onNavigate={onResourceNavigate}
            />
          ),
        },
      )
      index += resourceGroup.parts.length
      continue
    }
    if (part.type === 'text') {
      inline.push({ key: `text:${index}`, text: part.text })
      inlineTextLength += part.text.length
    } else if (part.type === 'file') {
      flushTexts(index)
      chips.push(fileCard(part, String(index), 'bg-muted/55 p-2 hover:bg-muted'))
    } else {
      const pastedText = pastedTextOfPart(part)
      const selection = selectionOfPart(part)
      if (pastedText || selection) {
        flushTexts(index)
      }
      if (pastedText) {
        chips.push(<PastedTextCard key={index} data={pastedText} />)
      }
      if (selection) {
        chips.push(
          <SelectionCard key={index} selection={selection} variant="sent" onSelect={requestSelectionRange} />,
        )
      }
    }
    index += 1
  }
  flushTexts(message.parts.length)
  return (
    <>
      {chips.length > 0 && (
        <div
          data-testid="dl-message-chips"
          className={cn('flex max-w-[85%] flex-wrap items-start justify-end gap-2', textBubbles.length > 0 && 'mb-2')}
        >
          {chips}
        </div>
      )}
      {textBubbles}
    </>
  )
}

/**
 * The selection a user message carries as a `data-selection` part. The payload
 * is untyped on the wire (it is `data-<key>` from `buildSelectionPrompt`), so
 * read it defensively: a malformed part renders nothing rather than throwing
 * inside the transcript.
 */
function selectionOfPart(part: UIMessage['parts'][number]): SelectionContext | null {
  if (part.type !== 'data-selection') return null
  const data = part.data as Partial<SelectionContext> | null | undefined
  if (
    !data ||
    typeof data.episodeId !== 'string' ||
    typeof data.preview !== 'string' ||
    !Array.isArray(data.anchors)
  ) {
    return null
  }
  return {
    episodeId: data.episodeId,
    ...(typeof data.blockType === 'string' ? { blockType: data.blockType } : {}),
    preview: data.preview,
    anchors: data.anchors,
  }
}

function pastedTextOfPart(part: UIMessage['parts'][number]): PastedTextData | null {
  if (part.type !== 'data-pasted-text') return null
  const data = part.data as Partial<PastedTextData> | null | undefined
  return typeof data?.name === 'string' && typeof data.text === 'string'
    ? { name: data.name, text: data.text }
    : null
}

/** 提取用户消息的全部文本(编辑器的初始内容)。 */
function userTextOf(message: UIMessage): string {
  return message.parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
}

/**
 * assistant 正文。上游(实测 DeepSeek flash)可能在半秒内把整段正文推完,
 * 直接渲染就是「一下子打印出来」;这里对已到达的文本做显示节奏控制,
 * 数据不延迟,流结束后立即补齐(详见 smoothed-text.ts)。
 */
function AssistantText({
  text,
  streaming,
  onContentChange,
}: {
  text: string
  streaming: boolean
  onContentChange: () => void
}) {
  const shown = useSmoothedText(text, streaming)
  // smoothed text 的补字不会改变 messages;在绘制前同步贴底,消除等待
  // ResizeObserver 异步回调期间短暂露出的尾部。是否跟随仍由父层意图决定。
  useLayoutEffect(() => {
    onContentChange()
  }, [shown, onContentChange])
  return (
    <div className={cn('text-sm', markdownClass)}>
      <MarkdownBlock text={shown} />
    </div>
  )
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
  const { t } = useTranslation()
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
        aria-label={t('agent.message.editContent')}
        className="block w-full resize-none bg-transparent text-sm leading-6 outline-none"
      />
      <div className="mt-2 flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="button" size="sm" variant="accent" disabled={!text.trim() && !allowEmpty} onClick={submit}>
          {t('agent.chat.send')}
        </Button>
      </div>
    </div>
  )
}

/** The scrollable transcript: user right / DreamHorse left, tool calls inline. */
export function MessageList({
  messages,
  attachments,
  status,
  errorMessage,
  taskInterruptions,
  onContinueTurn,
  onEditMessage,
  renderAfterMessage,
  afterMessages,
  onResourceNavigate,
  onContinueBudget,
}: {
  messages: UIMessage[]
  /** Uploaded metadata keyed by content URL, used to show each file's real size. */
  attachments?: readonly AgentAttachmentDto[] | undefined
  status: ChatStatus
  errorMessage?: string | undefined
  taskInterruptions?: ReadonlyMap<string, ScriptTaskInterruption>
  onContinueTurn?: () => void
  /** 用户消息再编辑重发:截断该消息之后的内容,以新文本重跑。 */
  onEditMessage?: (messageId: string, text: string) => void
  /** Extra transcript activity anchored to a specific message. */
  renderAfterMessage?: (message: UIMessage, index: number) => ReactNode
  /** Activity that belongs to the transcript, rendered after its messages. */
  afterMessages?: ReactNode
  /** Navigates a rendered resource tag to its host view. */
  onResourceNavigate?: (target: DramaResourceTarget) => void
  /** Resumes the last assistant turn after its task step budget was exhausted. */
  onContinueBudget?: () => void
}) {
  const { t } = useTranslation()
  const busy = status === 'submitted' || status === 'streaming'
  const [editingId, setEditingId] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  // 跟随意向是**状态**,不是每帧重算的位置判断:
  //   stickRef true  —— 内容长高就贴底;
  //   stickRef false —— 用户向上翻了,输出继续长大也不动视口。
  // 解锁只由「用户意图向上」触发(滚轮 / 触摸下移 / 拖动滚动条离开底部),
  // 恢复只由「用户自己回到距底 BOTTOM_EPS 内」或「发出新消息」触发。
  // 不能用「缓冲区 + 位置」判断:流式时每帧都把 scrollTop 写回底部,离底距离
  // 恒为 0,用户刚滚出的那点位移会被下一个 token 抹平,表现就是滚动被抢走。
  const stickRef = useRef(true)
  const [detached, setDetached] = useState(false)
  const lastUserMessageIdRef = useRef<string | null>(latestUserMessageId(messages))
  const lastScrollTopRef = useRef(0)
  const touchYRef = useRef<number | null>(null)

  const setStick = useCallback((next: boolean) => {
    if (stickRef.current === next) return
    stickRef.current = next
    setDetached(!next)
  }, [])

  /** 浏览器在分数 CSS 视口(如 60vh)下把最大 scrollTop 钳到带 0.5px
      的位置,而 clientHeight 是整数。判断贴底必须使用同一个坐标系,否则
      第二轮开始时的暂时离底会被误判成用户上翻,关闭整轮跟随。 */
  const distanceFromBottom = (el: HTMLDivElement) =>
    Math.max(0, el.scrollHeight - el.getBoundingClientRect().height - el.scrollTop)

  const pin = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    lastScrollTopRef.current = el.scrollTop
  }, [])

  const pinFrameRef = useRef<number | null>(null)
  const pinIfStuck = useCallback(() => {
    if (!stickRef.current || pinFrameRef.current !== null) return
    pinFrameRef.current = requestAnimationFrame(() => {
      pinFrameRef.current = null
      if (stickRef.current) pin()
    })
  }, [pin])

  useEffect(() => () => {
    if (pinFrameRef.current !== null) cancelAnimationFrame(pinFrameRef.current)
  }, [])

  useLayoutEffect(() => {
    const lastUserId = latestUserMessageId(messages)
    const sentByUser = lastUserId !== null && lastUserId !== lastUserMessageIdRef.current
    lastUserMessageIdRef.current = lastUserId
    if (sentByUser) {
      // 自己发消息:无条件回到最新,并重新贴底。只认最新 user id,而不是
      // 「数组最后一条是 user」:useChat 可能把 user 消息和 assistant 占位
      // 放在同一批 React 更新里,此时最后一条已经是 assistant。
      setStick(true)
      pin()
    } else if (stickRef.current) {
      pin()
    }
  }, [messages, pin, setStick])

  // 图片 / 视频 / 工具卡这类不经过 messages 的长高:内容变了补一次贴底。
  // 离底时什么都不做 —— 追加在视口下方本来就不会移动阅读位置。
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const content = contentRef.current
    if (!content) return
    const observer = new ResizeObserver(() => {
      pinIfStuck()
    })
    observer.observe(content)
    return () => observer.disconnect()
  }, [pinIfStuck])

  // 向上滚的意图是同步感知的,比任何位置判断都早一帧 —— 这是「不被抢」的关键。
  // 全部 passive:只观察,不接管原生滚动。
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) setStick(false)
    }
    const onTouchStart = (event: TouchEvent) => {
      touchYRef.current = event.touches[0]?.clientY ?? null
    }
    const onTouchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY
      if (y === undefined) return
      const previous = touchYRef.current
      // 手指下移 = 内容上翻。
      if (previous !== null && y > previous + 2) setStick(false)
      touchYRef.current = y
    }
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: true })
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
    }
  }, [setStick])

  // 兜底:拖动滚动条、点击内部锚点、⌘F 高亮都没有 wheel 事件。
  // 不能只看「当前是否离底」:内容长高时布局/贴底会产生延迟 scroll 事件,
  // 此时 scrollTop 尚未跟上新的 scrollHeight,用户其实没有上翻。只有
  // scrollTop 真正往回走,才说明用户主动离开了底部;否则一次长高就会
  // 永久关掉本轮跟随。
  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    if (distanceFromBottom(el) <= BOTTOM_EPS) {
      setStick(true)
    } else if (el.scrollTop < lastScrollTopRef.current - 1) {
      setStick(false)
    }
    lastScrollTopRef.current = el.scrollTop
  }

  const jumpToBottom = () => {
    setStick(true)
    pin()
  }

  // 只有「当前正在流式输出的最后一条消息」需要显示节奏控制;历史消息
  // (含刚结束、仍在补字的那条)由 hook 自己按结束态快速补齐。
  const streamingTailId = status === 'streaming' ? messages[messages.length - 1]?.id : undefined

  // The waiting dots fill the gap before the first visible activity of this
  // turn; once text/reasoning/tools exist they would be a duplicate spinner.
  const lastMessage = messages[messages.length - 1]
  const hasVisibleActivity =
    lastMessage?.role === 'assistant' &&
    lastMessage.parts.some(
      (part) =>
        part.type === 'text' ||
        part.type === 'reasoning' ||
        part.type === 'data-script-task' ||
        part.type.startsWith('tool-') ||
        part.type === 'dynamic-tool',
    )
  const showThinkingDots = status === 'submitted' || (status === 'streaming' && !hasVisibleActivity)
  const attachmentByPath = useMemo(() => {
    const byPath = new Map<string, AgentAttachmentDto>()
    for (const attachment of attachments ?? []) {
      try {
        byPath.set(new URL(attachment.downloadUrl, 'http://attachment.invalid').pathname, attachment)
      } catch {
        // A malformed download URL simply has no metadata entry.
      }
    }
    return byPath
  }, [attachments])
  const attachmentMetadata = useCallback((url: string) => {
    try {
      return attachmentByPath.get(new URL(url, 'http://attachment.invalid').pathname)
    } catch {
      return undefined
    }
  }, [attachmentByPath])
  const fileCard = useCallback<RenderFileCard>((part, key, className) => {
    const known = attachmentMetadata(part.url)
    const name = part.filename ?? known?.originalName ?? t('agent.chat.attachmentFallback')
    const mediaType = known?.mimeType ?? part.mediaType
    const url = known?.downloadUrl ?? part.url
    const card = (
      <FileAttachmentCard
        key={key}
        href={url}
        name={name}
        mediaType={mediaType}
        sizeBytes={known?.sizeBytes}
        className={className}
      />
    )
    return isImageAttachment(mediaType)
      ? <ImageAttachment key={key} name={name} url={url} fallback={card} />
      : card
  }, [attachmentMetadata, t])
  const handleResourceNavigate = useCallback(
    (target: DramaResourceTarget) => onResourceNavigate?.(target),
    [onResourceNavigate],
  )

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-testid="dl-message-scroll"
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div ref={contentRef} className="space-y-3">
          {messages.length === 0 && (
            <p className="pt-8 text-center text-sm text-muted-foreground">{t('agent.chat.greeting')}</p>
          )}
          {messages.map((m, index) => {
            const isUser = m.role === 'user'
            const userTextParts = m.parts.filter((part) => part.type === 'text')
            const body = isUser ? (
              <UserMessageBody message={m} fileCard={fileCard} onResourceNavigate={handleResourceNavigate} />
            ) : (
              <AssistantActivity
                message={m}
                streaming={m.id === streamingTailId}
                taskInterruption={taskInterruptions?.get(m.id)}
                fileCard={fileCard}
                onContentChange={pinIfStuck}
                onResourceNavigate={handleResourceNavigate}
                budgetContinuationAvailable={index === messages.length - 1 && !busy}
                onContinueBudget={onContinueBudget}
              />
            )
            // assistant 回复全宽、无气泡;user 保持右侧气泡。
            return (
              <Fragment key={m.id}>
                {isUser ? (
                  <div data-role={m.role} className="group flex flex-col items-end">
                    {editingId === m.id ? (
                      <UserMessageEditor
                        initialText={userTextOf(m)}
                        allowEmpty={m.parts.some((p) => p.type === 'file' || pastedTextOfPart(p) !== null)}
                        onSubmit={(text) => {
                          setEditingId(null)
                          onEditMessage?.(m.id, text)
                        }}
                        onCancel={() => setEditingId(null)}
                      />
                    ) : (
                      <>
                        {body}
                        {/* ChatGPT 式 hover 操作行:铅笔进编辑;150ms 淡入(motion-token)。 */}
                        {onEditMessage !== undefined && !busy && (
                          <button
                            type="button"
                            aria-label={t('agent.message.edit')}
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
                  <div data-role={m.role}>{body}</div>
                )}
                {renderAfterMessage?.(m, index)}
              </Fragment>
            )
          })}
          {afterMessages}
          {showThinkingDots && <ThinkingDots />}
          {(status === 'error' || status === 'stopped') && (
            <div className={cn('flex items-center gap-2 rounded-lg border px-3 py-2',
              status === 'error' ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'bg-muted/30 text-muted-foreground')}>
              {status === 'error' && <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />}
              <p role={status === 'error' ? 'alert' : 'status'} className="min-w-0 flex-1 text-xs">
                {status === 'stopped' ? t('agent.chat.turnStopped') : errorMessage ?? t('agent.chat.turnInterrupted')}
              </p>
              {onContinueTurn && (
                <Button type="button" variant="outline" size="sm" onClick={onContinueTurn}>
                  <Play aria-hidden="true" className="size-3.5" />
                  {t('agent.chat.continueTurn')}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      {/* 离底提示:输出不会自己回来,得让用户看见「为什么不动了」并能一键回来。 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
        <button
          type="button"
          aria-label={t('agent.message.backToBottom')}
          aria-hidden={!detached}
          tabIndex={detached ? 0 : -1}
          onClick={jumpToBottom}
          className={cn(
            'flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs shadow-sm transition-all duration-150',
            detached
              ? 'pointer-events-auto translate-y-0 opacity-100'
              : 'pointer-events-none translate-y-1 opacity-0',
          )}
        >
          <ArrowDown className="size-3.5" />
          {t('agent.message.backToBottom')}
        </button>
      </div>
    </div>
  )
}
