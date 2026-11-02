import { useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { PanelRightClose, PanelRightOpen, Plus } from 'lucide-react'
import {
  ScriptEditor,
  ScriptOutline,
  locateScene,
  useScriptProjection,
} from '@dreamloom/script-react'
import { exportDramaSnapshot, setPreferredFormat } from '@dreamloom/script-core'
import type { EpisodeId, SceneId, ScriptFormat } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useAppRuntime } from '../runtime.js'
import { useHashRoute } from '../router.js'
import { EpisodeSwitcher, createEpisodeAndGo, useGoEpisode } from '../components/EpisodeSwitcher.js'
import { ScriptInfoPanel } from '../components/ScriptInfoPanel.js'
import { StoryboardPage } from './StoryboardPage.js'

const SUB_NAV = [
  { key: 'script', label: '剧本' },
  { key: 'storyboard', label: '分镜' },
] as const

/**
 * The writing view: a scene-outline sidebar, the embedded script editor (or
 * the storyboard pages), and the right info panel (view-mode switch, format
 * switch, stats, export — script sub-view only). Prop-less by contract — everything comes
 * from AppRuntimeContext. The editor and storyboard sub-view are route-driven
 * beneath the selected drama path.
 */
export function ScriptView() {
  const { session, entityStore } = useAppRuntime()
  const { route, navigate } = useHashRoute()
  const goEpisode = useGoEpisode()
  const subView = route.name === 'storyboard' ? 'storyboard' : 'script'
  const [format, setFormat] = useState<ScriptFormat>(() => session.getPreferredFormat())
  const [editor, setEditor] = useState<Editor | null>(null)
  const [infoPanelOpen, setInfoPanelOpen] = useState(true)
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

  return (
    <div className="dl-script-view flex h-full" data-testid="script-view">
      <aside className="flex w-64 shrink-0 flex-col border-r border-border">
        <div className="mt-2 flex h-7 shrink-0 items-center justify-between pl-4 pr-2">
          <h1 className="text-sm font-semibold text-muted-foreground">剧集</h1>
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
          <h2 className="px-2 pb-2 text-sm font-semibold text-muted-foreground">场次</h2>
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
      <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="relative flex h-13 shrink-0 items-center justify-center border-b border-border">
          <nav aria-label="写作模式" className="flex items-center rounded-full bg-muted p-1">
            {SUB_NAV.map((item) => {
              const active = subView === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() =>
                    navigate(
                      item.key === 'storyboard'
                        ? { name: 'storyboard', episodeId, tab: 'board' }
                        : { name: 'script', episodeId },
                    )
                  }
                  className={cn(
                    'rounded-full px-4 py-1.5 text-sm transition-colors',
                    active
                      ? 'bg-background font-medium text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item.label}
                </button>
              )
            })}
          </nav>
          {subView === 'script' && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={infoPanelOpen ? '收起右侧面板' : '展开右侧面板'}
              aria-expanded={infoPanelOpen}
              title={infoPanelOpen ? '收起右侧面板' : '展开右侧面板'}
              data-testid="script-info-panel-toggle"
              className="absolute right-3"
              onClick={() => setInfoPanelOpen((open) => !open)}
            >
              {infoPanelOpen ? <PanelRightClose /> : <PanelRightOpen />}
            </Button>
          )}
        </div>
        {subView === 'script' ? (
          <div className="flex min-h-0 flex-1">
            <div className="min-h-0 flex-1 overflow-auto">
              <div className="p-4">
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
      {subView === 'script' && infoPanelOpen && (
        <ScriptInfoPanel
          format={format}
          onFormatChange={changeFormat}
          paged={paged}
          onPagedChange={changePaged}
          projection={projection}
          charCount={charCount}
          episodeId={episodeId}
        />
      )}
    </div>
  )
}
