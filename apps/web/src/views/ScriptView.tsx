import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/core'
import { Clapperboard, Info, MessageCircle, Plus, ScrollText, Share2, X } from 'lucide-react'
import {
  ScriptEditor,
  ScriptOutline,
  locateScene,
  useScriptProjection,
} from '@dreamloom/script-react'
import { exportDramaSnapshot, setPreferredFormat } from '@dreamloom/script-core'
import type { EpisodeId, SceneId, ScriptFormat } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { SegmentedTabs } from '@/components/SegmentedTabs'
import { cn } from '@/lib/utils'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { EpisodeSwitcher, createEpisodeAndGo, useGoEpisode } from '../components/EpisodeSwitcher.js'
import { ScriptInfoPanel } from '../components/ScriptInfoPanel.js'
import { StoryboardPage } from './StoryboardPage.js'

const SUB_NAV = [
  { key: 'script', label: '剧本', icon: ScrollText },
  { key: 'storyboard', label: '分镜', icon: Clapperboard },
] as const

/**
 * The writing view: a scene-outline sidebar, the embedded script editor (or
 * the storyboard pages), and the right info panel (view-mode switch, format
 * switch, stats, and share/info/comments tabs — script sub-view only. Runtime
 * data comes from AppRuntimeContext; the editor and storyboard sub-view are
 * route-driven beneath the selected drama path.
 */
export function ScriptView() {
  const { session, entityStore } = useAppRuntime()
  const { route, navigate } = useHashRoute()
  const goEpisode = useGoEpisode()
  const subView = route.name === 'storyboard' ? 'storyboard' : 'script'
  const [format, setFormat] = useState<ScriptFormat>(() => session.getPreferredFormat())
  const [editor, setEditor] = useState<Editor | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<'info' | 'comments'>('info')
  const [infoPanelSlot, setInfoPanelSlot] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setInfoPanelSlot(document.querySelector<HTMLElement>('[data-info-panel-slot]'))
  }, [])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setPanelOpen(false)
      setShareOpen(false)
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
      route.name === 'script' || route.name === 'storyboard' ? route.episodeId : undefined
    return (requested && (ids as string[]).includes(requested)
      ? requested
      : ids[0]) as EpisodeId
    // episodeVersion invalidates the id list after episode create/delete.
  }, [session, route, episodeVersion])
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

  const changeFormat = (next: ScriptFormat) => {
    setPreferredFormat(session, next)
    setFormat(next)
  }

  // 模式写入 hash route(刷新/深链保持);切模式保留场景锚点。
  const changePaged = (next: boolean) => {
    navigate({
      name: 'script',
      episodeId,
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
    ) : (
      <div className="min-h-0 flex-1 p-5" data-testid="script-comments-panel-content">
        <h2 className="text-sm font-medium">评论</h2>
        <p className="mt-2 text-xs text-muted-foreground">评论功能即将开放</p>
      </div>
    )

  const panelAction = (kind: 'info' | 'comments') => {
    const label = kind === 'comments' ? '评论' : '信息'
    const expanded = panelOpen && activeTab === kind
    const Icon = expanded ? X : kind === 'comments' ? MessageCircle : Info
    const actionLabel = expanded ? `关闭${label}` : label
    return (
      <Button
        key={kind}
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={actionLabel}
        aria-expanded={expanded}
        aria-controls="script-right-panel"
        title={actionLabel}
        data-testid={`script-right-action-${kind}`}
        onClick={() => {
          setActiveTab(kind)
          setPanelOpen((open) => (activeTab === kind ? !open : true))
        }}
        className={cn(expanded && 'bg-muted text-foreground')}
      >
        <Icon />
      </Button>
    )
  }

  const rightPanel: ReactNode = subView === 'script' ? (
    <div
      className={cn(
        'relative h-full shrink-0 transition-[width] ease-in-out motion-reduce:transition-none',
        panelOpen ? 'w-70 duration-400' : 'w-0 duration-350',
      )}
      data-testid="script-right-panel-shell"
    >
      <aside
        id="script-right-panel"
        aria-label="剧本侧边栏"
        aria-hidden={!panelOpen}
        inert={!panelOpen}
        data-state={panelOpen ? 'open' : 'closed'}
        data-testid="script-right-panel"
        className={cn(
          'absolute inset-y-0 right-0 flex w-70 flex-col border-l border-border bg-background pt-20 transition-transform motion-reduce:transition-none',
          panelOpen
            ? 'translate-y-0 duration-400 [transition-timing-function:cubic-bezier(0.22,1.18,0.36,1)]'
            : 'translate-y-full duration-350 ease-in-out',
        )}
      >
        {panelContent}
      </aside>
      <nav
        aria-label="剧本快捷操作"
        className="absolute top-4 right-5 z-20 flex h-[46px] items-center gap-1 rounded-[14px] border border-border bg-background/95 p-1.5 shadow-sm backdrop-blur-md"
        data-testid="script-right-toolbar"
      >
        <div className="flex items-center">
          <Button
            type="button"
            size={shareOpen ? 'icon-sm' : 'sm'}
            variant="ghost"
            aria-label={shareOpen ? '关闭分享' : '分享'}
            aria-expanded={shareOpen}
            title={shareOpen ? '关闭分享' : '分享'}
            data-testid="script-right-action-share"
            className={cn(shareOpen && 'bg-muted text-foreground')}
            onClick={() => {
              setShareOpen((open) => !open)
            }}
          >
            {shareOpen ? <X /> : <><Share2 />分享</>}
          </Button>
          {shareOpen && (
            <div
              className="animate-in fade-in slide-in-from-left-2 overflow-hidden duration-250 motion-reduce:animate-none"
              data-testid="script-share-content"
            >
              <span className="px-2 text-xs whitespace-nowrap text-muted-foreground">分享功能即将开放</span>
            </div>
          )}
        </div>
        <div className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
        {panelAction('info')}
        {panelAction('comments')}
      </nav>
    </div>
  ) : null

  return (
    <div className="dl-script-view flex h-full" data-testid="script-view">
      <aside className="flex w-64 shrink-0 flex-col border-r border-border">
        <nav aria-label="写作模式" className="shrink-0 px-2 pt-2" data-testid="script-subnav">
          <SegmentedTabs
            className="w-full"
            triggerClassName="font-normal"
            options={SUB_NAV}
            value={subView}
            onChange={(key) =>
              navigate(
                key === 'storyboard'
                  ? { name: 'storyboard', episodeId, tab: 'board' }
                  : { name: 'script', episodeId },
              )
            }
          />
        </nav>
        <div className="mt-2 flex h-7 shrink-0 items-center justify-between pl-4 pr-2">
          <h1 className="text-sm font-medium text-muted-foreground">剧集</h1>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="text-muted-foreground"
            aria-label="新建集"
            data-testid="episode-create"
            onClick={() => createEpisodeAndGo(session, goEpisode)}
          >
            <Plus />
          </Button>
        </div>
        <EpisodeSwitcher episodeId={episodeId} />
        <div className="flex min-h-0 flex-1 flex-col px-2 py-2" data-testid="script-outline-sidebar">
          <h2 className="px-2 pb-2 text-sm font-medium text-muted-foreground">场次</h2>
          <div className="min-h-0 flex-1 overflow-auto">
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
      </aside>
      <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {subView === 'script' ? (
          <div className="flex min-h-0 flex-1">
            <div className="min-h-0 flex-1 overflow-auto">
              <div className="px-6 py-20">
                <ScriptEditor
                  session={session}
                  episodeId={episodeId}
                  format={format}
                  entityDictionary={entityStore}
                  editorRef={editorRef}
                  paged={paged}
                />
              </div>
            </div>
          </div>
        ) : (
          <StoryboardPage episodeId={episodeId} />
        )}
      </section>
      {infoPanelSlot ? createPortal(rightPanel, infoPanelSlot) : rightPanel}
    </div>
  )
}
