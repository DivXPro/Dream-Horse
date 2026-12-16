import { Activity, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ClipboardEvent, DragEvent, ReactNode } from 'react'
import { useChat } from '@ai-sdk/react'
import { DefaultChatTransport } from 'ai'
import type { UIMessage } from 'ai'
import { ArrowUp, ListPlus, Plus, Square, X } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger } from '@/components/ui/select'
import { useTranslation } from '@/i18n/index.js'
import { cn } from '@/lib/utils'
import { createId, parseDramaResourceRefPart, parseScriptTaskPart, resourceRefFromProductionNode } from '@dreamloom/script-core'
import type { DramaResourceRefPart, DramaResourceTarget, EpisodeId } from '@dreamloom/script-core'
import { parseHash, useHashRoute } from '../router.js'
import { useAppRuntime } from '../runtime.js'
import { generateAgentSessionTitle, getAgentMessages, refreshAgentMessages, steerAgentTurn, stopAgentSessionTurns, updateAgentSession } from './api.js'
import { insertSteeringMessages, steeringInsertion } from './steering-transcript.js'
import type { SteeringInsertion } from './steering-transcript.js'
import type { AgentClientConfig, AgentModelSelection, AgentProviderCatalog, AgentSessionDto } from './api.js'
import { deleteAgentAttachment, listAgentAttachments, uploadAgentAttachment } from './attachment-api.js'
import type { AgentAttachmentDto, DraftAttachment } from './attachment-api.js'
import { AttachmentChips } from './AttachmentChips.js'
import type { ChatQueueStore, QueuedChatMessage } from './ChatMessageQueue.js'
import { DramaResourceTagGroup } from './DramaResourceTag.js'
import { ChangeCard } from './activity/ChangeCard.js'
import { ChangeCardGroup } from './activity/ChangeCardGroup.js'
import type { ScriptTaskInterruption } from './activity/ScriptTaskCard.js'
import { TodoListCard } from './activity/TodoListCard.js'
import {
  requestDiff,
  requestHideDiff,
  useActiveDiffBatch,
} from './history/diff-request.js'
import { listSessionHistoryBatches } from './history/api.js'
import type { HistoryBatchSummary } from './history/api.js'
import { revertBatch } from './history/revert.js'
import { MessageList } from './MessageList.js'
import { latestTodoListSnapshot } from './message-activity.js'
import type { AgentPromptRequest } from './prompt-request.js'
import { SelectionCard } from './SelectionCard.js'
import { clearSelectionContext, useSelectionContext } from './selection-context.js'
import { requestSelectionRange } from '../views/selection-request.js'
import { pastedTextData, shouldConvertPastedText } from './pasted-text.js'
import { withToolResourceRefParts } from './resource-ref.js'
import { buildAgentContext } from './context.js'
import { browserCameraChatHeaders } from '../stage/browserCameraAgent.js'
import { clearAgentTurnInterruption, getAgentTurnStatus, getRecoverableModelInterruption, withoutDiscardedModelAttempts } from '@dreamloom/agent-runtime/agent/model-interruption'

/** Stable empty snapshot: the strip renders nothing while no batch exists. */
const NO_RECENT_BATCHES: readonly HistoryBatchSummary[] = []
const NO_VISIBLE_MESSAGES: UIMessage[] = []
// Keep scroll position and expanded cards while the transport continues in the background.
const TranscriptContent = memo(function TranscriptContent({ children }: { open: boolean; children: ReactNode }) {
  return children
}, (_previous, next) => !next.open)

const STREAM_UI_UPDATE_INTERVAL_MS = 50
const SESSION_REFRESH_INTERVAL_MS = 1000
const SESSION_READ_TIMEOUT_MS = 10_000

function modelOptionValue(provider: string, model: string) {
  return JSON.stringify([provider, model])
}

type PdfProgress =
  | { stage: 'reading' }
  | { stage: 'recognizing'; firstPage: number; lastPage: number; totalPages: number }
/**
 * Agent edits and their reverts get a card in the transcript. Raw typing and
 * confirmed quick actions stay out: the former belongs to the user's own hands,
 * while the latter already has an inline diff and approval in the editor.
 */
const CHANGE_CARD_SOURCES: ReadonlySet<HistoryBatchSummary['source']> = new Set([
  'agent',
  'revert',
])
function noopSubscribe(): () => void {
  return () => {}
}

function latestUserIndex(messages: UIMessage[]) {
  let index = messages.length - 1
  while (index >= 0 && messages[index]?.role !== 'user') index--
  return index
}

function sameMessageContent(left: UIMessage, right: UIMessage) {
  return JSON.stringify([left.parts, left.metadata]) === JSON.stringify([right.parts, right.metadata])
}

function chatErrorKey(message: string) {
  if (message === 'AGENT_MODEL_TIMEOUT') return 'agent.chat.modelTimeout'
  if (message === 'AGENT_MODEL_CONNECTION_INTERRUPTED') return 'agent.chat.modelConnectionInterrupted'
  if (message === 'AGENT_TRANSCRIPT_SAVE_FAILED') return 'agent.chat.saveFailed'
  if (message.startsWith('{')) {
    try {
      const body = JSON.parse(message) as { error?: { code?: string } }
      if (body?.error?.code === 'PROVIDER_NOT_CONFIGURED') return 'agent.unconfigured.detail'
      if (body?.error?.code === 'AGENT_MODEL_UNAVAILABLE') return 'agent.chat.modelUnavailable'
    } catch {}
  }
  return 'agent.chat.turnInterrupted'
}

/**
 * The live chat surface and saved session history.
 */
export function ChatPanel({
  agent,
  sessionId,
  open = true,
  providerCatalog,
  sessionModel,
  ensureSession,
  activateSession,
  contextText,
  queuedSessions,
  pendingPrompt,
  onPendingPromptSent,
  draftFile,
  onDraftFileAdded,
  draftReference,
  onClearDraftReference,
  onSessionUpdated,
}: {
  agent: AgentClientConfig
  sessionId: string | null
  open?: boolean
  providerCatalog?: AgentProviderCatalog
  sessionModel?: AgentModelSelection | null
  ensureSession: (modelSelection?: AgentModelSelection) => Promise<{ id: string }>
  /** Activate a session materialized by ensureSession. */
  activateSession: (sessionId: string) => void
  /** 用户当前操作状态(背景提示),随每次请求提交给服务端拼入 system prompt。 */
  contextText?: string
  queuedSessions?: ChatQueueStore
  pendingPrompt?: AgentPromptRequest | string | undefined
  onPendingPromptSent?: (() => void) | undefined
  draftFile?: File | undefined
  onDraftFileAdded?: ((file: File) => void) | undefined
  draftReference?: DramaResourceRefPart | undefined
  onClearDraftReference?: (() => void) | undefined
  onSessionUpdated?: ((session: AgentSessionDto, fields?: Partial<AgentSessionDto>) => void) | undefined
}) {
  const { t } = useTranslation()
  const runtime = useAppRuntime()
  const [initialData, setInitialData] = useState<{
    transcript: Awaited<ReturnType<typeof getAgentMessages>>
    attachments: AgentAttachmentDto[]
    changeBatches: HistoryBatchSummary[]
  } | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const sessionIdRef = useRef<string | null>(sessionId)
  const getCurrentSessionId = useCallback(() => sessionIdRef.current, [])
  const materializing = useRef<Promise<{ id: string }> | null>(null)
  const savingModel = useRef<Promise<void> | null>(null)
  const draftModelRef = useRef<AgentModelSelection | null>(null)
  const [draftModel, setDraftModel] = useState<AgentModelSelection | null>(null)
  const [modelSaving, setModelSaving] = useState(false)

  const getSessionId = useCallback(async () => {
    if (savingModel.current) await savingModel.current
    if (sessionIdRef.current) return sessionIdRef.current
    const pending = materializing.current ??= ensureSession(draftModelRef.current ?? undefined)
    try {
      const session = await pending
      sessionIdRef.current = session.id
      return session.id
    } finally {
      if (materializing.current === pending) materializing.current = null
    }
  }, [ensureSession])

  function chooseModel(selection: AgentModelSelection | null) {
    if (savingModel.current) return
    const target = sessionIdRef.current ?? materializing.current
    if (!target) {
      draftModelRef.current = selection
      setDraftModel(selection)
      return
    }
    setModelSaving(true)
    savingModel.current = (async () => {
      const id = typeof target === 'string' ? target : (await target).id
      const { session } = await updateAgentSession(agent, id, { modelSelection: selection })
      const modelSelection = session.modelSelection ?? null
      draftModelRef.current = modelSelection
      setDraftModel(modelSelection)
      onSessionUpdated?.(session, { provider: session.provider, model: session.model, modelSelection })
    })().catch(() => {
      toast.error(t('agent.chat.modelUpdateFailed'))
    }).finally(() => {
      savingModel.current = null
      setModelSaving(false)
    })
  }

  useEffect(() => {
    sessionIdRef.current = sessionId
    setLoadFailed(false)
    if (!sessionId) {
      setInitialData({ transcript: { messages: [] }, attachments: [], changeBatches: [] })
      return
    }
    const load = new AbortController()
    const signal = AbortSignal.any([load.signal, AbortSignal.timeout(SESSION_READ_TIMEOUT_MS)])
    // 初次加载并行拉取消息、附件和本会话的变更批次。消息里的 file part 引用
    // (按 URL pathname)用来区分「已发送附件」和「未发送草稿」,后者恢复进发送区;
    // 变更批次从服务端恢复,刷新/重启/切剧目后信息流卡片不会只剩内存里那一份。
    Promise.all([
      getAgentMessages(agent, sessionId, signal),
      listAgentAttachments(agent, sessionId, signal).then(
        ({ attachments }) => attachments,
        () => [] as AgentAttachmentDto[],
      ),
      listSessionHistoryBatches(agent, agent.dramaId, sessionId).catch(
        () => [] as HistoryBatchSummary[],
      ),
    ]).then(([transcript, attachments, changeBatches]) => {
      if (!load.signal.aborted) setInitialData({ transcript, attachments, changeBatches })
    }, () => {
      if (!load.signal.aborted) setLoadFailed(true)
    })
    return () => load.abort()
  }, [agent, sessionId, loadAttempt])

  if (initialData === null) {
    if (loadFailed) {
      return <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
        <p role="alert">{t('agent.chat.connectionError')}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
          {t('common.retry')}
        </Button>
      </div>
    }
    return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t('agent.chat.loadSession')}</div>
  }
  return (
    <ChatSurface
      agent={agent}
      open={open}
      initialTranscript={initialData.transcript}
      initialAttachments={initialData.attachments}
      initialChangeBatches={initialData.changeBatches}
      runtime={runtime}
      activateSession={activateSession}
      contextText={contextText}
      queuedSessions={queuedSessions}
      pendingPrompt={pendingPrompt}
      onPendingPromptSent={onPendingPromptSent}
      draftFile={draftFile}
      onDraftFileAdded={onDraftFileAdded}
      draftReference={draftReference}
      onClearDraftReference={onClearDraftReference}
      onSessionUpdated={onSessionUpdated}
      providerCatalog={providerCatalog}
      modelSelection={sessionId ? sessionModel ?? null : draftModel}
      modelSaving={modelSaving}
      chooseModel={chooseModel}
      autoTitle={sessionId === null}
      getSessionId={getSessionId}
      getCurrentSessionId={getCurrentSessionId}
    />
  )
}

function ChatSurface({
  agent,
  open,
  initialTranscript,
  initialAttachments,
  initialChangeBatches,
  runtime,
  getSessionId,
  getCurrentSessionId,
  activateSession,
  contextText,
  queuedSessions,
  pendingPrompt,
  onPendingPromptSent,
  draftFile,
  onDraftFileAdded,
  draftReference,
  onClearDraftReference,
  onSessionUpdated,
  providerCatalog,
  modelSelection,
  modelSaving,
  chooseModel,
  autoTitle,
}: {
  agent: AgentClientConfig
  open: boolean
  initialTranscript: Awaited<ReturnType<typeof getAgentMessages>>
  initialAttachments: AgentAttachmentDto[]
  initialChangeBatches: readonly HistoryBatchSummary[]
  runtime: ReturnType<typeof useAppRuntime>
  getSessionId: () => Promise<string>
  getCurrentSessionId: () => string | null
  activateSession: (sessionId: string) => void
  contextText?: string | undefined
  queuedSessions: ChatQueueStore | undefined
  pendingPrompt: AgentPromptRequest | string | undefined
  onPendingPromptSent: (() => void) | undefined
  draftFile: File | undefined
  onDraftFileAdded: ((file: File) => void) | undefined
  draftReference: DramaResourceRefPart | undefined
  onClearDraftReference: (() => void) | undefined
  onSessionUpdated: ((session: AgentSessionDto, fields?: Partial<AgentSessionDto>) => void) | undefined
  providerCatalog: AgentProviderCatalog | undefined
  modelSelection: AgentModelSelection | null
  modelSaving: boolean
  chooseModel: (selection: AgentModelSelection | null) => void
  /** A freshly materialized session gets a one-shot AI title after its first turn. */
  autoTitle: boolean
}) {
  const { t, i18n } = useTranslation()
  const { messages: initialMessages } = initialTranscript
  // 编辑器里选中的剧本片段:由 ScriptView 发布,在发出去之前挂在输入框内。
  const selectionContext = useSelectionContext()
  // 「显示变更」跳转到变更所属剧集:聊天面板悬浮在所有视图之上,当前路由
  // 可能停在分镜、角色甚至另一个剧集。
  const { navigate } = useHashRoute()
  const [input, setInput] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [queuedMessages, setQueuedMessages] = useState<QueuedChatMessage[]>(() =>
    queuedSessions?.get(getCurrentSessionId() ?? '') ?? [],
  )
  const [sendingQueueId, setSendingQueueId] = useState<string | null>(null)
  const [activeTurnId, setActiveTurnId] = useState<string | null>(initialTranscript.activeTurnId ?? null)
  const hasSteered = useRef(false)
  const [steeredMessages, setSteeredMessages] = useState<SteeringInsertion[]>([])
  const [queueUploadFailed, setQueueUploadFailed] = useState<string | null>(null)
  const sendingQueue = useRef<string | null>(null)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useLayoutEffect(() => {
    function saveQueue() {
      const sessionId = getCurrentSessionId()
      if (!sessionId || !queuedSessions) return
      if (queuedMessages.length) queuedSessions.set(sessionId, queuedMessages)
      else queuedSessions.delete(sessionId)
    }
    saveQueue()
    return saveQueue
  }, [getCurrentSessionId, queuedMessages, queuedSessions])
  // 发送区草稿(uploading/ready/error)。初始态 = 附件列表里未被任何消息 file
  // part 引用的上传(按 URL pathname 比较,不依赖 origin):只恢复「还没发出去」的。
  const [drafts, setDrafts] = useState<DraftAttachment[]>(() => {
    const referenced = new Set(
      [...initialMessages, ...queuedMessages].flatMap((m) =>
        m.parts.flatMap((p) => (p.type === 'file' && p.url ? [new URL(p.url, 'http://x').pathname] : [])),
      ),
    )
    for (const message of queuedMessages) {
      for (const { attachment } of message.files ?? []) {
        if (attachment) referenced.add(new URL(attachment.downloadUrl, 'http://x').pathname)
      }
    }
    return initialAttachments
      .filter((a) => !referenced.has(new URL(a.downloadUrl, 'http://x').pathname))
      .map((a) => ({ key: a.id, attachment: a, status: 'ready' as const }))
  })
  const [knownAttachments, setKnownAttachments] = useState<AgentAttachmentDto[]>(initialAttachments)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const needsAiTitle = useRef(autoTitle)
  const [sessionChangeBatches, setSessionChangeBatches] = useState(initialChangeBatches)
  const [scriptRevision, setScriptRevision] = useState(0)
  const [pdfProgress, setPdfProgress] = useState<PdfProgress | null>(null)
  const [taskInterruptions, setTaskInterruptions] = useState<ReadonlyMap<string, ScriptTaskInterruption>>(() => new Map())
  const continuationLoad = useRef<AbortController | null>(null)
  const pendingEdit = useRef<{ message: UIMessage; previousTailId: string } | null>(null)
  const [stoppedUserId, setStoppedUserId] = useState<string | undefined>()
  const [stopping, setStopping] = useState(false)
  const [loadingContinuation, setLoadingContinuation] = useState(false)
  const [serverTurn, setServerTurn] = useState<'idle' | 'checking' | 'running'>(
    initialTranscript.running === true ? 'running' : 'idle',
  )
  const wasOpen = useRef(open)
  const transcriptVersion = useRef(initialTranscript.version)
  const refreshRead = useRef<AbortController | null>(null)
  const readRequestContext = useCallback(async () => {
    const route = parseHash()
    if (route.name !== 'production' || route.dramaId !== agent.dramaId) return contextText
    const position = await runtime.productionPosition?.load()
    const matches = position && (!route.episodeId || position.episodeId === route.episodeId) &&
      (!route.sceneId || position.sceneId === route.sceneId)
    return buildAgentContext(runtime, {
      ...route,
      ...(matches ? { episodeId: position.episodeId, sceneId: position.sceneId } : {}),
      ...(matches && position.rollId && !route.rollId ? { rollId: position.rollId } : {}),
    }, i18n.resolvedLanguage === 'zh-CN' ? 'zh-CN' : 'en')
  }, [agent.dramaId, contextText, i18n.resolvedLanguage, runtime])
  const chat = useChat({
    messages: initialMessages,
    throttle: STREAM_UI_UPDATE_INTERVAL_MS,
    transport: new DefaultChatTransport({
      api: `${agent.baseUrl}/dramas/${encodeURIComponent(agent.dramaId)}/agent/chat`,
      fetch: async (input, init) => {
        const response = await agent.fetchFn(input, init)
        const turnId = response.headers.get('x-dreamloom-agent-turn')
        setActiveTurnId(turnId)
        return response
      },
      headers: { 'accept-language': i18n.resolvedLanguage ?? i18n.language },
      // ai v7: the return type is `{ body, headers?, credentials?, api? }` and
      // this repo enables exactOptionalPropertyTypes, so spreading the input
      // `...rest` (headers: HeadersInit | undefined) fails tsc — body alone suffices.
      prepareSendMessagesRequest: async ({ body, headers, messages, trigger, requestMetadata }) => {
        await runtime.persistence?.flush()
        if (runtime.persistence?.getStatus().state === 'error') {
          throw new Error(t('agent.chat.scriptSyncFailed'))
        }
        // 剧本语言是剧目的创作语言基准:每次发送都从当前 CRDT 现算,
        // 不缓存,避免剧本改语言后还沿用旧值。
        const contentLanguage = runtime.session?.getContentLanguage?.()
        const metadata = requestMetadata as {
          context?: QueuedChatMessage['context']
          budgetContinuation?: boolean
        } | null | undefined
        const currentContext = await (metadata?.context ?? readRequestContext())
        const editorHeaders = await browserCameraChatHeaders(agent.dramaId)
        const budgetContinuation = metadata?.budgetContinuation === true
        return {
          ...(editorHeaders && { headers: { ...headers, ...editorHeaders } }),
          body: {
            ...body,
            sessionId: await getSessionId(),
            messages: body?.continueTurn === true
              ? messages.filter(({ role }) => role === 'user').slice(-1)
              : messages.slice(-1),
            trigger,
            ...(budgetContinuation ? { budgetContinuation: true } : {}),
            // 用户当前操作状态(编辑哪个剧目/场景/视图),服务端拼入 system prompt。
            ...(currentContext ? { context: currentContext } : {}),
            ...(contentLanguage ? { contentLanguage } : {}),
          },
        }
      },
    }),
    onData: ({ type, data }) => {
      if (type !== 'data-pdf-progress' || !data || typeof data !== 'object' || !('stage' in data)) return
      if (data.stage === 'reading') setPdfProgress({ stage: 'reading' })
      if (data.stage === 'complete') setPdfProgress(null)
      if (data.stage === 'recognizing' &&
        'firstPage' in data && typeof data.firstPage === 'number' &&
        'lastPage' in data && typeof data.lastPage === 'number' &&
        'totalPages' in data && typeof data.totalPages === 'number') {
        setPdfProgress({
          stage: 'recognizing', firstPage: data.firstPage, lastPage: data.lastPage, totalPages: data.totalPages,
        })
      }
    },
    onError: (error) => {
      if (error.message === 'AGENT_TRANSCRIPT_SAVE_FAILED') {
        toast.error(t('agent.chat.saveFailed'))
        return
      }
      const sessionId = getCurrentSessionId()
      const pendingUser = chat.messages[latestUserIndex(chat.messages)]
      if (!sessionId || !pendingUser) return
      void getAgentMessages(agent, sessionId, AbortSignal.timeout(SESSION_READ_TIMEOUT_MS)).then(({ messages }) => {
        const savedUser = messages[latestUserIndex(messages)]
        if (getCurrentSessionId() === sessionId && savedUser?.id === pendingUser.id &&
          sameMessageContent(savedUser, pendingUser)) activateSession(sessionId)
      }, () => {})
    },
    onFinish: async ({ message, finishReason, isAbort, isError, isDisconnect }) => {
      setActiveTurnId(null)
      setPdfProgress(null)
      if (getCurrentSessionId() && (isDisconnect || (!isAbort && !isError && !finishReason))) {
        setServerTurn('running')
      }
      const settled = clearAgentTurnInterruption(withoutDiscardedModelAttempts(message))
      if (!isAbort && !isError && finishReason && settled !== message) {
        chat.setMessages((messages) => messages.map((item) => item.id === settled.id ? settled : item))
      }
      if ((isAbort || isDisconnect) && message.parts.some((part) => part.type === 'data-script-task')) {
        setTaskInterruptions((previous) => new Map(previous).set(message.id, isAbort ? 'stopped' : 'disconnected'))
      }
      if (runtime.syncScript) {
        try {
          await runtime.syncScript()
          setScriptRevision((revision) => revision + 1)
        } catch {
          toast.error(t('agent.chat.scriptSyncFailed'))
        }
      }
      if (hasSteered.current) {
        hasSteered.current = false
        const savedSessionId = getCurrentSessionId()
        try {
          const saved = savedSessionId && await getAgentMessages(agent, savedSessionId, AbortSignal.timeout(SESSION_READ_TIMEOUT_MS))
          if (saved && getCurrentSessionId() === savedSessionId) {
            chat.setMessages(saved.messages)
            setSteeredMessages([])
          }
        } catch {
          toast.error(t('agent.chat.saveFailed'))
        }
      } else {
        setSteeredMessages([])
      }
      if (isAbort || isError || !finishReason) return
      const sid = await getSessionId().catch(() => null)
      if (!sid) return
      activateSession(sid)
      void listSessionHistoryBatches(agent, agent.dramaId, sid).then(setSessionChangeBatches, () => {})
      const assistantHasText = settled.parts.some((part) => part.type === 'text' && part.text.trim())
      if (needsAiTitle.current && assistantHasText) {
        needsAiTitle.current = false
        void generateAgentSessionTitle(agent, sid)
          .then(({ session }) => onSessionUpdated?.(session))
          .catch(() => {})
      }
    },
  })
  const currentMessages = useRef(chat.messages)
  currentMessages.current = chat.messages

  const backgroundRunning = serverTurn === 'running'
  const checkingSession = serverTurn === 'checking'
  const running = backgroundRunning || chat.status === 'submitted' || chat.status === 'streaming'
  const canStop = stopping || loadingContinuation || running
  const busy = canStop || checkingSession || sendingQueueId !== null
  const chatFailed = chat.status === 'error'
  const { clearError, setMessages } = chat
  const userIndex = latestUserIndex(chat.messages)
  const currentUserId = chat.messages[userIndex]?.id

  useLayoutEffect(() => {
    const reopened = open && !wasOpen.current
    wasOpen.current = open
    if (reopened && !busy && getCurrentSessionId()) setServerTurn('checking')
  }, [busy, getCurrentSessionId, open])

  useEffect(() => {
    if (serverTurn === 'idle' || stopping) return
    const sessionId = getCurrentSessionId()
    if (!sessionId) return
    const refresh = new AbortController()
    refreshRead.current = refresh
    const poll = async () => {
      if (refresh.signal.aborted) return
      try {
        const signal = AbortSignal.any([refresh.signal, AbortSignal.timeout(SESSION_READ_TIMEOUT_MS)])
        const snapshot = await refreshAgentMessages(agent, sessionId, transcriptVersion.current, signal)
        if (refresh.signal.aborted) return
        setActiveTurnId(snapshot.running ? snapshot.activeTurnId ?? null : null)
        if (snapshot.running !== undefined && snapshot.messages) {
          const snapshotUser = snapshot.messages[latestUserIndex(snapshot.messages)]
          const pending = pendingEdit.current?.message
          const differentEdit = pending?.id === currentUserId && snapshotUser?.id === currentUserId &&
            pending !== undefined && snapshotUser !== undefined && !sameMessageContent(snapshotUser, pending)
          if (!differentEdit && (!chatFailed || snapshotUser?.id === currentUserId)) {
            transcriptVersion.current = snapshot.version
            setMessages(snapshot.messages)
            if (!snapshot.running && snapshot.messages.at(-1)?.role === 'assistant') clearError()
          }
        }
        if (snapshot.running === true) {
          setServerTurn('running')
        } else if (snapshot.running === false || checkingSession) {
          setServerTurn('idle')
          void listSessionHistoryBatches(agent, agent.dramaId, sessionId).then(setSessionChangeBatches, () => {})
          return
        }
      } catch {
        if (refresh.signal.aborted) return
      }
      timeout = setTimeout(poll, SESSION_REFRESH_INTERVAL_MS)
    }
    let timeout = setTimeout(poll, checkingSession ? 0 : SESSION_REFRESH_INTERVAL_MS)
    return () => {
      refresh.abort()
      clearTimeout(timeout)
      refreshRead.current = null
    }
  }, [agent, chatFailed, checkingSession, clearError, currentUserId, getCurrentSessionId, serverTurn, setMessages, stopping])

  async function stop() {
    if (continuationLoad.current) {
      continuationLoad.current.abort()
      return
    }
    const sessionId = getCurrentSessionId()
    const userIndex = latestUserIndex(chat.messages)
    const pendingTurn = chat.messages.slice(0, userIndex + 1)
    const userId = pendingTurn.at(-1)?.id
    refreshRead.current?.abort()
    setStopping(true)
    try {
      const [, result] = await Promise.all([
        chat.stop(),
        sessionId ? stopAgentSessionTurns(agent, sessionId, AbortSignal.timeout(SESSION_READ_TIMEOUT_MS)) : undefined,
      ])
      if (!sessionId) {
        setStoppedUserId(userId)
        return
      }
      const { messages, running, version } = await getAgentMessages(agent, sessionId, AbortSignal.timeout(SESSION_READ_TIMEOUT_MS))
      const last = messages.at(-1)
      const savedUser = last?.role === 'assistant' ? messages.at(-2) : last
      const pendingUser = pendingTurn.at(-1)
      const edit = pendingEdit.current
      const unsavedEdit = edit && pendingUser && edit.previousTailId === last?.id &&
        edit.message.id === pendingUser.id && sameMessageContent(edit.message, pendingUser)
      const unsaved = userId !== undefined && (last?.id === pendingTurn.at(-2)?.id || unsavedEdit)
      if (result?.stopped || backgroundRunning || running) {
        transcriptVersion.current = version
        chat.setMessages(running || !unsaved ? messages : pendingTurn)
        chat.clearError()
      }
      setServerTurn(running === true ? 'running' : 'idle')
      if (!running && (unsaved || (savedUser?.id === userId && (last?.role === 'user' || getAgentTurnStatus(last))))) {
        setStoppedUserId(userId)
      }
      if (result?.stopped) {
        activateSession(sessionId)
        if (last?.role === 'assistant' && savedUser?.id === userId) {
          setTaskInterruptions((previous) => new Map(previous).set(last.id, 'stopped'))
        }
        void listSessionHistoryBatches(agent, agent.dramaId, sessionId).then(setSessionChangeBatches, () => {})
      }
    } catch {
      if (sessionId) setServerTurn('running')
      toast.error(t('agent.chat.connectionError'))
    } finally {
      setStopping(false)
    }
  }

  const lastReply = chat.messages.at(-1)
  const turnStatus = getAgentTurnStatus(lastReply)
  const modelInterruption = getRecoverableModelInterruption(lastReply)
  const stopped = turnStatus === 'stopped' ||
    (stoppedUserId !== undefined && currentUserId === stoppedUserId)
  const canContinue = !busy && userIndex >= 0 && (chatFailed || stopped || turnStatus !== undefined || modelInterruption !== undefined)

  async function continueTurn() {
    if (!canContinue || continuationLoad.current) return
    const pendingTurn = chat.messages.slice(0, userIndex + 1)
    const pendingUser = pendingTurn.at(-1)!
    const load = new AbortController()
    continuationLoad.current = load
    setLoadingContinuation(true)
    try {
      const signal = AbortSignal.any([load.signal, AbortSignal.timeout(SESSION_READ_TIMEOUT_MS)])
      const { messages, running, version } = await getAgentMessages(agent, await getSessionId(), signal)
      load.signal.throwIfAborted()
      transcriptVersion.current = version
      const tail = messages.at(-1)
      const savedReply = tail?.role === 'assistant' && messages.at(-2)?.id === pendingUser.id ? tail : undefined
      const serverUser = savedReply ? messages.at(-2) : tail?.role === 'user' ? tail : undefined
      const savedUser = serverUser?.id === pendingUser.id && sameMessageContent(serverUser, pendingUser)
      const previousId = pendingTurn.at(-2)?.id ?? null
      const unsaved = !savedUser && (tail?.id ?? null) === previousId
      const edit = pendingEdit.current
      if (!savedUser && !running && edit && edit.previousTailId === tail?.id &&
        edit.message.id === pendingUser.id && sameMessageContent(edit.message, pendingUser)) {
        chat.setMessages(pendingTurn)
        chat.clearError()
        setStoppedUserId(undefined)
        void chat.regenerate({ body: { continueAfterMessageId: edit.previousTailId } })
        return
      }
      chat.setMessages(unsaved && !running ? pendingTurn : messages)
      if (running || (!savedUser && !unsaved) || (savedReply && !getAgentTurnStatus(savedReply) && !getRecoverableModelInterruption(savedReply))) {
        chat.clearError()
        setStoppedUserId(undefined)
        if (running) setServerTurn('running')
        return
      }
      setStoppedUserId(undefined)
      if (savedReply) setTaskInterruptions((previous) => {
        const next = new Map(previous)
        next.delete(savedReply.id)
        return next
      })
      void chat.sendMessage(undefined, { body: {
        continueTurn: true,
        continueAfterMessageId: tail?.id ?? null,
      } })
    } catch {
      if (!load.signal.aborted) toast.error(t('agent.chat.connectionError'))
    } finally {
      continuationLoad.current = null
      setLoadingContinuation(false)
    }
  }

  const scriptTaskRunning = busy && chat.messages.at(-1)?.parts.some(
    (part) => part.type === 'data-script-task' && parseScriptTaskPart(part)?.data.status === 'running',
  )
  const defaultProvider = providerCatalog?.providers.find(({ id }) => id === providerCatalog.defaultProvider)
  const defaultModel = defaultProvider?.capabilities.models[0]
  const selectedProvider = modelSelection
    ? providerCatalog?.providers.find(({ id }) => id === modelSelection.provider)
    : defaultProvider
  const selectedModel = modelSelection?.model ?? defaultModel
  const modelValue = selectedProvider && selectedModel && selectedProvider.capabilities.models.includes(selectedModel)
    ? modelOptionValue(selectedProvider.id, selectedModel)
    : null
  const modelBlocked = modelSaving || Boolean(providerCatalog && modelValue === null)
  const modelLabel = modelValue !== null && selectedProvider
    ? `${selectedModel} · ${selectedProvider.label ?? selectedProvider.id}`
    : t(modelSelection ? 'agent.chat.modelUnavailable' : 'agent.chat.chooseModel')
  const nextQueued = queuedMessages[0]
  const queueNeedsResume = nextQueued !== undefined &&
    (queueUploadFailed === nextQueued.id || (canContinue && nextQueued.waitForPreviousTurn))
  const willQueue = !checkingSession && (busy || nextQueued !== undefined)

  const enqueueMessage = useCallback((message: Pick<QueuedChatMessage, 'parts' | 'files' | 'references'>) => {
    const id = createId('message')
    const context = readRequestContext().catch(() => contextText)
    if (busy || activeTurnId) {
      const outgoing: UIMessage = {
        id, role: 'user', parts: message.parts,
        ...(message.references?.length ? { metadata: { references: message.references } } : {}),
      }
      const insertion = steeringInsertion(currentMessages.current, outgoing)
      if (insertion) setSteeredMessages((previous) => [...previous, insertion])
    }
    setQueuedMessages((previous) => [...previous, {
      ...message, id, context, waitForPreviousTurn: busy || previous.length > 0,
    }])
  }, [activeTurnId, busy, contextText, readRequestContext])

  const sendQueuedMessage = useCallback(async (message: QueuedChatMessage) => {
    if (sendingQueue.current) return
    sendingQueue.current = message.id
    setSendingQueueId(message.id)
    setQueueUploadFailed(null)
    let parts = message.parts
    try {
      if (message.files?.length) {
        const sessionId = await getSessionId()
        if (!mounted.current) return
        const results = await Promise.allSettled(message.files.map((entry) =>
          entry.attachment ?? (entry.upload ??= uploadAgentAttachment(agent, sessionId, entry.file)
            .then(({ attachment }) => {
              entry.attachment = attachment
              return attachment
            })
            .finally(() => { delete entry.upload })),
        ))
        if (!mounted.current) return
        const attachments = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
        setKnownAttachments((current) => [
          ...current,
          ...attachments.filter((attachment) => !current.some((item) => item.id === attachment.id)),
        ])
        setDrafts((current) => current.filter((draft) => !attachments.some(({ id }) => id === draft.attachment?.id)))
        if (results.some((result) => result.status === 'rejected')) {
          setQueueUploadFailed(message.id)
          toast.error(t('agent.chat.attachmentUploadFailed'))
          return
        }
        parts = [...parts, ...attachments.map((attachment) => ({
          type: 'file' as const,
          filename: attachment.originalName,
          mediaType: attachment.mimeType,
          url: attachment.downloadUrl,
        }))]
      }
      const outgoing: UIMessage = {
        id: message.id,
        role: 'user',
        parts,
        ...(message.references?.length ? { metadata: { references: message.references } } : {}),
      }
      if (activeTurnId && message.waitForPreviousTurn) {
        const sessionId = await getSessionId()
        hasSteered.current = true
        setSteeredMessages((previous) => {
          const existing = previous.find((entry) => entry.message.id === outgoing.id)
          if (existing) return previous.map((entry) => entry === existing ? { ...entry, message: outgoing } : entry)
          const insertion = steeringInsertion(currentMessages.current, outgoing)
          return insertion ? [...previous, insertion] : previous
        })
        await steerAgentTurn(agent, sessionId, activeTurnId, outgoing)
        setQueuedMessages((previous) => previous.filter((item) => item.id !== message.id))
      } else {
        setSteeredMessages((previous) => previous.filter((entry) => entry.message.id !== message.id))
        setQueuedMessages((previous) => previous.filter((item) => item.id !== message.id))
        const sent = chat.sendMessage(outgoing, { metadata: { context: message.context } })
        sendingQueue.current = null
        if (mounted.current) setSendingQueueId(null)
        await sent
      }
    } catch {
      if (!mounted.current) return
      setQueueUploadFailed(message.id)
      toast.error(t(activeTurnId && message.waitForPreviousTurn ? 'agent.chat.steerFailed' : 'agent.chat.attachmentUploadFailed'))
    } finally {
      if (sendingQueue.current === message.id) {
        sendingQueue.current = null
        if (mounted.current) setSendingQueueId(null)
      }
    }
  }, [activeTurnId, agent, chat, getSessionId, t])

  useEffect(() => {
    if (nextQueued && (!busy || (activeTurnId && nextQueued.waitForPreviousTurn)) && !modelBlocked && !queueNeedsResume) {
      void sendQueuedMessage(nextQueued)
    }
  }, [activeTurnId, busy, modelBlocked, nextQueued, queueNeedsResume, sendQueuedMessage])

  function removeQueuedMessage(message: QueuedChatMessage) {
    setSteeredMessages((previous) => previous.filter((entry) => entry.message.id !== message.id))
    setQueuedMessages((previous) => previous.filter((item) => item.id !== message.id))
    const urls = new Set(message.parts.flatMap((part) => part.type === 'file' ? [part.url] : []))
    const restored = [
      ...knownAttachments.filter(({ downloadUrl }) => urls.has(downloadUrl)),
      ...(message.files ?? []).flatMap(({ attachment }) => attachment ? [attachment] : []),
    ]
    if (restored.length) {
      setDrafts((previous) => [...previous, ...restored
        .filter(({ id }) => !previous.some((draft) => draft.key === id))
        .map((attachment) => ({ key: attachment.id, attachment, status: 'ready' as const }))])
    }
    textareaRef.current?.focus()
  }
  // 成功工具调用后派生结果 ref(幂等),
  // 不在渲染期 setMessages、也不会随每个 delta 递归追加。
  const visibleMessages = open ? chat.messages : NO_VISIBLE_MESSAGES
  const displayedMessages = useMemo(() => {
    const insertions = [...steeredMessages]
    for (const queued of queuedMessages) {
      if (insertions.some(({ message }) => message.id === queued.id)) continue
      const message: UIMessage = {
        id: queued.id, role: 'user', parts: queued.parts,
        ...(queued.references?.length ? { metadata: { references: queued.references } } : {}),
      }
      insertions.push(steeringInsertion(visibleMessages, message) ?? {
        message, anchorId: '', position: { index: 0, offset: 0 },
      })
    }
    return insertSteeringMessages(visibleMessages, insertions).map((message) =>
      withToolResourceRefParts(withoutDiscardedModelAttempts(message), runtime, t, scriptRevision))
  }, [visibleMessages, steeredMessages, queuedMessages, runtime, t, scriptRevision])
  const todoList = useMemo(() => latestTodoListSnapshot(displayedMessages), [displayedMessages])

  const continueAfterBudget = useCallback(() => {
    if (busy || modelBlocked) return
    void chat.sendMessage({
      parts: [{ type: 'text', text: t('agent.budget.continuePrompt') }],
    }, {
      metadata: { budgetContinuation: true },
    })
  }, [busy, chat, modelBlocked, t])

  // ---- 剧本变更卡 ----
  // 变更批次不随消息 part 落库:当前会话先读服务端按 agentMessageId 关联出的
  // 持久列表,再与 recorder 的实时列表按批次 id 合并,最后按
  // agentMessageId/revertOf 锚回对应的 assistant 消息。
  const history = runtime.history ?? null
  const subscribeBatches = useCallback(
    (listener: () => void) => (history ? history.subscribe(listener) : noopSubscribe()),
    [history],
  )
  const recentBatches = useSyncExternalStore(
    subscribeBatches,
    () => history?.getRecentBatches() ?? NO_RECENT_BATCHES,
  )
  const messageIds = useMemo(
    () => new Set(chat.messages.map((message) => message.id)),
    [chat.messages],
  )
  // 持久化列表天然只属于当前会话;实时 recorder 按剧目共享,必须再用当前
  // assistant message id / revertOf 链过滤,否则切换 Chat 会话后会把另一会话
  // 的变更也算进“最新一条”的回退判断。
  const batches = useMemo(() => {
    const byId = new Map(sessionChangeBatches.map((batch) => [batch.id, batch]))
    const initialIds = new Set(sessionChangeBatches.map((batch) => batch.id))
    let added = true
    while (added) {
      added = false
      for (const batch of recentBatches) {
        if (byId.has(batch.id)) {
          // A live update wins over the stale server snapshot.
          if (initialIds.has(batch.id)) byId.set(batch.id, batch)
          continue
        }
        const anchored =
          batch.agentMessageId !== null && messageIds.has(batch.agentMessageId)
        const revertsKnown =
          batch.source === 'revert' &&
          batch.revertOf !== null &&
          byId.has(batch.revertOf)
        if (!anchored && !revertsKnown) continue
        byId.set(batch.id, batch)
        added = true
      }
    }
    return [...byId.values()]
  }, [sessionChangeBatches, messageIds, recentBatches])
  const changeBatches = useMemo(
    () =>
      batches
        .filter((batch) => CHANGE_CARD_SOURCES.has(batch.source))
        .sort((a, b) => b.startedAt - a.startedAt),
    [batches],
  )
  const changeFeed = useMemo(() => {
    const byId = new Map(batches.map((batch) => [batch.id, batch]))
    const anchorMessageId = (batch: HistoryBatchSummary): string | null => {
      let current: HistoryBatchSummary | undefined = batch
      const seen = new Set<string>()
      while (current && current.agentMessageId === null && current.revertOf !== null) {
        if (seen.has(current.id)) return null
        seen.add(current.id)
        current = byId.get(current.revertOf)
      }
      return current?.agentMessageId ?? null
    }
    return [...changeBatches].reverse().map((batch) => ({
      batch,
      anchorMessageId: anchorMessageId(batch),
    }))
  }, [batches, changeBatches])
  const changeFeeds = useMemo(() => {
    const byMessageId = new Map<string, HistoryBatchSummary[]>()
    const tail: HistoryBatchSummary[] = []
    for (const { batch, anchorMessageId } of changeFeed) {
      if (anchorMessageId === null || !messageIds.has(anchorMessageId)) {
        tail.push(batch)
        continue
      }
      const batches = byMessageId.get(anchorMessageId)
      if (batches) batches.push(batch)
      else byMessageId.set(anchorMessageId, [batch])
    }
    return { byMessageId, tail }
  }, [changeFeed, messageIds])
  // A successful revert normally shows up as a new revert batch from the
  // recorder. Keep the ids we just reverted as well so the card locks
  // immediately even if the history store has not republished yet.
  const [locallyRevertedBatchIds, setLocallyRevertedBatchIds] = useState<Set<string>>(
    () => new Set(),
  )
  const revertedBatchIds = useMemo(() => {
    const reverted = new Set(
      changeBatches.flatMap((batch) => (batch.revertOf === null ? [] : [batch.revertOf])),
    )
    for (const batchId of locallyRevertedBatchIds) reverted.add(batchId)
    return reverted
  }, [changeBatches, locallyRevertedBatchIds])
  // The newest remaining, not-yet-reverted change is the only one that may
  // revert: rewinding older history before the latest change would fork the
  // record.
  const latestRevertibleBatchId = useMemo(() => {
    return (
      changeBatches.find(
        (batch) =>
          batch.source !== 'revert' &&
          batch.revertOf === null &&
          !revertedBatchIds.has(batch.id),
      )?.id ?? null
    )
  }, [changeBatches, revertedBatchIds])
  // 单次只允许回退最新一笔,但保留 Set 让失败/重试状态不串卡。
  const [revertingBatchIds, setRevertingBatchIds] = useState<Set<string>>(new Set())
  const activeDiffBatchId = useActiveDiffBatch()
  const showInScript = useCallback(
    (batch: HistoryBatchSummary) => {
      // 「显示变更」要落到这一集的活编辑器上:先切路由(从分镜/其他视图回来也一样),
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
  const hideInScript = useCallback((batch: HistoryBatchSummary) => {
    requestHideDiff(batch.id)
  }, [])
  // 资源标签点击跳转到对应宿主视图;dramaId 显式给,与 showInScript 同理:
  // 悬浮面板可能开在非剧目路由上,不能靠当前路由推断。
  const onResourceNavigate = useCallback(
    (target: DramaResourceTarget) => {
      switch (target.view) {
        case 'script':
          navigate({
            name: 'script',
            dramaId: runtime.dramaId,
            episodeId: target.episodeId,
            ...(target.sceneId ? { sceneId: target.sceneId } : {}),
          })
          break
        case 'storyboard':
          navigate({
            name: 'storyboard',
            dramaId: runtime.dramaId,
            episodeId: target.episodeId,
            sceneId: target.sceneId,
            tab: target.tab,
          })
          break
        case 'production':
          navigate({
            name: 'production',
            dramaId: runtime.dramaId,
            episodeId: target.episodeId,
            sceneId: target.sceneId,
          })
          break
        case 'stageEditor': {
          const current = parseHash(location.hash)
          if (current.name !== 'stageEditor' || current.sceneId !== target.sceneId) {
            navigate({ name: 'stageEditor', dramaId: runtime.dramaId, sceneId: target.sceneId })
          }
          break
        }
        case 'characters':
          navigate({ name: 'characters', dramaId: runtime.dramaId })
          break
        case 'sets':
          navigate({ name: 'sets', dramaId: runtime.dramaId })
          break
        case 'props':
          navigate({ name: 'props', dramaId: runtime.dramaId })
          break
        case 'worldbuilding':
          navigate({ name: 'worldbuilding', dramaId: runtime.dramaId })
          break
      }
    },
    [navigate, runtime.dramaId],
  )
  const revert = useCallback(
    async (batch: HistoryBatchSummary): Promise<boolean> => {
      setRevertingBatchIds((ids) => new Set(ids).add(batch.id))
      try {
        const { applied, skipped } = await revertBatch({
          agent,
          dramaId: runtime.dramaId,
          session: runtime.session,
          history,
          batchId: batch.id,
          dictionary: runtime.entityStore,
        })
        // 被跳过的块都是「此后被手动改过」的部分:必须说出来,不能静默丢弃。
        if (skipped.length > 0) toast.info(t('agent.change.skipped', { count: skipped.length }))
        // Nothing written means no revert batch was recorded, so the current
        // card must stay actionable instead of blocking the previous one.
        if (applied.length === 0) return false
        setLocallyRevertedBatchIds((ids) => new Set(ids).add(batch.id))
        requestHideDiff(batch.id)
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
  // A revert can also arrive from the history store (or another panel). Close
  // that batch's diff so the editor never keeps decorations for a change the
  // user just undid.
  useEffect(() => {
    if (activeDiffBatchId === null || !revertedBatchIds.has(activeDiffBatchId)) return
    requestHideDiff(activeDiffBatchId)
  }, [activeDiffBatchId, revertedBatchIds])
  const renderChangeFeed = (
    batches: readonly HistoryBatchSummary[],
    messageId?: string,
  ) => {
    const renderCard = (batch: HistoryBatchSummary) => (
        <ChangeCard
          batch={batch}
          onShowInScript={() => showInScript(batch)}
          onHideInScript={() => hideInScript(batch)}
          onRevert={() => revert(batch)}
          showing={activeDiffBatchId === batch.id}
          // A reverted change cannot be reopened, and a revert batch itself is
          // only a record that the prior change was undone.
          showDisabled={batch.source === 'revert' || revertedBatchIds.has(batch.id)}
          reverted={revertedBatchIds.has(batch.id) || batch.source === 'revert'}
          reverting={revertingBatchIds.has(batch.id)}
          // Only the latest surviving change may be reverted. Revert batches
          // themselves merely mark the previous change undone.
          revertDisabled={batch.id !== latestRevertibleBatchId || history === null}
        />
    )
    const groups = new Map<string, HistoryBatchSummary[]>()
    for (const batch of batches) {
      const key = messageId === undefined ? batch.id : `${batch.episodeId}:${batch.source === 'revert' ? 'revert' : 'agent'}`
      const group = groups.get(key)
      if (group) group.push(batch)
      else groups.set(key, [batch])
    }
    return <div data-testid="dl-change-feed" data-message-id={messageId} className="space-y-1.5 pt-1">
      {[...groups.values()].map((group) => group.length === 1
        ? <div key={group[0]!.id}>{renderCard(group[0]!)}</div>
        : <ChangeCardGroup key={`${messageId}:${group[0]!.episodeId}:${group[0]!.source}`} batches={group} renderCard={renderCard} />)}
    </div>
  }
  const sentPendingPrompt = useRef<AgentPromptRequest | string | null>(null)
  useEffect(() => {
    if (!pendingPrompt) {
      sentPendingPrompt.current = null
      return
    }
    if (modelBlocked || sentPendingPrompt.current === pendingPrompt) return
    sentPendingPrompt.current = pendingPrompt
    const request = typeof pendingPrompt === 'string' ? { text: pendingPrompt } : pendingPrompt
    // 结构化上下文按 `data-<key>` part 随消息发出:选区等保留隐性展示,
    // 有效资源引用显示为标签;全部进入请求体与落库的会话记录。
    const dataParts: UIMessage['parts'] = Object.entries(request.data ?? {}).map(([name, value]) => ({
      type: `data-${name}` as `data-${string}`,
      data: value,
    }))
    const resourceParts = [
      ...(request.resourceParts ?? []).flatMap((part) => {
        const parsed = parseDramaResourceRefPart(part)
        return parsed === null ? [] : [parsed]
      }),
      ...(request.references ?? []).flatMap((reference) => {
        const part = resourceRefFromProductionNode(reference)
        return part === null ? [] : [part]
      }),
    ].slice(0, 8)
    enqueueMessage({
      parts: [
        { type: 'text', text: request.text },
        ...dataParts,
        ...resourceParts,
        ...(request.textAfterResources ? [{ type: 'text' as const, text: request.textAfterResources }] : []),
      ],
      ...(request.files?.length ? { files: request.files.map((file) => ({ file })) } : {}),
      ...(request.references?.length ? { references: request.references } : {}),
    })
    clearSelectionContext()
    onPendingPromptSent?.()
  }, [enqueueMessage, modelBlocked, pendingPrompt, onPendingPromptSent])

  // 上传单个草稿:成功后替换为 ready DTO;失败保留 File 与 error 供重试复用。
  const postDraft = useCallback(
    async (sid: string, file: File, key: string) => {
      try {
        const { attachment } = await uploadAgentAttachment(agent, sid, file)
        setDrafts((prev) => prev.map((d) => (d.key === key ? { key, attachment, status: 'ready' as const } : d)))
        setKnownAttachments((prev) =>
          prev.some((existing) => existing.id === attachment.id) ? prev : [...prev, attachment],
        )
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

  const addedFile = useRef<File | undefined>(undefined)
  useEffect(() => {
    if (addedFile.current === draftFile) return
    addedFile.current = draftFile
    if (!draftFile) return
    void uploadFiles([draftFile])
    onDraftFileAdded?.(draftFile)
    textareaRef.current?.focus()
  }, [draftFile, onDraftFileAdded, uploadFiles])

  // 拖拽入站:输入框本身是投放目标,文件沿用回形针入口的 uploadFiles 流程。
  // dragenter/dragleave 会随子元素冒泡,用计数器避免在输入框内部移动时闪烁。
  const [dragActive, setDragActive] = useState(false)
  const dragDepth = useRef(0)
  const isFileDrag = (event: DragEvent<HTMLElement>) =>
    Array.from(event.dataTransfer.types).includes('Files')
  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event)) return
    event.preventDefault()
    dragDepth.current += 1
    setDragActive(true)
  }
  const handleDragLeave = () => {
    if (dragDepth.current === 0) return
    dragDepth.current -= 1
    if (dragDepth.current === 0) setDragActive(false)
  }
  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }
  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event)) return
    event.preventDefault()
    dragDepth.current = 0
    setDragActive(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length > 0) void uploadFiles(files)
  }
  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files)
    if (files.length > 0) {
      event.preventDefault()
      void uploadFiles(files)
      return
    }
    const text = event.clipboardData.getData('text/plain')
    if (!shouldConvertPastedText(text)) return
    event.preventDefault()
    setDrafts((prev) => {
      return [...prev, {
        key: crypto.randomUUID(),
        pastedText: pastedTextData(text),
        status: 'ready' as const,
      }]
    })
  }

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

  const showPastedText = useCallback((item: DraftAttachment) => {
    if (!item.pastedText) return
    setInput(item.pastedText.text)
    setDrafts((prev) => prev.filter((draft) => draft.key !== item.key))
    textareaRef.current?.focus()
  }, [])

  // uploading/error 草稿与删除中的附件都阻塞发送;文本为空时允许仅附件发送。
  const readyDrafts = drafts.filter((d) => d.status === 'ready' && (d.attachment || d.pastedText))
  const draftsBlocking = drafts.some((d) => d.status !== 'ready')
  const hasDraftContent = Boolean(input.trim() || readyDrafts.length)
  const sendDisabled = checkingSession || modelBlocked || draftsBlocking || deletingKeys.size > 0 || !hasDraftContent
  const showStopOnly = canStop && !hasDraftContent
  const sendLabel = t(activeTurnId && willQueue ? 'agent.chat.steer' : willQueue ? 'agent.chat.enqueue' : 'agent.chat.send')
  const send = useCallback(() => {
    const text = input.trim()
    const ready = drafts.filter((d) => d.status === 'ready' && d.attachment)
    const pasted = drafts.flatMap((d) => d.pastedText ? [d.pastedText] : [])
    if (sendDisabled) return
    const parts: UIMessage['parts'] = [
      ...(text ? [{ type: 'text' as const, text }] : []),
      ...(draftReference ? [draftReference] : []),
      // The pending card is not just decoration: it must travel with the user
      // turn so the transcript can render it after sending and the server can
      // resolve the anchored script range.
      ...(selectionContext
        ? [{ type: 'data-selection' as const, data: selectionContext }]
        : []),
      ...pasted.map((data) => ({ type: 'data-pasted-text' as const, data })),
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
    if (draftReference) onClearDraftReference?.()
    enqueueMessage({ parts })
    textareaRef.current?.focus()
  }, [input, drafts, sendDisabled, draftReference, onClearDraftReference, selectionContext, enqueueMessage])

  // ChatGPT 式再编辑重发:截断该消息之后的全部分支,替换文本后重跑;
  // 服务端在本轮完成后保存新分支。非文本 parts(file 等)
  // 原样保留,仅附件消息编辑后仍是仅附件。
  const editMessage = useCallback(
    (messageId: string, text: string) => {
      if (busy || modelBlocked) return
      const index = chat.messages.findIndex((m) => m.id === messageId)
      const target = index >= 0 ? chat.messages[index] : undefined
      const tail = chat.messages.at(-1)
      if (!tail || !target || target.role !== 'user') return
      const preserved = target.parts.filter((p) => p.type !== 'text')
      const message: UIMessage = {
        ...target, metadata: { editId: createId('message') }, parts: [{ type: 'text', text }, ...preserved],
      }
      pendingEdit.current = { message, previousTailId: tail.id }
      setStoppedUserId(undefined)
      chat.setMessages([...chat.messages.slice(0, index), message])
      void chat.regenerate({ body: { continueAfterMessageId: tail.id } })
    },
    [busy, modelBlocked, chat],
  )

  // 文本输入固定在附件/发送按钮上方,随内容自动长高,封顶 6 行。
  useEffect(() => {
    if (draftReference) textareaRef.current?.focus()
  }, [draftReference])
  useLayoutEffect(() => {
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
      <Activity mode={open ? 'visible' : 'hidden'}>
        <TranscriptContent open={open}>
          <MessageList
            messages={displayedMessages}
            attachments={knownAttachments}
            status={loadingContinuation ? 'submitted' : backgroundRunning ? 'streaming'
              : canContinue ? stopped ? 'stopped' : 'error' : chat.status}
            errorMessage={chat.error
              ? t(chatErrorKey(chat.error.message))
              : modelInterruption ? t(chatErrorKey(modelInterruption)) : turnStatus ? t('agent.chat.turnInterrupted') : undefined}
            taskInterruptions={taskInterruptions}
            {...(!busy && !modelBlocked && { onEditMessage: editMessage })}
            {...(canContinue && !modelBlocked && { onContinueTurn: () => void continueTurn() })}
            onResourceNavigate={onResourceNavigate}
            onContinueBudget={continueAfterBudget}
            renderAfterMessage={(message) => {
              const batches = changeFeeds.byMessageId.get(message.id)
              const queued = queuedMessages.find((item) => item.id === message.id)
              return <>
                {batches && renderChangeFeed(batches, message.id)}
                {queued && (
                  <div className="flex justify-end gap-2">
                    {queueNeedsResume && queued.id === nextQueued?.id && (
                      <Button type="button" variant="ghost" size="xs" onClick={() => void sendQueuedMessage(queued)}>
                        {t('common.retry')}
                      </Button>
                    )}
                    <Button type="button" variant="ghost" size="xs" aria-label={t('agent.chat.cancelQueuedMessage', { message: queued.parts.find((part) => part.type === 'text')?.text || queued.files?.[0]?.file.name || t('agent.chat.attachmentFallback') })} disabled={sendingQueueId === queued.id} onClick={() => removeQueuedMessage(queued)}>
                      {t('common.cancel')}
                    </Button>
                  </div>
                )}
              </>
            }}
            afterMessages={
              changeFeeds.tail.length > 0 ? renderChangeFeed(changeFeeds.tail) : undefined
            }
          />
        </TranscriptContent>
      </Activity>
      {/* Beautiful UI Prompt Bar:输入区在上,附件/发送控制行在下。 */}
      <div className="p-2">
        {todoList?.some(({ status }) => status !== 'completed') && (
          <TodoListCard
            todos={todoList}
            streaming={running}
            className="mb-2"
          />
        )}
        <div
          data-testid="pi-composer"
          data-dragging={dragActive ? 'true' : undefined}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          className={cn(
            'relative isolate flex flex-col gap-1.5 overflow-hidden rounded-[14px] border border-border bg-card p-1.5 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-14px_rgba(0,0,0,0.18)] transition-[border-color,box-shadow] duration-150 focus-within:border-ring/50',
            dragActive && 'border-ring ring-2 ring-ring/20',
          )}
        >
          {busy && pdfProgress && !scriptTaskRunning && (
            <p role="status" className="px-1.5 pt-1 text-xs text-muted-foreground">
              {pdfProgress.stage === 'reading' ? t('agent.attachment.pdfReading') : t('agent.attachment.pdfRecognizing', {
                pages: pdfProgress.firstPage === pdfProgress.lastPage
                  ? String(pdfProgress.firstPage)
                  : `${pdfProgress.firstPage}–${pdfProgress.lastPage}`,
                total: pdfProgress.totalPages,
              })}
            </p>
          )}
          {(draftReference || selectionContext !== null || drafts.length > 0) && (
            <AttachmentChips items={drafts} onRemove={removeDraft} onRetry={retryDraft} onShowPastedText={showPastedText}>
              {draftReference && (
                <div className="flex h-7 items-center gap-0.5 rounded-md bg-muted/70 px-0.5">
                  <DramaResourceTagGroup messageId="draft" parts={[draftReference]} onNavigate={onResourceNavigate} />
                  <button
                    type="button"
                    aria-label={t('agent.attachment.remove', { name: draftReference.data.ref.snapshot.label })}
                    onClick={() => {
                      onClearDraftReference?.()
                      textareaRef.current?.focus()
                    }}
                    className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              )}
              {selectionContext !== null && (
                <SelectionCard
                  selection={selectionContext}
                  variant="pending"
                  onSelect={requestSelectionRange}
                  onRemove={clearSelectionContext}
                />
              )}
            </AttachmentChips>
          )}
          <div className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-end gap-x-1 gap-y-1.5">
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
              className="col-start-1 row-start-2 flex size-7 items-center justify-center justify-self-start rounded-lg text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-muted hover:text-foreground active:scale-[0.94]"
            >
              <Plus className="size-4" />
            </button>
            {providerCatalog && (
              <Select
                value={modelValue}
                disabled={busy || modelSaving}
                onValueChange={(value) => {
                  for (const { id, capabilities } of providerCatalog.providers) {
                    const model = capabilities.models.find((model) => modelOptionValue(id, model) === value)
                    if (model) {
                      chooseModel(id === defaultProvider?.id && model === defaultModel ? null : { provider: id, model })
                      return
                    }
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={t('agent.chat.chooseModel')}
                  aria-invalid={!!modelSelection && modelValue === null}
                  title={modelLabel}
                  className="col-start-2 row-start-2 max-w-full min-w-0 justify-self-start border-transparent bg-transparent px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground dark:bg-transparent"
                >
                  <span className="min-w-0 truncate">{modelLabel}</span>
                </SelectTrigger>
                <SelectContent side="top" align="start" alignItemWithTrigger={false} className="w-max max-w-[min(20rem,var(--available-width))]">
                  {providerCatalog.providers.filter(({ capabilities }) => capabilities.models.length).map(({ id, label, capabilities }) => (
                    <SelectGroup key={id}>
                      <SelectLabel className="truncate">{label ?? id}</SelectLabel>
                      {capabilities.models.map((model) => (
                        <SelectItem key={model} value={modelOptionValue(id, model)}>
                          <span className="truncate" title={model}>{model}</span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            )}
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  send()
                }
              }}
              rows={1}
              aria-label={t('agent.chat.placeholder')}
              placeholder={t('agent.chat.placeholder')}
              className="col-span-full col-start-1 row-start-1 min-h-7 min-w-0 resize-none bg-transparent px-1.5 py-[5px] text-[13px] leading-[18px] text-foreground outline-none [overflow-wrap:anywhere] placeholder:text-muted-foreground/50"
            />
            <div className="col-start-3 row-start-2 flex gap-1">
              {canStop && (
                <button
                  type="button"
                  data-testid={showStopOnly ? 'pi-send' : undefined}
                  aria-label={t('agent.chat.stop')}
                  title={t('agent.chat.stop')}
                  disabled={stopping}
                  onClick={() => void stop()}
                  className={cn(
                    'flex size-7 items-center justify-center rounded-lg disabled:opacity-50',
                    showStopOnly ? 'bg-accent-action text-accent-on-action' : 'text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground',
                  )}
                >
                  <Square aria-hidden="true" className="size-4" weight="fill" />
                </button>
              )}
              {!showStopOnly && (
                <button
                  type="button"
                  data-testid="pi-send"
                  aria-label={sendLabel}
                  title={sendLabel}
                  aria-busy={checkingSession}
                  disabled={sendDisabled}
                  onClick={send}
                  className="flex size-7 items-center justify-center rounded-lg bg-foreground text-background transition-[background-color,color,transform] duration-200 enabled:bg-accent-action enabled:text-accent-on-action enabled:active:scale-[0.94] disabled:bg-muted disabled:text-muted-foreground"
                >
                  {willQueue ? <ListPlus aria-hidden="true" className="size-4" /> : <ArrowUp aria-hidden="true" className="size-4" />}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
