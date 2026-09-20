import { useCallback, useEffect, useRef, useState } from 'react'
import { useChat } from '@ai-sdk/react'
import { DefaultChatTransport } from 'ai'
import type { UIMessage } from 'ai'
import { ArrowUp, Paperclip, Square } from 'lucide-react'
import { toast } from 'sonner'
import { useAppRuntime } from '../runtime.js'
import { getAgentMessages, putAgentMessages } from './api.js'
import type { AgentClientConfig } from './api.js'
import { CLIENT_TOOL_NAMES, dispatchClientToolCall } from './client-tools.js'
import { MessageList } from './MessageList.js'

/**
 * The live chat surface: useChat against the agent SSE endpoint, client-side
 * script tools via onToolCall, overwrite write-back on every finished turn.
 */
export function ChatPanel({
  agent,
  sessionId,
  ensureSession,
  activateSession,
  contextText,
}: {
  agent: AgentClientConfig
  sessionId: string | null
  ensureSession: () => Promise<{ id: string }>
  /** Activate a session materialized by ensureSession (switches the panel key in PiChat). */
  activateSession: (sessionId: string) => void
  /** 用户当前操作状态(背景提示),随每次请求提交给服务端拼入 system prompt。 */
  contextText?: string
}) {
  const runtime = useAppRuntime()
  const [initialMessages, setInitialMessages] = useState<UIMessage[] | null>(null)
  const sessionIdRef = useRef<string | null>(sessionId)

  useEffect(() => {
    sessionIdRef.current = sessionId
    if (!sessionId) {
      setInitialMessages([])
      return
    }
    let cancelled = false
    getAgentMessages(agent, sessionId)
      .then(({ messages }) => {
        if (!cancelled) setInitialMessages(messages)
      })
      .catch(() => {
        if (!cancelled) setInitialMessages([])
      })
    return () => {
      cancelled = true
    }
  }, [agent, sessionId])

  if (initialMessages === null) {
    return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">加载会话…</div>
  }
  return (
    <ChatSurface
      agent={agent}
      initialMessages={initialMessages}
      runtime={runtime}
      activateSession={activateSession}
      contextText={contextText}
      getSessionId={async () => {
        if (sessionIdRef.current) return sessionIdRef.current
        const session = await ensureSession()
        sessionIdRef.current = session.id
        return session.id
      }}
    />
  )
}

function ChatSurface({
  agent,
  initialMessages,
  runtime,
  getSessionId,
  activateSession,
  contextText,
}: {
  agent: AgentClientConfig
  initialMessages: UIMessage[]
  runtime: ReturnType<typeof useAppRuntime>
  getSessionId: () => Promise<string>
  activateSession: (sessionId: string) => void
  contextText?: string | undefined
}) {
  const [input, setInput] = useState('')
  // Tool calls we dispatched locally during this chat's lifetime. ai v7's
  // onToolCall fires for server-executed tools too, so membership in this set
  // (not the tool part's state alone) is what marks a tool call as ours.
  const dispatchedClientToolCallIds = useRef<Set<string>>(new Set())
  const chat = useChat({
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: `${agent.baseUrl}/workspaces/${encodeURIComponent(agent.workspaceId)}/agent/chat`,
      fetch: agent.fetchFn as typeof globalThis.fetch,
      // ai v7: the return type is `{ body, headers?, credentials?, api? }` and
      // this repo enables exactOptionalPropertyTypes, so spreading the input
      // `...rest` (headers: HeadersInit | undefined) fails tsc — body alone suffices.
      prepareSendMessagesRequest: async ({ body, messages }) => ({
        body: {
          ...body,
          sessionId: await getSessionId(),
          messages,
          // 用户当前操作状态(编辑哪个剧本/场景/视图),服务端拼入 system prompt。
          ...(contextText ? { context: contextText } : {}),
        },
      }),
    }),
    onToolCall: async ({ toolCall }) => {
      // ai v7 invokes onToolCall for server-executed tools as well (there is
      // no dynamic-only filter): only client script tools may be dispatched
      // here — anything else is left alone so its part stays untouched.
      if (toolCall.dynamic || !CLIENT_TOOL_NAMES.has(toolCall.toolName)) return
      dispatchedClientToolCallIds.current.add(toolCall.toolCallId)
      try {
        const output = await dispatchClientToolCall(runtime, toolCall.toolName, toolCall.input)
        chat.addToolOutput({ tool: toolCall.toolName, toolCallId: toolCall.toolCallId, output })
      } catch (err) {
        chat.addToolOutput({
          tool: toolCall.toolName,
          toolCallId: toolCall.toolCallId,
          state: 'output-error',
          errorText: err instanceof Error ? err.message : String(err),
        })
      }
    },
    onFinish: async ({ messages }) => {
      const sid = await getSessionId().catch(() => null)
      // spec §7: 回写失败要可见——静默丢失会让用户以为已保存,下次成功回写覆盖。
      if (sid) {
        const saved = await putAgentMessages(agent, sid, messages).then(
          () => true,
          () => {
            toast.error('会话保存失败,下次成功回写将覆盖')
            return false
          },
        )
        // 首回合物化的会话在保存成功后才激活:激活会切换 PiChat 的面板 key
        // 触发 remount,保存失败时 remount 会丢掉尚未落库的消息。
        if (saved) activateSession(sid)
      }
    },
    // ai v7 (unlike the v5-era brief) does NOT auto-resubmit after
    // addToolOutput: without this, the model never sees client-tool outputs
    // and the turn ends at the tool call. The only resend point is after the
    // stream finishes, so the predicate must match parts already in a
    // terminal state. Scoping it to tool calls WE dispatched (instead of the
    // SDK's lastAssistantMessageIsCompleteWithToolCalls) avoids a redundant
    // resubmit for server-executed tools, whose outputs the server-side
    // streamText loop already handled within one response.
    sendAutomaticallyWhen: ({ messages }) => {
      const last = messages[messages.length - 1]
      if (!last || last.role !== 'assistant') return false
      return last.parts.some(
        (p) =>
          p.type.startsWith('tool-') &&
          'state' in p &&
          (p.state === 'output-available' || p.state === 'output-error') &&
          dispatchedClientToolCallIds.current.has(p.toolCallId),
      )
    },
  })

  const busy = chat.status === 'submitted' || chat.status === 'streaming'
  const send = useCallback(() => {
    const text = input.trim()
    if (!text || busy) return
    setInput('')
    void chat.sendMessage({ text })
  }, [input, busy, chat])

  // ChatGPT 式再编辑重发:截断该消息之后的全部分支,替换文本后重跑;
  // onFinish 的回写会把新分支落库(旧分支自然被覆盖)。
  const editMessage = useCallback(
    (messageId: string, text: string) => {
      const index = chat.messages.findIndex((m) => m.id === messageId)
      const target = index >= 0 ? chat.messages[index] : undefined
      if (!target || target.role !== 'user') return
      chat.setMessages([...chat.messages.slice(0, index), { ...target, parts: [{ type: 'text', text }] }])
      void chat.regenerate()
    },
    [chat],
  )

  // 输入条随内容自动长高,封顶 6 行(与 Metal Prompt Bar 的 maxRows 一致)。
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = '0px'
    const line = parseFloat(getComputedStyle(el).lineHeight) || 24
    el.style.height = `${Math.min(el.scrollHeight, line * 6)}px`
  }, [input])

  return (
    <>
      <MessageList
        messages={chat.messages}
        status={chat.status}
        onRetry={() => void chat.regenerate()}
        onEditMessage={editMessage}
      />
      {/* 输入区:spectrum Metal Prompt Bar 样式——圆角卡片容器,内部自动长高
          的 textarea + 底行(左侧附件,右侧金属环发送按钮)。金属环为纯 CSS
          近似(见 app.css .dl-metal-send),不引入 WebGL 依赖。 */}
      <div className="border-t border-border p-2">
        <div
          data-testid="pi-composer"
          className="rounded-[22px] border border-border bg-card p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_32px_-12px_rgba(0,0,0,0.12)]"
        >
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
            rows={1}
            placeholder="让 PI 帮你读剧本、改文档、自动分镜…"
            className="block w-full resize-none bg-transparent px-1 pt-1 text-[15px] leading-6 outline-none placeholder:text-muted-foreground"
          />
          <div className="mt-1 flex items-center justify-between">
            <button
              type="button"
              aria-label="附件"
              onClick={() => toast.info('附件功能即将上线')}
              className="flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Paperclip className="size-4" />
            </button>
            {/* 提交前后共用金属环样式,仅中间图标 ArrowUp ↔ Square 互换
                (250ms ease-in-out 对称交叉淡入,对齐 motion-token icon swap)。 */}
            <button
              type="button"
              aria-label={busy ? '停止' : '发送'}
              disabled={!busy && !input.trim()}
              onClick={busy ? () => void chat.stop() : send}
              className="dl-metal-send"
            >
              <span className="dl-metal-send-disc">
                <span className="grid size-4 place-items-center">
                  <ArrowUp
                    className={`col-start-1 row-start-1 size-4 transition-[opacity,scale] duration-250 ease-in-out ${
                      busy ? 'scale-50 opacity-0' : 'scale-100 opacity-100'
                    }`}
                  />
                  <Square
                    className={`col-start-1 row-start-1 size-4 transition-[opacity,scale] duration-250 ease-in-out ${
                      busy ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
                    }`}
                  />
                </span>
              </span>
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
