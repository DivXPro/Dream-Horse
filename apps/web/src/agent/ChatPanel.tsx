import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useChat } from '@ai-sdk/react'
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls } from 'ai'
import type { UIMessage } from 'ai'
import { ArrowUp, Paperclip, Square } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n/index.js'
import type { EpisodeId } from '@dreamloom/script-core'
import { useHashRoute } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { getAgentMessages, putAgentMessages } from './api.js'
import type { AgentClientConfig } from './api.js'
import { deleteAgentAttachment, listAgentAttachments, uploadAgentAttachment } from './attachment-api.js'
import type { AgentAttachmentDto, DraftAttachment } from './attachment-api.js'
import { AttachmentChips } from './AttachmentChips.js'
import { ChangeCard } from './activity/ChangeCard.js'
import { CLIENT_TOOL_NAMES, dispatchClientToolCall, toolErrorText } from './client-tools.js'
import { requestDiff } from './history/diff-request.js'
import type { HistoryBatchSummary } from './history/api.js'
import { revertBatch } from './history/revert.js'
import { MessageList } from './MessageList.js'
import type { AgentPromptRequest } from './prompt-request.js'
import { SelectionCard } from './SelectionCard.js'
import { clearSelectionContext, useSelectionContext } from './selection-context.js'
import { requestSelectionRange } from '../views/selection-request.js'
import { agentTurnContext } from './turn-context.js'

/** Stable empty snapshot: the strip renders nothing while no batch exists. */
const NO_RECENT_BATCHES: readonly HistoryBatchSummary[] = []
/**
 * Amendment 1 enumerates which batches get a card. Raw typing is recorded too
 * (one batch per typing pause), but those changes belong to the user's own
 * hands and have neither an instruction nor a revert worth offering.
 */
const CHANGE_CARD_SOURCES: ReadonlySet<HistoryBatchSummary['source']> = new Set([
  'agent',
  'quick-action',
  'revert',
])
function noopSubscribe(): () => void {
  return () => {}
}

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
  pendingPrompt,
  onPendingPromptSent,
}: {
  agent: AgentClientConfig
  sessionId: string | null
  ensureSession: () => Promise<{ id: string }>
  /** Activate a session materialized by ensureSession (switches the panel key in PiChat). */
  activateSession: (sessionId: string) => void
  /** 用户当前操作状态(背景提示),随每次请求提交给服务端拼入 system prompt。 */
  contextText?: string
  pendingPrompt?: AgentPromptRequest | string | undefined
  onPendingPromptSent?: (() => void) | undefined
}) {
  const { t } = useTranslation()
  const runtime = useAppRuntime()
  const [initialData, setInitialData] = useState<{
    messages: UIMessage[]
    attachments: AgentAttachmentDto[]
  } | null>(null)
  const sessionIdRef = useRef<string | null>(sessionId)

  useEffect(() => {
    sessionIdRef.current = sessionId
    if (!sessionId) {
      setInitialData({ messages: [], attachments: [] })
      return
    }
    let cancelled = false
    // 初次加载并行拉取消息与附件列表:消息里的 file part 引用(按 URL pathname)
    // 用来区分「已发送附件」和「未发送草稿」,后者恢复进发送区。
    Promise.all([
      getAgentMessages(agent, sessionId).then(
        ({ messages }) => messages,
        () => [] as UIMessage[],
      ),
      listAgentAttachments(agent, sessionId).then(
        ({ attachments }) => attachments,
        () => [] as AgentAttachmentDto[],
      ),
    ]).then(([messages, attachments]) => {
      if (!cancelled) setInitialData({ messages, attachments })
    })
    return () => {
      cancelled = true
    }
  }, [agent, sessionId])

  if (initialData === null) {
    return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t('agent.chat.loadSession')}</div>
  }
  return (
    <ChatSurface
      agent={agent}
      initialMessages={initialData.messages}
      initialAttachments={initialData.attachments}
      runtime={runtime}
      activateSession={activateSession}
      contextText={contextText}
      pendingPrompt={pendingPrompt}
      onPendingPromptSent={onPendingPromptSent}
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
  initialAttachments,
  runtime,
  getSessionId,
  activateSession,
  contextText,
  pendingPrompt,
  onPendingPromptSent,
}: {
  agent: AgentClientConfig
  initialMessages: UIMessage[]
  initialAttachments: AgentAttachmentDto[]
  runtime: ReturnType<typeof useAppRuntime>
  getSessionId: () => Promise<string>
  activateSession: (sessionId: string) => void
  contextText?: string | undefined
  pendingPrompt: AgentPromptRequest | string | undefined
  onPendingPromptSent: (() => void) | undefined
}) {
  const { t } = useTranslation()
  // 编辑器里选中的剧本片段:由 ScriptView 发布,在发出去之前悬在输入区上方。
  const selectionContext = useSelectionContext()
  // 「在剧本中查看」跳转到变更所属剧集:聊天面板悬浮在所有视图之上,当前路由
  // 可能停在分镜、人物甚至另一个剧集。
  const { navigate } = useHashRoute()
  const [input, setInput] = useState('')
  // 发送区草稿(uploading/ready/error)。初始态 = 附件列表里未被任何消息 file
  // part 引用的上传(按 URL pathname 比较,不依赖 origin):只恢复「还没发出去」的。
  const [drafts, setDrafts] = useState<DraftAttachment[]>(() => {
    const referenced = new Set(
      initialMessages.flatMap((m) =>
        m.parts.flatMap((p) => (p.type === 'file' && p.url ? [new URL(p.url, 'http://x').pathname] : [])),
      ),
    )
    return initialAttachments
      .filter((a) => !referenced.has(new URL(a.downloadUrl, 'http://x').pathname))
      .map((a) => ({ key: a.id, attachment: a, status: 'ready' as const }))
  })
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Tool calls we dispatched locally during this chat's lifetime. ai v7's
  // onToolCall fires for server-executed tools too, so membership in this set
  // (not the tool part's state alone) is what marks a tool call as ours.
  const dispatchedClientToolCallIds = useRef<Set<string>>(new Set())
  // onToolCall 只拿到 toolCall,却要把调用标回本轮消息;useChat 的 messages
  // 是渲染快照,而 onToolCall 在同一 stream step 内就触发,所以由每次渲染
  // 把这个快照存进 ref(与 useChat 内部 latestRef 的写法一致)。
  const messagesRef = useRef<UIMessage[]>(initialMessages)
  const chat = useChat({
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: `${agent.baseUrl}/dramas/${encodeURIComponent(agent.dramaId)}/agent/chat`,
      fetch: agent.fetchFn as typeof globalThis.fetch,
      // ai v7: the return type is `{ body, headers?, credentials?, api? }` and
      // this repo enables exactOptionalPropertyTypes, so spreading the input
      // `...rest` (headers: HeadersInit | undefined) fails tsc — body alone suffices.
      prepareSendMessagesRequest: async ({ body, messages }) => ({
        body: {
          ...body,
          sessionId: await getSessionId(),
          messages,
          // 用户当前操作状态(编辑哪个剧目/场景/视图),服务端拼入 system prompt。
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
        const output = await dispatchClientToolCall(
          runtime,
          toolCall.toolName,
          toolCall.input,
          agentTurnContext(messagesRef.current),
        )
        chat.addToolOutput({ tool: toolCall.toolName, toolCallId: toolCall.toolCallId, output })
      } catch (err) {
        // UiError 经 toolErrorText 解析为当前 UI 语言的转录文案(数组 param
        // 按 locale 连接符显式 join);内部工具错误(英文 code)原样透传。
        chat.addToolOutput({
          tool: toolCall.toolName,
          toolCallId: toolCall.toolCallId,
          state: 'output-error',
          errorText: toolErrorText(err, t),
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
            toast.error(t('agent.chat.saveFailed'))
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
    // and the turn ends at the tool call. The SDK helper limits resubmission
    // to a latest step that still ends in tool calls, so completed client
    // tools from earlier steps cannot trigger duplicate requests after text.
    // The ID set excludes server-executed tools handled by streamText.
    sendAutomaticallyWhen: ({ messages }) => {
      if (!lastAssistantMessageIsCompleteWithToolCalls({ messages })) return false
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
  messagesRef.current = chat.messages

  // ---- 剧本变更卡 ----
  // 变更批次不随消息落库(消息流里没有对应 part),所以卡片直接读 recorder 的
  // 实时列表:谁刚写完,谁就出现在输入区上方。
  const history = runtime.history ?? null
  const subscribeBatches = useCallback(
    (listener: () => void) => (history ? history.subscribe(listener) : noopSubscribe()),
    [history],
  )
  const recentBatches = useSyncExternalStore(
    subscribeBatches,
    () => history?.getRecentBatches() ?? NO_RECENT_BATCHES,
  )
  const changeBatches = useMemo(
    () => recentBatches.filter((batch) => CHANGE_CARD_SOURCES.has(batch.source)),
    [recentBatches],
  )
  // Set 而非单值:同时回退两张卡时,后一张不能把前一张的「回退中…」抹掉。
  const [revertingBatchIds, setRevertingBatchIds] = useState<Set<string>>(new Set())
  const showInScript = useCallback(
    (batch: HistoryBatchSummary) => {
      // 「在剧本中查看」要落到这一集的活编辑器上:先切路由(从分镜/其他视图回来也一样),
      // 再投递 diff 请求,由 ScriptView 拉取该批事件并进入 diff 模式。
      // dramaId 显式给:悬浮面板也可能开在非剧目路由上,不能靠当前路由推断。
      navigate({
        name: 'script',
        dramaId: runtime.dramaId,
        episodeId: batch.episodeId as EpisodeId,
      })
      requestDiff(batch.id)
    },
    [navigate, runtime.dramaId],
  )
  const revert = useCallback(
    async (batch: HistoryBatchSummary): Promise<boolean> => {
      setRevertingBatchIds((ids) => new Set(ids).add(batch.id))
      try {
        const { skipped } = await revertBatch({
          agent,
          dramaId: runtime.dramaId,
          session: runtime.session,
          history,
          batchId: batch.id,
          dictionary: runtime.entityStore,
        })
        // 被跳过的块都是「此后被手动改过」的部分:必须说出来,不能静默丢弃。
        if (skipped.length > 0) toast.info(t('agent.change.skipped', { count: skipped.length }))
        return true
      } catch {
        // 写失败要说清是「回退失败」:卡片据此保持可点,文档其实没动。
        toast.error(t('agent.change.revertFailed'))
        return false
      } finally {
        setRevertingBatchIds((ids) => {
          const next = new Set(ids)
          next.delete(batch.id)
          return next
        })
      }
    },
    [agent, history, runtime, t],
  )
  const sentPendingPrompt = useRef<AgentPromptRequest | string | null>(null)
  useEffect(() => {
    if (!pendingPrompt) {
      sentPendingPrompt.current = null
      return
    }
    if (busy || sentPendingPrompt.current === pendingPrompt) return
    sentPendingPrompt.current = pendingPrompt
    const request = typeof pendingPrompt === 'string' ? { text: pendingPrompt } : pendingPrompt
    // 隐性结构化上下文(如选区引用)按 `data-<key>` part 随消息发出:转录里不渲染
    // (MessageList 只画 text/file),但会进请求体与落库的会话记录。
    const dataParts: UIMessage['parts'] = Object.entries(request.data ?? {}).map(([name, value]) => ({
      type: `data-${name}` as `data-${string}`,
      data: value,
    }))
    void chat.sendMessage({
      parts: [{ type: 'text', text: request.text }, ...dataParts],
      ...(request.references?.length ? { metadata: { references: request.references } } : {}),
    })
    // 选区已经作为 message part 发出,待发卡片到此为止。
    clearSelectionContext()
    onPendingPromptSent?.()
  }, [busy, chat, pendingPrompt, onPendingPromptSent])

  // 上传单个草稿:成功后替换为 ready DTO;失败保留 File 与 error 供重试复用。
  const postDraft = useCallback(
    async (sid: string, file: File, key: string) => {
      try {
        const { attachment } = await uploadAgentAttachment(agent, sid, file)
        setDrafts((prev) => prev.map((d) => (d.key === key ? { key, attachment, status: 'ready' as const } : d)))
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setDrafts((prev) => prev.map((d) => (d.key === key ? { key, file, status: 'error' as const, error: message } : d)))
      }
    },
    [agent],
  )

  // 选择文件先同步注册 uploading 草稿(立即阻塞发送,会话创建期间也不例外),
  // 随后先建会话(首次上传即物化)再逐项 POST;建会话失败把本次草稿全部
  // 转为可重试的 error,而不是静默丢弃。
  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return
      const items = files.map((file) => ({ key: crypto.randomUUID(), file }))
      const pendingKeys = new Set<string>(items.map((it) => it.key))
      setDrafts((prev) => [
        ...prev,
        ...items.map(({ key, file }) => ({ key, file, status: 'uploading' as const })),
      ])
      let sid: string
      try {
        sid = await getSessionId()
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setDrafts((prev) =>
          prev.map((d) =>
            pendingKeys.has(d.key) && d.status === 'uploading'
              ? { key: d.key, file: items.find((it) => it.key === d.key)!.file, status: 'error' as const, error: message }
              : d,
          ),
        )
        return
      }
      await Promise.all(items.map(({ key, file }) => postDraft(sid, file, key)))
    },
    [getSessionId, postDraft],
  )

  // 删除进行中的附件 key:DELETE 未 settle 前阻塞发送,且忽略重复移除点击。
  const [deletingKeys, setDeletingKeys] = useState<Set<string>>(new Set())

  // 移除 ready 项先 DELETE 服务端对象再更新 state;未上传项(失败/上传中)直接移除。
  const removeDraft = useCallback(
    (item: DraftAttachment) => {
      if (!item.attachment) {
        setDrafts((prev) => prev.filter((d) => d.key !== item.key))
        return
      }
      if (deletingKeys.has(item.key)) return
      setDeletingKeys((prev) => new Set(prev).add(item.key))
      void getSessionId()
        .then((sid) => deleteAgentAttachment(agent, sid, item.attachment!.id))
        .then(() => setDrafts((prev) => prev.filter((d) => d.key !== item.key)))
        .catch(() => toast.error(t('agent.chat.attachmentDeleteFailed')))
        .finally(() => {
          setDeletingKeys((prev) => {
            const next = new Set(prev)
            next.delete(item.key)
            return next
          })
        })
    },
    [agent, deletingKeys, getSessionId, t],
  )

  const retryDraft = useCallback(
    (item: DraftAttachment) => {
      const file = item.file
      if (!file) return
      setDrafts((prev) =>
        prev.map((d) => (d.key === item.key ? { key: item.key, file, status: 'uploading' as const } : d)),
      )
      void getSessionId()
        .then((sid) => postDraft(sid, file, item.key))
        .catch((err) => {
          const message = err instanceof Error ? err.message : String(err)
          setDrafts((prev) => prev.map((d) =>
            d.key === item.key ? { key: item.key, file, status: 'error' as const, error: message } : d,
          ))
        })
    },
    [getSessionId, postDraft],
  )

  // uploading/error 草稿与删除中的附件都阻塞发送;文本为空时允许仅附件发送。
  const readyDrafts = drafts.filter((d) => d.status === 'ready' && d.attachment)
  const draftsBlocking = drafts.some((d) => d.status !== 'ready')
  const send = useCallback(() => {
    const text = input.trim()
    const ready = drafts.filter((d) => d.status === 'ready' && d.attachment)
    const blocked = busy || drafts.some((d) => d.status !== 'ready') || deletingKeys.size > 0
    if (blocked || (!text && ready.length === 0)) return
    const parts: UIMessage['parts'] = [
      ...(text ? [{ type: 'text' as const, text }] : []),
      ...ready.map((d) => ({
        type: 'file' as const,
        filename: d.attachment!.originalName,
        mediaType: d.attachment!.mimeType,
        url: d.attachment!.downloadUrl,
      })),
    ]
    setInput('')
    setDrafts([])
    clearSelectionContext()
    void chat.sendMessage({ parts })
  }, [input, drafts, busy, deletingKeys, chat])

  // ChatGPT 式再编辑重发:截断该消息之后的全部分支,替换文本后重跑;
  // onFinish 的回写会把新分支落库(旧分支自然被覆盖)。非文本 parts(file 等)
  // 原样保留,仅附件消息编辑后仍是仅附件。
  const editMessage = useCallback(
    (messageId: string, text: string) => {
      const index = chat.messages.findIndex((m) => m.id === messageId)
      const target = index >= 0 ? chat.messages[index] : undefined
      if (!target || target.role !== 'user') return
      const preserved = target.parts.filter((p) => p.type !== 'text')
      chat.setMessages([...chat.messages.slice(0, index), { ...target, parts: [{ type: 'text', text }, ...preserved] }])
      void chat.regenerate()
    },
    [chat],
  )

  // 输入条随内容自动长高,封顶 6 行(与 Metal Prompt Bar 的 maxRows 一致)。
  // 空值不能按 scrollHeight 测量:placeholder 也会占行并折行,输入后便会突然变矮。
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    const style = getComputedStyle(el)
    const line = parseFloat(style.lineHeight) || 24
    if (input === '') {
      const verticalPadding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0)
      el.style.height = `${line + verticalPadding}px`
      return
    }
    el.style.height = '0px'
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
      {/* 变更卡条:最近完成的 agent / 快捷动作 / 回退批次(手动打字的批次不占位),
          最新的在上。摘要一行而已(diff 只在剧本编辑器里看),回退入口也在这里。 */}
      {changeBatches.length > 0 && (
        <div
          data-testid="dl-change-strip"
          className="max-h-32 shrink-0 space-y-1 overflow-y-auto border-t border-border px-2 py-1.5"
        >
          {changeBatches.map((batch) => (
            <ChangeCard
              key={batch.id}
              batch={batch}
              onShowInScript={() => showInScript(batch)}
              onRevert={() => revert(batch)}
              reverting={revertingBatchIds.has(batch.id)}
              // 回退本身也是批次,再回退会绕圈;没有 recorder 时回退写不进历史。
              revertDisabled={batch.revertOf !== null || history === null}
            />
          ))}
        </div>
      )}
      {/* 输入区:spectrum Metal Prompt Bar 样式——圆角卡片容器,内部自动长高
          的 textarea + 底行(左侧附件,右侧金属环发送按钮)。金属环为纯 CSS
          近似(见 app.css .dl-metal-send),不引入 WebGL 依赖。 */}
      <div className="border-t border-border p-2">
        {selectionContext !== null && (
          <div className="mb-1.5">
            <SelectionCard
              selection={selectionContext}
              variant="pending"
              onSelect={requestSelectionRange}
              onRemove={clearSelectionContext}
            />
          </div>
        )}
        <div
          data-testid="pi-composer"
          className="rounded-[22px] border border-border bg-card p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_32px_-12px_rgba(0,0,0,0.12)]"
        >
          {drafts.length > 0 && <AttachmentChips items={drafts} onRemove={removeDraft} onRetry={retryDraft} />}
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
            placeholder={t('agent.chat.placeholder')}
            className="block w-full resize-none bg-transparent px-1 pt-1 text-[15px] leading-6 outline-none placeholder:text-muted-foreground/50"
          />
          <div className="mt-1 flex items-center justify-between">
            {/* 隐藏的多选文件 input:回形针按钮代为触发;选完后清空 value,
                允许连续两次选择同一个文件。上传失败信息由各草稿 chip 呈现。 */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              aria-label={t('agent.chat.pickAttachment')}
              className="hidden"
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : []
                e.target.value = ''
                void uploadFiles(files)
              }}
            />
            <button
              type="button"
              aria-label={t('agent.chat.attachments')}
              onClick={() => fileInputRef.current?.click()}
              className="flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Paperclip className="size-4" />
            </button>
            {/* 提交前后共用金属环样式,仅中间图标 ArrowUp ↔ Square 互换
                (250ms ease-in-out 对称交叉淡入,对齐 motion-token icon swap)。 */}
            <button
              type="button"
              aria-label={busy ? t('agent.chat.stop') : t('agent.chat.send')}
              disabled={!busy && (draftsBlocking || deletingKeys.size > 0 || (!input.trim() && readyDrafts.length === 0))}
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
