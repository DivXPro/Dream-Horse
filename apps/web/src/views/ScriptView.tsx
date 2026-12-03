import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { CardsThree, FilmSlate as Clapperboard, FilmScript, ClipboardText as ClipboardPen, Info, Play, Scroll as ScrollText, ShareNetwork as Share2, TreeStructure, X } from '@phosphor-icons/react'
import { toast } from 'sonner'
import {
  ScriptEditor,
  ScriptOutline,
  SelectionActionBar,
  locateScene,
  registerScriptComponents,
  selectBlockRanges,
  useScriptProjection,
} from '@dreamloom/script-react'
import type {
  BlockChangeSet,
  SelectionActionBarComponent,
} from '@dreamloom/script-react'
import {
  bucketStart,
  bucketWidthMs,
  exportDramaSnapshot,
  setPreferredFormat,
} from '@dreamloom/script-core'
import type { DramaMedium, EpisodeId, SceneId, ScriptBlockLocation, ScriptFormat } from '@dreamloom/script-core'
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
import { clearSelectionContext, publishSelectionContext } from '../agent/selection-context.js'
import { clearSelectionRequest, useSelectionRequest } from './selection-request.js'
import type { SelectionRequestTarget } from './selection-request.js'
import { useSelectionRewrite } from './useSelectionRewrite.js'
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
  const { t } = useTranslation()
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

  const showAppliedRewrite = useCallback((changes: BlockChangeSet[]) => {
    setChangeDiff({ changes, onExit: exitChangeDiff })
  }, [exitChangeDiff])
  const { diff: proposalDiff, overlay: rewriteOverlay, customEdit, onSelectionAction } = useSelectionRewrite({
    editorRef,
    episodeId,
    enabled: subView === 'script' && !historyOpen,
    onStart: exitChangeDiff,
    onApplied: showAppliedRewrite,
  })
  useEffect(() => clearSelectionContext, [episodeId])

  // The package's SelectionActionBarHost owns the snapshot and the close/refocus
  // behaviour; this wrapper is the dispatcher that turns an action id into a
  // rewrite request (the registry slot is the documented way to take it over).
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
              props.onAction(action, tone)
              if (snapshot) onSelectionAction(snapshot, action, tone, instruction)
            }}
          />
        )
      },
    [customEdit, episodeId, onSelectionAction],
  )
  useEffect(() => registerScriptComponents({ selectionActions: quickRewriteBar }), [quickRewriteBar])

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
        {interactive && panelAction('playtest')}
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
              {rewriteOverlay}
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
    </div>
  )
}
