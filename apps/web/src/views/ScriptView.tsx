import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { CardsThree, Check, FilmSlate as Clapperboard, FilmScript, ClipboardText as ClipboardPen, Info, CircleNotch as LoaderCircle, Play, ArrowsClockwise as RefreshCw, Scroll as ScrollText, ShareNetwork as Share2, TreeStructure, ArrowUUpLeft as Undo2, X } from '@phosphor-icons/react'
import { toast } from 'sonner'
import {
  ScriptEditor,
  ScriptOutline,
  SelectionActionBar,
  locateScene,
  measureSelectionRect,
  registerScriptComponents,
  selectBlockRanges,
  useScriptProjection,
} from '@dreamloom/script-react'
import type {
  BlockChangeSet,
  SelectionActionBarComponent,
  SelectionSnapshot,
  SelectionTone,
} from '@dreamloom/script-react'
import {
  bucketStart,
  bucketWidthMs,
  exportDramaSnapshot,
  setPreferredFormat,
  updateBlockTextRange,
} from '@dreamloom/script-core'
import type { BlockId, DramaMedium, EpisodeId, SceneId, ScriptBlockLocation, ScriptFormat } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { IconSwap } from '@/components/ui/icon-swap'
import { SegmentedTabs } from '@/components/SegmentedTabs'
import { cn } from '@/lib/utils'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { useTranslation } from '../i18n/index.js'
import { EpisodeSwitcher } from '../components/EpisodeSwitcher.js'
import { ScriptHistoryPanel } from '../components/ScriptHistoryPanel.js'
import { ScriptInfoPanel } from '../components/ScriptInfoPanel.js'
import { ScriptPlaytestPanel } from '../components/ScriptPlaytestPanel.js'
import {
  useHistoricalPreview,
  useHistoryBatches,
  useHistoryScale,
} from '../agent/history/useHistory.js'
import {
  clearDiffRequest,
  setActiveDiffBatch,
  useDiffRequest,
} from '../agent/history/diff-request.js'
import { loadBatchChanges } from '../agent/history/useBatchChanges.js'
import {
  normalizeRewriteFragment,
  requestRewrite,
  spliceSelection,
} from '../agent/history/rewrite-client.js'
import type { RewriteAction } from '../agent/history/rewrite-client.js'
import { requestAgentPrompt } from '../agent/prompt-request.js'
import { clearSelectionContext, publishSelectionContext } from '../agent/selection-context.js'
import { buildSelectionPrompt } from '../agent/selection-prompt.js'
import { SelectionPromptComposer } from './SelectionPromptComposer.js'
import { clearSelectionRequest, useSelectionRequest } from './selection-request.js'
import type { SelectionRequestTarget } from './selection-request.js'
import { buildRewriteContext } from './script-rewrite-context.js'
import { useScriptPlaytest } from './useScriptPlaytest.js'
import { StoryboardPage } from './StoryboardPage.js'
import { InteractiveProjectView } from './InteractiveProjectView.js'
import { InteractiveOutlineView } from '../interactive/InteractiveOutlineView.js'
import { InteractiveStoryboardView } from '../interactive/InteractiveStoryboardView.js'
import { SeriesOutlineView } from './SeriesOutlineView.js'
import { FilmBlueprintView } from './FilmBlueprintView.js'
import { deleteEpisodeOutline } from '../outline/api.js'
import { setWritingEntry } from '../dramas/api.js'

/** 写作/分镜子导航;label 经 t() 取值,跟随界面语言。 */
function useSubNav(medium: DramaMedium) {
  const { t } = useTranslation()
  const structure = medium === 'film'
    ? { key: 'blueprint' as const, label: t('script.view.blueprint'), icon: FilmScript }
    : { key: 'outline' as const, label: t('script.view.outline'), icon: TreeStructure }
  return [
    structure,
    { key: 'script', label: t('script.view.script'), icon: ScrollText },
    { key: 'storyboard', label: t('script.view.storyboard'), icon: Clapperboard },
  ] as const
}

type ScriptPanelTab = 'info' | 'notes' | 'history' | 'playtest'

/** 每个 tab 的图标;展开时统一切成 X。 */
const PANEL_TAB_ICON: Record<ScriptPanelTab, ReactNode> = {
  info: <Info />,
  notes: <ClipboardPen />,
  history: <CardsThree />,
  playtest: <Play />,
}

/** Notion-like diff swatches used by the historical version preview. */
function DiffLegend() {
  const { t } = useTranslation()
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[11px]">
      <span className="inline-flex h-5 items-center gap-1.5 rounded-md border border-sky-600/10 bg-[#ecf2fb] px-1.5 font-medium text-[#4481d7] dark:border-sky-300/15 dark:bg-sky-400/15 dark:text-sky-300">
        <span aria-hidden className="size-1.5 rounded-full bg-[#4481d7]" />
        {t('script.diff.added')}
      </span>
      <span className="inline-flex h-5 items-center gap-1.5 rounded-md border border-border bg-muted/45 px-1.5 font-medium text-muted-foreground">
        <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground/60" />
        <span className="line-through">{t('script.diff.removed')}</span>
      </span>
    </span>
  )
}

type RewritePhase = 'streaming' | 'review'

/** Selections whose text can be replaced verbatim in one block. */
function supportsRangeRewrite(snapshot: SelectionSnapshot): boolean {
  return (
    !snapshot.crossBlock &&
    snapshot.blockType !== 'sceneHeading' &&
    snapshot.blockType !== 'characterCue' &&
    snapshot.blockType !== 'transition'
  )
}

type PendingRewrite = {
  requestId: number
  snapshot: SelectionSnapshot
  blockText: string
  generated: string
  instruction: string
  phase: RewritePhase
}

/**
 * Streaming keeps the editor read-only without decorating the old text yet:
 * there is no proposal to compare until the model has finished returning one.
 */
const STREAMING_PROPOSAL_DIFF = {
  changes: [] as BlockChangeSet[],
  onExit: () => {},
  dismissible: false,
  mode: 'proposal' as const,
}

const REWRITE_GATE_MAX_WIDTH = 520
const REWRITE_GATE_GAP = 12
const REWRITE_GATE_MARGIN = 8

/**
 * Notion-style change confirmation: one quiet rounded card, a circular state
 * icon, a single message and icon-only undo/confirm controls. Streaming and
 * review keep the same shape, so the hand-off does not move the layout.
 */
function RewriteGate({
  phase,
  onCancel,
  onDiscard,
  onApply,
}: {
  phase: RewritePhase
  onCancel: () => void
  onDiscard: () => void
  onApply: () => void
}) {
  const { t } = useTranslation()
  const streaming = phase === 'streaming'
  return (
    <div
      data-testid="dl-rewrite-gate"
      data-phase={phase}
      className="dl-change-bar dl-rewrite-gate"
      role="status"
      aria-live="polite"
      aria-busy={streaming || undefined}
    >
      <span aria-hidden className="dl-change-icon">
        {streaming ? <LoaderCircle className="size-4" /> : <RefreshCw className="size-4" />}
      </span>
      <div className="dl-change-copy">
        <p className="dl-change-title">
          {streaming ? t('script.ai.processing') : t('script.ai.review')}
        </p>
        <p className="dl-change-hint">
          {streaming ? t('script.ai.processingHint') : t('script.ai.reviewHint')}
        </p>
      </div>
      <div className="dl-change-actions">
        {streaming ? (
          <button
            type="button"
            data-testid="dl-rewrite-cancel"
            className="dl-change-action dl-change-action-undo"
            aria-label={t('script.ai.cancel')}
            title={t('script.ai.cancel')}
            onClick={onCancel}
          >
            <X />
          </button>
        ) : (
          <>
            <button
              type="button"
              data-testid="dl-rewrite-discard"
              className="dl-change-action dl-change-action-undo"
              aria-label={t('script.ai.discard')}
              title={t('script.ai.discard')}
              onClick={onDiscard}
            >
              <Undo2 />
            </button>
            <button
              type="button"
              data-testid="dl-rewrite-apply"
              className="dl-change-action dl-change-action-apply"
              aria-label={t('script.ai.apply')}
              title={t('script.ai.apply')}
              onClick={onApply}
            >
              <Check />
            </button>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * The writing view: a scene-outline sidebar, the embedded script editor (or
 * the storyboard pages), and the right info panel (view-mode switch, format
 * switch, stats, and share/info/notes/history tabs — script sub-view only.
 * Runtime data comes from AppRuntimeContext; the editor and storyboard sub-view
 * are route-driven beneath the selected drama path.
 *
 * The history tab swaps the middle pane for a read-only rebuild of the episode
 * as it stood at the selected bucket (`lease={null}` keeps `ScriptEditor`
 * read-only); reverting is not part of this tab.
 */
export function ScriptView() {
  const { session, medium } = useAppRuntime()
  const { route } = useHashRoute()
  if (medium === 'interactive' && session.getInteractiveProject()) {
    if (route.name === 'outline') return <InteractiveOutlineView returnFlowId={route.flowId} />
    if (route.name === 'storyboard') {
      return <InteractiveStoryboardView nodeRef={route.nodeRef} flowId={route.flowId} sceneId={route.sceneId} tab={route.tab} />
    }
    return <InteractiveProjectView key={session.dramaId} />
  }
  return <LegacyScriptView />
}

function LegacyScriptView() {
  const { session, entityStore, agent, history, medium = 'series' } = useAppRuntime()
  const { route, navigate } = useHashRoute()
  const { t, i18n } = useTranslation()
  const interactive = medium === 'interactive'
  const subNav = useSubNav(medium)
  const subView = !interactive && route.name === 'storyboard'
    ? 'storyboard'
    : !interactive && route.name === 'outline'
      ? 'outline'
      : !interactive && route.name === 'blueprint'
        ? 'blueprint'
        : 'script'
  useEffect(() => {
    if (!interactive || (route.name === 'script' && !route.episodeId)) return
    navigate({
      name: 'script',
      ...(route.name === 'script' && route.sceneId ? { sceneId: route.sceneId } : {}),
      ...(route.name === 'script' && route.view ? { view: route.view } : {}),
    })
  }, [interactive, route, navigate])
  const [format, setFormat] = useState<ScriptFormat>(() => session.getPreferredFormat())
  const [editor, setEditor] = useState<Editor | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<ScriptPanelTab>('info')
  const [playtestStarted, setPlaytestStarted] = useState(false)
  const [playtestGroup, setPlaytestGroup] = useState<{ session: typeof session; source: ScriptBlockLocation } | null>(null)
  const playtest = useScriptPlaytest(session, playtestStarted)
  const locateBlockRef = useRef<((source: ScriptBlockLocation) => void) | null>(null)
  const viewGroupInPlaytest = useCallback((source: ScriptBlockLocation) => {
    setPlaytestStarted(true)
    setPlaytestGroup({ session, source: { ...source } })
    setActiveTab('playtest')
    setPanelOpen(true)
  }, [session])
  const locatePlaytestSource = useCallback((source: ScriptBlockLocation) => {
    if (!session.getEpisodeIds().includes(source.episodeId)) return
    const matches = session.getEpisodeBlocks(source.episodeId).filter(({ blockId }) => blockId === source.blockId)
    if (matches.length === 1) locateBlockRef.current?.(source)
  }, [session])
  const [infoPanelSlot, setInfoPanelSlot] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setInfoPanelSlot(document.querySelector<HTMLElement>('[data-info-panel-slot]'))
  }, [])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setPanelOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  // 集列表跟随 session 变化(新建/删除集后重算回退)。
  const [episodeVersion, setEpisodeVersion] = useState(0)
  useEffect(() => session.subscribe(() => setEpisodeVersion((v) => v + 1)), [session])
  const episodeId = useMemo(() => {
    const ids = session.getEpisodeIds()
    const requested =
      !interactive && (route.name === 'script' || route.name === 'storyboard' || route.name === 'outline')
        ? route.episodeId
        : undefined
    return (requested && (ids as string[]).includes(requested)
      ? requested
      : ids[0]) as EpisodeId
    // episodeVersion invalidates the id list after episode create/delete.
  }, [session, route, episodeVersion, interactive])
  // ScriptEditor assigns editorRef.current inside an effect; a state-backed ref
  // turns that assignment into a re-render so the sidebar outline mounts once
  // the editor instance exists.
  const editorRef = useMemo(
    () => ({
      get current() {
        return editor
      },
      set current(value: Editor | null) {
        setEditor(value)
      },
    }),
    [editor],
  )
  const projection = useScriptProjection(session, entityStore, episodeId)
  const paged = route.name === 'script' && route.view === 'paged'
  // 场景锚点深链(#/dramas/<dramaId>/episodes/<episodeId>/<sceneId>):
  // 编辑器文档就绪后定位一次。hash 保留 sceneId 以便刷新/收藏;lastLocateKey
  // 防止投影每次更新都重新定位抢走滚动位置。
  const lastLocateKey = useRef<string | null>(null)
  const routeSceneId = route.name === 'script' ? route.sceneId : undefined
  useEffect(() => {
    if (!routeSceneId || !editor) return
    const key = `${episodeId}:${routeSceneId}`
    if (lastLocateKey.current === key) return
    const tryLocate = () => {
      if (lastLocateKey.current === key) return
      if (locateScene(editor, routeSceneId as SceneId)) lastLocateKey.current = key
    }
    tryLocate()
    if (lastLocateKey.current === key) return
    // 编辑器文档异步载入(挂载时可能只是空场骨架):定位失败则挂在编辑器
    // 事务上重试,直到该场进入文档。
    editor.on('update', tryLocate)
    return () => {
      editor.off('update', tryLocate)
    }
  }, [editor, episodeId, routeSceneId])
  // ---- 选区卡片 →活编辑器里选中那段范围 ----
  // 卡片长在全局聊天面板里,与这个视图没有父子关系,请求经模块级 store 传进来。
  // 请求必须活到跨集导航落地(点卡片本身就会触发换集),所以由这里消费而不是
  // 点击时清:选中成功、或确定做不到之后才清,同一张卡片不会触发第二次。
  const selectionRequest = useSelectionRequest()
  const selectionNavTarget = useRef<SelectionRequestTarget | null>(null)
  useEffect(() => {
    if (!selectionRequest) return
    const target = selectionRequest
    if (target.anchors.length === 0) {
      clearSelectionRequest()
      return
    }
    if (target.episodeId !== episodeId) {
      // 目标集已经不存在(卡片来自被删掉的集):没有能落地的文档,直接放手。
      if (interactive || !(session.getEpisodeIds() as string[]).includes(target.episodeId)) {
        clearSelectionRequest()
        return
      }
      // 换集后编辑器会重建:请求留到新 editor 就位的那次 effect 再消费。
      if (selectionNavTarget.current !== target) {
        selectionNavTarget.current = target
        navigate({
          name: 'script',
          episodeId: target.episodeId,
          ...(route.name === 'script' && route.view === 'paged' ? { view: 'paged' as const } : {}),
        })
      }
      return
    }
    // 卡片也可能是在分镜子视图里点的:选区只存在于剧本编辑器,先回写作视图,
    // 请求留着等编辑器重新挂载后再消费。
    if (route.name !== 'script') {
      navigate({ name: 'script', ...(interactive ? {} : { episodeId: target.episodeId }) })
      return
    }
    if (!editor) return
    let settled = false
    const settle = () => {
      if (settled) return
      settled = true
      selectionNavTarget.current = null
      clearSelectionRequest()
    }
    if (selectBlockRanges(editor, target.anchors)) {
      settle()
      return
    }
    // 刚换集/首次挂载时文档可能晚一拍才进编辑器:挂在编辑器事务上再试一次,
    // 再失败也放手 —— 一张过期卡片不该一直把选区往这里拉。
    const retry = () => {
      editor.off('update', retry)
      if (!settled) selectBlockRanges(editor, target.anchors)
      settle()
    }
    editor.on('update', retry)
    return () => {
      settled = true
      editor.off('update', retry)
    }
  }, [selectionRequest, editor, episodeId, route, navigate, session, interactive])

  // 字数: plain text-length sum over the episode blocks. Piggybacks on the
  // projection memo so it recomputes whenever the session changes.
  const charCount = useMemo(() => {
    const episode = exportDramaSnapshot(session).episodes[episodeId]
    if (!episode) return 0
    return episode.blocks.reduce((sum, block) => sum + block.text.length, 0)
  }, [session, projection])
  // 分镜数:剧本侧 storyboard shot 总量。Piggybacks on the projection memo
  // 同上——projection 在 session 任意变化时重建,计数随之刷新。
  const shotCount = useMemo(() => session.getShotsByEpisode(episodeId).length, [session, projection])

  // ---- 历史 tab:桶列表 + 中间区只读预览 ----
  const historyOpen = activeTab === 'history'
  const [historyScale, setHistoryScale] = useHistoryScale()
  // The selected row carries both edges: the preview renders the version at
  // `end` and the diff describes how it differs from the version at `start`.
  const [selectedBucket, setSelectedBucket] = useState<{ start: number; end: number } | null>(null)
  // 文档一变(本地写入/远端同步)就重拉批次;只在历史 tab 内拉,免得编辑时每次
  // Loro 提交都打一次 /history/batches。
  const [historyVersion, setHistoryVersion] = useState(0)
  useEffect(() => session.subscribe(() => setHistoryVersion((version) => version + 1)), [session])
  // 文档的订阅只在写入那一刻触发,批次却由 recorder 的空闲定时器事后发出(最后一次编辑
  // 之后 2s):只跟 session 的话,最后一批永远不会出现在列表里。
  useEffect(() => {
    if (!history) return
    return history.subscribe(() => setHistoryVersion((version) => version + 1))
  }, [history])
  // 换集后,旧的桶起点不再对应任何版本。
  useEffect(() => setSelectedBucket(null), [episodeId])
  const historyBatches = useHistoryBatches({
    agent: agent ?? null,
    dramaId: session.dramaId,
    episodeId: historyOpen ? episodeId : null,
    version: historyVersion,
  })
  const historyPreview = useHistoricalPreview({
    agent: agent ?? null,
    dramaId: session.dramaId,
    episodeId,
    session,
    from: historyOpen ? (selectedBucket?.start ?? null) : null,
    to: historyOpen ? (selectedBucket?.end ?? null) : null,
  })
  const closeHistory = () => {
    setActiveTab('info')
    setSelectedBucket(null)
  }
  // 收起右栏必须退出历史模式:否则中间区还停在只读预览,而历史开关自称已收起、
  // aside 也 inert 了,键盘/读屏用户无从知道还停在历史里。
  useEffect(() => {
    if (panelOpen || activeTab !== 'history') return
    setActiveTab('info')
    setSelectedBucket(null)
  }, [panelOpen, activeTab])
  // 中间区只渲染当前选中的那一版:未选桶时沿用实时文档;选了桶但重建还没成功
  // (加载中/失败)时不回落到实时文档,否则用户会把自己现在的稿子当成历史版本,
  // 结构化节点还能经实时 session 写回。
  const previewDocument = selectedBucket === null ? session : historyPreview.previewSession
  // History previews are already read-only (`lease={null}`); keep the diff on
  // screen while the user scrolls instead of dismissing it on the first press.
  const historyDiff = useMemo(
    () =>
      selectedBucket !== null && historyPreview.changes.length > 0
        ? {
            changes: historyPreview.changes,
            onExit: () => {},
            dismissible: false,
          }
        : undefined,
    [selectedBucket, historyPreview.changes],
  )

  // ---- 信息流变更卡 →diff 模式 ----
  // 变更卡长在全局聊天面板里,与这个视图没有父子关系,请求经模块级 store 传进来。
  // 请求在加载完成后才清掉(不是一进 effect 就清):清空本身会重跑 effect,提前清
  // 会把正在飞的加载当旧请求丢弃。
  const diffRequest = useDiffRequest()
  const [changeDiff, setChangeDiff] = useState<{
    changes: BlockChangeSet[]
    onExit: () => void
  } | null>(null)
  const exitChangeDiff = useCallback(() => {
    setChangeDiff(null)
    setActiveDiffBatch(null)
  }, [])
  useEffect(() => {
    if (!diffRequest) return
    if (diffRequest.action === 'hide') {
      exitChangeDiff()
      clearDiffRequest(diffRequest)
      return
    }
    // A newly opened review supersedes any inline diff already on screen.
    setChangeDiff(null)
    setActiveDiffBatch(null)
    // 没有 agent 就拉不到批次事件。请求必须在这里清掉:否则它一直挂着,
    // 下次挂载(即使那会儿 agent 已在)会突然进入一个没人要求的 diff 模式。
    if (!agent) {
      clearDiffRequest(diffRequest)
      return
    }
    let cancelled = false
    loadBatchChanges({ agent, dramaId: session.dramaId, batchId: diffRequest.batchId, session })
      .then(({ changes, stale }) => {
        if (cancelled) return
        // 历史 tab 占着中间区时先退出:diff 只能落在活编辑器上。
        setActiveTab('info')
        setSelectedBucket(null)
        setChangeDiff({ changes, onExit: exitChangeDiff })
        setActiveDiffBatch(diffRequest.batchId)
        // 装饰插件会静默跳过此后被改过的块:不说明的话看起来就像「这批没改东西」。
        if (stale) toast.info(t('agent.change.stale'))
        clearDiffRequest(diffRequest)
      })
      .catch(() => {
        if (cancelled) return
        toast.error(t('agent.change.loadFailed'))
        clearDiffRequest(diffRequest)
      })
    return () => {
      cancelled = true
    }
  }, [diffRequest, agent, session, t, exitChangeDiff])
  // 换集后这一批的块 ID 已不在文档里:直接退出 diff,不留一排无处安放的装饰。
  useEffect(() => {
    exitChangeDiff()
  }, [episodeId, exitChangeDiff])
  useEffect(() => () => setActiveDiffBatch(null), [])

  // ---- 选区快捷改写:浮条预设动作 → 流式 proposal diff → 审批 → 一次落地 ----
  // 流式期间正文与撤销历史一个字都不动。生成完成后 diff 留在编辑器里等待
  // 审批,只有「应用改写」才会发起一次 updateBlockText 并开启 history turn。
  const previewBuffer = useRef('')
  const abortRef = useRef<AbortController | null>(null)
  const rewriteSequence = useRef(0)
  const commitLock = useRef(false)
  const [pendingRewrite, setPendingRewrite] = useState<PendingRewrite | null>(null)
  const [rewriteGateBox, setRewriteGateBox] = useState<{
    top: number
    left: number
    width: number
  } | null>(null)
  const rewriteGateRef = useRef<HTMLDivElement | null>(null)
  const rewriteSnapshot = pendingRewrite?.snapshot
  const rewritePhase = pendingRewrite?.phase
  useLayoutEffect(() => {
    if (!rewriteSnapshot) {
      setRewriteGateBox(null)
      return
    }
    const measure = () => {
      const editor = editorRef.current
      const paper = editor?.view.dom.closest<HTMLElement>('.dl-paper') ?? null
      const paperRect = paper?.getBoundingClientRect()
      const selectionRect = (editor && measureSelectionRect(editor.view)) ?? rewriteSnapshot.rect
      const viewportWidth = window.innerWidth || 1024
      const paperWidth =
        paperRect && Number.isFinite(paperRect.width) && paperRect.width > 0
          ? paperRect.width
          : null
      const width = Math.max(
        1,
        Math.min(
          REWRITE_GATE_MAX_WIDTH,
          viewportWidth - REWRITE_GATE_MARGIN * 2,
          paperWidth === null ? Number.POSITIVE_INFINITY : paperWidth - REWRITE_GATE_MARGIN * 2,
        ),
      )
      const hasPaper =
        paperRect !== undefined &&
        Number.isFinite(paperRect.left) &&
        Number.isFinite(paperRect.right) &&
        paperWidth !== null
      // The card tracks the selection vertically, but stays centered on the
      // paper horizontally so it reads as part of the document rather than as
      // an edge-anchored selection popover.
      const left = hasPaper
        ? paperRect.left + (paperWidth - width) / 2
        : viewportWidth / 2 - width / 2
      const gateHeight = rewriteGateRef.current?.offsetHeight || 64
      const top = Math.max(
        REWRITE_GATE_MARGIN,
        selectionRect.top - gateHeight - REWRITE_GATE_GAP,
      )

      setRewriteGateBox((current) =>
        current &&
        Math.abs(current.top - top) < 0.5 &&
        Math.abs(current.left - left) < 0.5 &&
        Math.abs(current.width - width) < 0.5
          ? current
          : { top, left, width },
      )
    }
    measure()
    window.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => measure())
    const paper = editorRef.current?.view.dom.closest<HTMLElement>('.dl-paper') ?? null
    if (paper) observer?.observe(paper)
    if (rewriteGateRef.current) observer?.observe(rewriteGateRef.current)
    return () => {
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [editorRef, rewritePhase, rewriteSnapshot])
  // 「用 AI 编辑…」的指令输入框快照(空表示没开)。浮条先关闭,再在它的位置
  // 打开输入框;提交后统一交给 PI 对话,由 agent 在当前选区范围内改写。
  const [customEdit, setCustomEdit] = useState<SelectionSnapshot | null>(null)

  const discardPendingRewrite = useCallback(() => {
    // Bumping the sequence invalidates any transport that ignores its abort and
    // would otherwise hand one more chunk to the next rewrite.
    rewriteSequence.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    previewBuffer.current = ''
    setPendingRewrite(null)
  }, [])

  /**
   * Stream one quick rewrite into a proposal. The generated fragment replaces
   * `[from, to)` of the block's RAW text (the offsets the snapshot reports),
   * never the display text: a block's `text` excludes mention atoms, and
   * expanding those would shift every offset. Nothing is written until the
   * user approves the proposal.
   */
  const runQuickRewrite = useCallback(
    async (
      snapshot: SelectionSnapshot,
      action: Exclude<RewriteAction, 'custom'>,
      tone?: SelectionTone,
    ) => {
      const editor = editorRef.current
      if (!editor || !agent || !supportsRangeRewrite(snapshot)) return
      const block = session
        .getEpisodeBlocks(episodeId)
        .find((node) => node.blockId === snapshot.blockId)
      // Structured blocks carry their visible text as formatted chrome over
      // structured data; `updateBlockText` refuses them (and the bar only offers
      // quick actions on prose blocks), so there is nothing to stream into.
      if (
        !block ||
        block.type === 'sceneHeading' ||
        block.type === 'characterCue' ||
        block.type === 'transition'
      ) {
        return
      }
      const blockText = block.text
      const instruction = tone ? t(`script.ai.tone.${tone}`) : t(`script.ai.${action}`)
      const prefix = blockText.slice(0, snapshot.from)
      const suffix = blockText.slice(snapshot.to)

      // A new action supersedes the one in flight: one proposal at a time.
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      previewBuffer.current = ''
      const requestId = (rewriteSequence.current += 1)
      exitChangeDiff()
      setPendingRewrite({
        requestId,
        snapshot,
        blockText,
        generated: '',
        instruction,
        phase: 'streaming',
      })

      // `update` fires for any change to the document — not only edits inside the
      // target block — and covers session-side writes too (an agent's
      // `update_block`). Either way the captured base text and `snapshot.from/to`
      // may stop describing what is on screen, so stop instead of proposing a
      // rewrite of text that is gone.
      const abortOnEdit = ({ transaction }: { transaction: Transaction }) => {
        // Tiptap emits `update` when only editability changes; the proposal
        // itself flips the editor read-only, so watch actual document edits.
        if (!transaction.docChanged) return
        controller.abort()
        setPendingRewrite((current) => (current?.requestId === requestId ? null : current))
      }
      editor.on('transaction', abortOnEdit)
      const stopWatchingEdits = () => editor.off('transaction', abortOnEdit)
      let reviewReady = false

      try {
        for await (const chunk of requestRewrite({
          agent,
          dramaId: session.dramaId,
          action,
          instruction,
          locale: i18n.language,
          selection: {
            text: snapshot.text,
            blockType: snapshot.blockType,
            prefix,
            suffix,
          },
          context: buildRewriteContext({
            session,
            dictionary: entityStore,
            episodeId,
            blockId: snapshot.blockId,
          }),
          signal: controller.signal,
        })) {
          // A transport that ignores the abort still hands over buffered chunks.
          if (controller.signal.aborted) break
          if (editor.isDestroyed) {
            controller.abort()
            break
          }
          previewBuffer.current += chunk
          const generated = previewBuffer.current
          setPendingRewrite((current) =>
            current?.requestId === requestId ? { ...current, generated } : current,
          )
        }
        if (controller.signal.aborted) return
        const generated = normalizeRewriteFragment(previewBuffer.current, { prefix, suffix })
        if (generated === '') {
          toast.error(t('script.ai.failed'))
          return
        }
        stopWatchingEdits()
        reviewReady = true
        setPendingRewrite((current) =>
          current?.requestId === requestId
            ? { ...current, generated, phase: 'review' }
            : current,
        )
      } catch (error) {
        // An abort is the user's own doing (typing, Esc, a newer action): no toast.
        if (!controller.signal.aborted && (error as Error | null)?.name !== 'AbortError') {
          toast.error(t('script.ai.failed'))
        }
      } finally {
        stopWatchingEdits()
        if (abortRef.current === controller) {
          abortRef.current = null
          previewBuffer.current = ''
        }
        if (!reviewReady) {
          setPendingRewrite((current) => (current?.requestId === requestId ? null : current))
        }
      }
    },
    [agent, editorRef, entityStore, episodeId, exitChangeDiff, i18n.language, session, t],
  )

  const applyPendingRewrite = useCallback(async () => {
    const pending = pendingRewrite
    if (!pending || pending.phase !== 'review' || commitLock.current) return
    const currentText = session.getBlockText(pending.snapshot.blockId as BlockId)
    if (currentText !== pending.blockText) {
      toast.error(t('script.ai.stale'))
      setPendingRewrite(null)
      return
    }
    const generated = normalizeRewriteFragment(pending.generated, {
      prefix: pending.blockText.slice(0, pending.snapshot.from),
      suffix: pending.blockText.slice(pending.snapshot.to),
    })
    if (generated === '') {
      toast.error(t('script.ai.failed'))
      setPendingRewrite(null)
      return
    }
    const nextText = spliceSelection(
      pending.blockText,
      pending.snapshot.from,
      pending.snapshot.to,
      generated,
    )
    if (nextText === pending.blockText) {
      setPendingRewrite(null)
      return
    }

    commitLock.current = true
    // This commit is one history turn. Quick actions keep their inline diff and
    // are recorded for the history tab, but they do not create an Agent card.
    // Nothing was recorded before approval.
    history?.beginAgentTurn({
      source: 'quick-action',
      instruction: pending.instruction,
      toolName: 'script_rewrite',
    })
    try {
      const result = updateBlockTextRange(session, {
        blockId: pending.snapshot.blockId as BlockId,
        from: pending.snapshot.from,
        to: pending.snapshot.to,
        text: generated,
      })
      if (!result.ok) {
        toast.error(t('script.ai.failed'))
        return
      }
      setPendingRewrite(null)
      setChangeDiff({
        changes: [
          {
            blockId: pending.snapshot.blockId,
            kind: 'update',
            beforeText: pending.blockText,
            afterText: nextText,
          },
        ],
        onExit: exitChangeDiff,
      })
    } finally {
      commitLock.current = false
      await history?.endAgentTurn()
    }
  }, [exitChangeDiff, history, pendingRewrite, session, t])

  // Esc cancels the processing state or discards a review that has not been
  // approved. It never writes the proposal.
  useEffect(() => {
    if (!pendingRewrite) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      discardPendingRewrite()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [discardPendingRewrite, pendingRewrite])

  // A proposal is anchored to the live editor. Switching to the storyboard or
  // the history preview retires that surface; dropping the proposal is safer
  // than re-attaching it to an editor rebuilt from a different document.
  useEffect(() => {
    if (pendingRewrite && (subView !== 'script' || historyOpen)) {
      discardPendingRewrite()
    }
  }, [discardPendingRewrite, historyOpen, pendingRewrite, subView])

  // Leaving the episode (or the view) abandons the rewrite: the proposal and its
  // offsets belong to a document that is gone. An open composer for that
  // episode goes with it — its anchors no longer name anything on screen.
  useEffect(() => {
    setPendingRewrite(null)
    setCustomEdit(null)
    return () => {
      abortRef.current?.abort()
      abortRef.current = null
      previewBuffer.current = ''
      // 离开本集/本视图后编辑器里不再有选区:聊天面板的待发卡片也跟着撤。
      clearSelectionContext()
    }
  }, [episodeId])

  // The package's SelectionActionBarHost owns the snapshot and the close/refocus
  // behaviour; this wrapper is the dispatcher that turns an action id into a
  // rewrite request (the registry slot is the documented way to take it over).
  // 预设动作走脚本快改;`custom`(含 Cmd-J 与浮条内输入)统一交给 Agent。
  // 只有 Cmd-J 没带指令时才打开较大的输入框,提交后同样进入 Agent。
  const quickRewriteBar = useMemo<SelectionActionBarComponent>(
    () =>
      function QuickRewriteBar(props) {
        // 选区快照既服务浮动操作条,也是 PI 输入框内待发卡片的来源:
        // 打开指令框后操作条会把快照清空,但指令框仍代表这次选区,所以
        // 有 customEdit 时以它为准。
        const pending = customEdit ?? props.selection
        useEffect(() => {
          publishSelectionContext(
            pending
              ? {
                  episodeId,
                  blockType: pending.blockType,
                  preview: pending.text,
                  anchors: pending.anchors,
                }
              : null,
          )
        }, [episodeId, pending])
        // One surface at a time: the instruction box replaces the bar, and the
        // editor can still report the old selection while the box is open.
        if (customEdit) return null
        return (
          <SelectionActionBar
            {...props}
            onAction={(action, tone, instruction) => {
              const snapshot = props.selection
              // Close first: no bar should hang over the text (or the composer)
              // while the next step runs; focus stays where it was.
              props.onAction(action, tone)
              if (!snapshot) return
              if (action === 'custom') {
                const text = instruction?.trim()
                if (text) {
                  requestAgentPrompt(buildSelectionPrompt(snapshot, episodeId, text))
                } else {
                  setCustomEdit(snapshot)
                }
                return
              }
              void runQuickRewrite(snapshot, action, tone)
            }}
          />
        )
      },
    [customEdit, episodeId, runQuickRewrite],
  )
  useEffect(() => registerScriptComponents({ selectionActions: quickRewriteBar }), [quickRewriteBar])

  // The editor still holds `blockText` while a rewrite is pending. The
  // proposal diff therefore receives before/after text while the document is
  // on the "before" side. Until the stream finishes there is no proposal yet,
  // so keep the editor read-only with an empty diff rather than prematurely
  // striking through the user's selected text.
  const proposalDiff = useMemo(() => {
    if (!pendingRewrite) return undefined
    if (pendingRewrite.phase === 'streaming') return STREAMING_PROPOSAL_DIFF
    const nextText = spliceSelection(
      pendingRewrite.blockText,
      pendingRewrite.snapshot.from,
      pendingRewrite.snapshot.to,
      pendingRewrite.generated,
    )
    return {
      changes: [
        {
          blockId: pendingRewrite.snapshot.blockId,
          kind: 'update' as const,
          beforeText: pendingRewrite.blockText,
          afterText: nextText,
        },
      ],
      onExit: () => {},
      dismissible: false,
      mode: 'proposal' as const,
    }
  }, [pendingRewrite])

  const changeFormat = (next: ScriptFormat) => {
    setPreferredFormat(session, next)
    setFormat(next)
  }

  // 模式写入 hash route(刷新/深链保持);切模式保留场景锚点。
  const changePaged = (next: boolean) => {
    navigate({
      name: 'script',
      ...(interactive ? {} : { episodeId }),
      ...(route.name === 'script' && route.sceneId ? { sceneId: route.sceneId } : {}),
      ...(next ? { view: 'paged' as const } : {}),
    })
  }

  const panelContent =
    activeTab === 'info' ? (
      <ScriptInfoPanel
        format={format}
        onFormatChange={changeFormat}
        paged={paged}
        onPagedChange={changePaged}
        projection={projection}
        charCount={charCount}
        shotCount={shotCount}
      />
    ) : activeTab === 'notes' ? (
      <div className="min-h-0 flex-1 p-5" data-testid="script-notes-panel-content">
        <h2 className="text-sm font-medium">{t('script.view.notes')}</h2>
        <p className="mt-2 text-xs text-muted-foreground">{t('script.view.notesComing')}</p>
      </div>
    ) : activeTab === 'playtest' ? (
      <ScriptPlaytestPanel
        playtest={playtest}
        dictionary={entityStore}
        omittedText={session.getFormatConfig().omittedText}
        visible={panelOpen}
        groupRequest={playtestGroup?.session === session ? playtestGroup.source : null}
        onLocate={locatePlaytestSource}
      />
    ) : (
      <ScriptHistoryPanel
        batches={historyBatches.batches}
        scale={historyScale}
        title={session.getEpisodeTitle(episodeId) ?? ''}
        onScaleChange={(scale) => {
          setHistoryScale(scale)
          // Keep the selected moment, re-bucket it at the new scale: the row's
          // old end belongs to the previous aggregation and would diff a
          // partial window.
          setSelectedBucket((current) => {
            if (!current) return null
            const start = bucketStart(current.start, scale, new Date().getTimezoneOffset())
            return { start, end: start + bucketWidthMs(scale) }
          })
        }}
        selectedBucketStart={selectedBucket?.start ?? null}
        onSelectBucket={(start, end) => setSelectedBucket({ start, end })}
        incomplete={historyBatches.incomplete}
        loading={historyBatches.loading}
      />
    )

  const tabLabel = (kind: ScriptPanelTab) =>
    kind === 'info'
      ? t('script.view.info')
      : kind === 'notes'
        ? t('script.view.notes')
        : kind === 'playtest'
          ? t('script.playtest.title')
          : t('script.history.tab')

  const panelAction = (kind: ScriptPanelTab) => {
    const label = tabLabel(kind)
    const expanded = panelOpen && activeTab === kind
    const actionLabel = expanded ? t('script.view.closeLabel', { label }) : label
    return (
      <Button
        key={kind}
        type="button"
        size={kind === 'playtest' ? 'sm' : 'icon-sm'}
        variant="ghost"
        aria-label={actionLabel}
        aria-expanded={expanded}
        aria-controls="script-right-panel"
        title={actionLabel}
        data-testid={`script-right-action-${kind}`}
        onClick={() => {
          if (kind === 'playtest' && !expanded) {
            setPlaytestStarted(true)
            setPlaytestGroup(null)
          }
          setActiveTab(kind)
          setPanelOpen((open) => (activeTab === kind ? !open : true))
        }}
        className={cn(expanded && 'bg-muted text-foreground')}
      >
        <IconSwap
          state={expanded ? 'b' : 'a'}
          iconA={PANEL_TAB_ICON[kind]}
          iconB={<X />}
        />
        {kind === 'playtest' && label}
      </Button>
    )
  }

  const panelWidth = activeTab === 'playtest' ? 'w-[min(22rem,45vw)]' : 'w-70'
  const rightPanel: ReactNode = subView === 'script' ? (
    <div
      className={cn(
        'relative h-full shrink-0 transition-[width] ease-in-out motion-reduce:transition-none',
        panelOpen ? `${panelWidth} duration-400` : 'w-0 duration-350',
      )}
      data-testid="script-right-panel-shell"
    >
      <aside
        id="script-right-panel"
        aria-label={t('script.view.sidebar')}
        aria-hidden={!panelOpen}
        inert={!panelOpen}
        data-state={panelOpen ? 'open' : 'closed'}
        data-testid="script-right-panel"
        className={cn(
          'absolute inset-y-0 right-0 flex flex-col border-l border-border bg-sidebar pt-20 backdrop-blur-xl transition-transform motion-reduce:transition-none',
          panelWidth,
          panelOpen
            ? 'translate-x-0 duration-400 [transition-timing-function:cubic-bezier(0.22,1.18,0.36,1)]'
            : 'translate-x-full duration-350 ease-in-out',
        )}
      >
        {panelContent}
      </aside>
      <nav
        aria-label={t('script.view.quickActions')}
        className="absolute top-4 right-5 z-20 flex h-9 items-center gap-1 rounded-xl border border-border bg-sidebar p-1 shadow-sm backdrop-blur-md"
        data-testid="script-right-toolbar"
      >
        <div className="flex items-center">
          {/* 分享功能尚未实现,先置灰不可点;开放后恢复 IconSwap 展开开关。 */}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            disabled
            aria-label={t('script.view.share')}
            title={t('script.view.shareComing')}
            data-testid="script-right-action-share"
          >
            <Share2 />
          </Button>
        </div>
        <div className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
        {panelAction('info')}
        {panelAction('notes')}
        {panelAction('history')}
        {panelAction('playtest')}
      </nav>
    </div>
  ) : null

  return (
    <div
      className="dl-script-view flex h-full"
      data-testid="script-view"
      data-playtest-open={(panelOpen && activeTab === 'playtest') || undefined}
    >
      <aside className="flex w-(--workspace-sidebar-width) shrink-0 flex-col border-r border-border bg-sidebar backdrop-blur-xl">
        {!interactive && <nav aria-label={t('script.view.writingMode')} className="shrink-0 px-2 pt-2" data-testid="script-subnav">
          <SegmentedTabs
            compact
            listClassName="w-full min-w-0"
            triggerClassName="font-normal"
            options={subNav}
            value={subView}
            onChange={(key) => {
              void setWritingEntry(
                session.dramaId,
                key === 'outline' ? 'outline' : key === 'blueprint' ? 'blueprint' : 'script',
              ).catch(() => {})
              navigate(
                key === 'storyboard'
                  ? { name: 'storyboard', episodeId, tab: 'board' }
                  : key === 'outline'
                    ? { name: 'outline', episodeId }
                    : key === 'blueprint'
                      ? { name: 'blueprint' }
                      : { name: 'script', episodeId },
              )
            }}
          />
        </nav>}
        {medium === 'series' ? (
          <EpisodeSwitcher
            episodeId={episodeId}
            target={subView === 'outline' ? 'outline' : 'script'}
            onEpisodeDeleted={(id) => {
              void deleteEpisodeOutline(session.dramaId, id).catch(() => {})
            }}
          />
        ) : medium === 'film' ? (
          <div className="border-b border-border px-3 py-3">
            <p className="text-xs font-medium tracking-[0.14em] text-muted-foreground uppercase">
              {t('script.view.filmScope')}
            </p>
            <p className="mt-1 text-sm">{t('script.view.filmScopeHint')}</p>
          </div>
        ) : null}
        {(subView === 'script' || subView === 'storyboard') && (
          <div className="flex min-h-0 flex-1 flex-col px-2 py-2" data-testid="script-outline-sidebar">
            <h2 className="px-0.5 pb-3 text-sm font-medium text-muted-foreground">{t('script.view.scenesHeading')}</h2>
            <div className="min-h-0 flex-1 overflow-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(editor || subView === 'storyboard') && (
                <ScriptOutline
                  session={session}
                  projection={projection}
                  editor={editor}
                  format={format}
                  {...(subView === 'storyboard'
                    ? {
                        // Outside the editor the outline mirrors the canvas: the
                        // current item is the canvas's open scene (none on the
                        // board/table), clicking a scene opens it in the canvas.
                        selectedSceneId:
                          route.name === 'storyboard' && route.tab === 'canvas'
                            ? ((route.sceneId ?? null) as SceneId | null)
                            : null,
                        onSelectScene: (sceneId: SceneId) =>
                          navigate({ name: 'storyboard', episodeId, tab: 'canvas', sceneId }),
                      }
                    : {})}
                />
              )}
            </div>
          </div>
        )}
        {subView === 'outline' && (
          <div className="flex min-h-0 flex-1 flex-col px-3 py-4 text-xs leading-5 text-muted-foreground">
            {t('outline.series.sidebarHint')}
          </div>
        )}
        {subView === 'blueprint' && (
          <div className="flex min-h-0 flex-1 flex-col px-3 py-4 text-xs leading-5 text-muted-foreground">
            {t('outline.film.sidebarHint')}
          </div>
        )}
      </aside>
      <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {subView === 'outline' ? (
          <SeriesOutlineView episodeId={episodeId} />
        ) : subView === 'blueprint' ? (
          <FilmBlueprintView medium={medium} />
        ) : subView === 'storyboard' ? (
          <StoryboardPage episodeId={episodeId} />
        ) : historyOpen ? (
          <div className="flex min-h-0 flex-1 flex-col" data-testid="script-history-preview">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-background/80 px-6 py-2 text-xs text-muted-foreground backdrop-blur">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium text-foreground">{t('script.history.title')}</span>
                {selectedBucket !== null && !historyPreview.loading && !historyPreview.error ? (
                  historyPreview.changes.length > 0 ? (
                    <>
                      <span
                        data-testid="script-history-diff-summary"
                        className="rounded-full bg-muted px-2 py-0.5 text-[11px]"
                      >
                        {t('script.history.preview.diffCount', {
                          count: historyPreview.changes.length,
                        })}
                      </span>
                      <DiffLegend />
                    </>
                  ) : (
                    <span data-testid="script-history-diff-none">
                      {t('script.history.preview.diffNone')}
                    </span>
                  )
                ) : null}
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                data-testid="script-history-preview-back"
                onClick={closeHistory}
              >
                {t('script.history.preview.back')}
              </Button>
            </div>
            {historyBatches.incomplete ? (
              <p
                data-testid="script-history-preview-incomplete"
                className="shrink-0 bg-amber-500/10 px-6 py-1 text-xs text-amber-700 dark:text-amber-400"
              >
                {t('script.history.incomplete')}
              </p>
            ) : null}
            <div className="min-h-0 flex-1 overflow-auto">
              <div className="px-6 py-16">
                {previewDocument ? (
                  /* lease={null} 是只读的唯一开关(useWriteLease);预览期间不写回。 */
                  <ScriptEditor
                    session={previewDocument}
                    episodeId={episodeId}
                    format={format}
                    paged={paged}
                    lease={null}
                    entityDictionary={entityStore}
                    editorRef={editorRef}
                    diff={historyDiff}
                  />
                ) : (
                  <p
                    data-testid={
                      historyPreview.error
                        ? 'script-history-preview-error'
                        : 'script-history-preview-loading'
                    }
                    className="text-sm text-muted-foreground"
                  >
                    {historyPreview.error
                      ? t('script.history.preview.failed')
                      : t('script.history.preview.loading')}
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <div className="min-h-0 flex-1 overflow-auto">
              {pendingRewrite ? (
                <div
                  ref={rewriteGateRef}
                  data-testid="dl-rewrite-gate-anchor"
                  className="dl-rewrite-gate-anchor"
                  style={
                    rewriteGateBox
                      ? {
                          top: rewriteGateBox.top,
                          left: rewriteGateBox.left,
                          width: rewriteGateBox.width,
                        }
                      : { visibility: 'hidden' }
                  }
                >
                  <RewriteGate
                    phase={pendingRewrite.phase}
                    onCancel={discardPendingRewrite}
                    onDiscard={discardPendingRewrite}
                    onApply={() => void applyPendingRewrite()}
                  />
                </div>
              ) : null}
              <div className={changeDiff ? 'px-6 py-8' : 'px-6 py-16'}>
                <ScriptEditor
                  session={session}
                  episodeId={episodeId}
                  format={format}
                  interactive={interactive}
                  entityDictionary={entityStore}
                  editorRef={editorRef}
                  paged={paged}
                  diff={proposalDiff ?? changeDiff ?? undefined}
                  locateBlockRef={locateBlockRef}
                  onViewGroupInPlaytest={viewGroupInPlaytest}
                  {...(!interactive ? {
                    onNavigateEpisode: (target: EpisodeId) => navigate({
                      name: 'script',
                      episodeId: target,
                      ...(paged ? { view: 'paged' as const } : {}),
                    }),
                  } : {})}
                />
              </div>
            </div>
          </div>
        )}
      </section>
      {infoPanelSlot ? createPortal(rightPanel, infoPanelSlot) : rightPanel}
      {customEdit && (
        <SelectionPromptComposer
          // 换一处选区就是一次新的指令:重新挂载,输入框清空并重新聚焦。
          key={`${customEdit.blockId}:${customEdit.from}:${customEdit.to}`}
          snapshot={customEdit}
          onSubmit={(instruction) => {
            requestAgentPrompt(buildSelectionPrompt(customEdit, episodeId, instruction))
            setCustomEdit(null)
          }}
          onClose={() => setCustomEdit(null)}
        />
      )}
    </div>
  )
}
