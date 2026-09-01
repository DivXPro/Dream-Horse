import { useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { Plus } from 'lucide-react'
import {
  ScriptEditor,
  ScriptOutline,
  locateScene,
  useScriptProjection,
} from '@dreamloom/script-react'
import { exportWorkspaceSnapshot, setPreferredFormat } from '@dreamloom/script-core'
import type { EpisodeId, SceneId, ScriptFormat } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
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
 * the storyboard pages), and the right info panel (format switch, stats,
 * export — script sub-view only). Prop-less by contract — everything comes
 * from AppRuntimeContext. The sub-view is route-driven: #/script/<episodeId>
 * for the editor, #/storyboard/<episodeId>/<tab>/<sceneId?> for storyboard.
 */
export function ScriptView() {
  const { session, entityStore } = useAppRuntime()
  const { route, navigate } = useHashRoute()
  const goEpisode = useGoEpisode()
  const subView = route.name === 'storyboard' ? 'storyboard' : 'script'
  const [format, setFormat] = useState<ScriptFormat>(() => session.getPreferredFormat())
  const [editor, setEditor] = useState<Editor | null>(null)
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
  // 场景锚点深链(#/script/<eepisodeId>/<sceneId>,来自实体抽屉的出场场次):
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
    const episode = exportWorkspaceSnapshot(session).episodes[episodeId]
    if (!episode) return 0
    return episode.blocks.reduce((sum, block) => sum + block.text.length, 0)
  }, [session, projection])

  const changeFormat = (next: ScriptFormat) => {
    setPreferredFormat(session, next)
    setFormat(next)
  }

  return (
    <div className="dl-script-view flex h-full" data-testid="script-view">
      <aside className="flex w-64 shrink-0 flex-col border-r border-border">
        {/* h-13 keeps this header flush with the storyboard page's tab bar
            (same height in StoryboardPage) so both top panels align. */}
        <div className="flex h-13 shrink-0 items-center justify-between border-b border-border pl-4 pr-2">
          <h1 className="text-sm font-semibold">DreamLoom</h1>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="新建集"
            data-testid="episode-create"
            onClick={() => createEpisodeAndGo(session, goEpisode)}
          >
            <Plus />
          </Button>
        </div>
        <EpisodeSwitcher episodeId={episodeId} />
        <nav className="flex flex-col gap-0.5 border-b border-border px-2 py-2">
          {SUB_NAV.map((item) =>
            subView === item.key ? (
              <span
                key={item.key}
                aria-current="page"
                className="rounded-md bg-accent px-2 py-1.5 text-sm font-medium text-accent-foreground"
              >
                {item.label}
              </span>
            ) : (
              <button
                key={item.key}
                type="button"
                onClick={() =>
                  navigate(
                    item.key === 'storyboard'
                      ? { name: 'storyboard', episodeId, tab: 'board' }
                      : { name: 'script', episodeId },
                  )
                }
                className="rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {item.label}
              </button>
            ),
          )}
        </nav>
        <div className="min-h-0 flex-1 overflow-auto px-2 py-2" data-testid="script-outline-sidebar">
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
      </aside>
      <section className="min-w-0 flex-1 overflow-hidden">
        {subView === 'script' ? (
          <div className="flex h-full flex-col">
            {/* h-13 与侧栏顶栏、分镜标签栏等高对齐。 */}
            <div className="flex h-13 shrink-0 items-center justify-center border-b border-border">
              <div className="inline-flex rounded-full bg-muted p-1">
                {([
                  { key: 'normal', label: '普通' },
                  { key: 'paged', label: '分页' },
                ] as const).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`rounded-full px-3 py-1 text-sm transition-colors ${
                      (item.key === 'paged') === paged
                        ? 'bg-background font-medium text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                    onClick={() =>
                      navigate({
                        name: 'script',
                        episodeId,
                        ...(route.name === 'script' && route.sceneId ? { sceneId: route.sceneId } : {}),
                        ...(item.key === 'paged' ? { view: 'paged' as const } : {}),
                      })
                    }
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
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
      {subView === 'script' && (
        <ScriptInfoPanel
          format={format}
          onFormatChange={changeFormat}
          projection={projection}
          charCount={charCount}
          episodeId={episodeId}
        />
      )}
    </div>
  )
}
