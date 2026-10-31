import { useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import {
  ScriptEditor,
  ScriptOutline,
  locateScene,
  useScriptProjection,
} from '@dreamloom/script-react'
import {
  deleteScene,
  exportWorkspaceSnapshot,
  getSceneDeletionImpact,
  setPreferredFormat,
} from '@dreamloom/script-core'
import type { EpisodeId, SceneId, ScriptFormat } from '@dreamloom/script-core'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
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
 * beneath the selected workspace path.
 */
export function ScriptView() {
  const { session, entityStore } = useAppRuntime()
  const { route, navigate } = useHashRoute()
  const goEpisode = useGoEpisode()
  const subView = route.name === 'storyboard' ? 'storyboard' : 'script'
  const [format, setFormat] = useState<ScriptFormat>(() => session.getPreferredFormat())
  const [editor, setEditor] = useState<Editor | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{
    sceneId: SceneId
    label: string
    shots: number
    productionShots: number
    productionRolls: number
  } | null>(null)
  const [deletePending, setDeletePending] = useState(false)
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
  // 场景锚点深链(#/scripts/<workspaceId>/episodes/<episodeId>/<sceneId>):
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

  // 模式写入 hash route(刷新/深链保持);切模式保留场景锚点。
  const changePaged = (next: boolean) => {
    navigate({
      name: 'script',
      episodeId,
      ...(route.name === 'script' && route.sceneId ? { sceneId: route.sceneId } : {}),
      ...(next ? { view: 'paged' as const } : {}),
    })
  }

  const requestDeleteScene = (sceneId: SceneId) => {
    const scene = projection.scenes.find((item) => item.sceneId === sceneId)
    const label =
      scene === undefined
        ? sceneId
        : scene.headingText.trim() ||
          [scene.locationName, scene.timeOfDay].filter(Boolean).join(' ') ||
          '未命名场次'
    const impact = getSceneDeletionImpact(session, { sceneId })
    if (!impact.ok) {
      toast.error('找不到要删除的场次')
      return
    }
    setDeleteTarget({
      sceneId,
      label,
      shots: impact.value.shots,
      productionShots: impact.value.productionShots,
      productionRolls: impact.value.productionRolls,
    })
  }

  const confirmDeleteScene = () => {
    if (!deleteTarget || deletePending) return
    setDeletePending(true)
    const result = deleteScene(session, {
      sceneId: deleteTarget.sceneId,
      cascadeShots: true,
    })
    setDeletePending(false)
    if (!result.ok) {
      toast.error(
        result.code === 'INVALID_INPUT' ? '本集最后一场不能删除，请先新建场次' : '删除场次失败',
      )
      return
    }
    const deleted = result.value.shots + result.value.productionShots + result.value.productionRolls
    toast.success(
      deleted > 0
        ? `已删除「${deleteTarget.label}」，并删除 ${result.value.shots} 个分镜、${result.value.productionShots} 个制片镜头、${result.value.productionRolls} 个胶卷`
        : `已删除「${deleteTarget.label}」`,
    )
    setDeleteTarget(null)
  }

  return (
    <div className="dl-script-view flex h-full" data-testid="script-view">
      <aside className="flex w-64 shrink-0 flex-col border-r border-border">
        {/* h-13 keeps this header flush with the storyboard page's tab bar
            (same height in StoryboardPage) so both top panels align. */}
        <div className="flex h-13 shrink-0 items-center justify-between border-b border-border pl-4 pr-2">
          <h1 className="text-sm font-semibold">剧集与场景</h1>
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
              onDeleteScene={requestDeleteScene}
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
          paged={paged}
          onPagedChange={changePaged}
          projection={projection}
          charCount={charCount}
          episodeId={episodeId}
        />
      )}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deletePending) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除场次</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget !== null &&
              deleteTarget.shots + deleteTarget.productionShots + deleteTarget.productionRolls > 0 ? (
                <>
                  该场次及其 {deleteTarget.shots} 个分镜、{deleteTarget.productionShots} 个制片镜头、
                  {deleteTarget.productionRolls} 个胶卷将被删除，且不可撤销。已生成的图片/视频资产不会自动删除。
                </>
              ) : (
                <>该场次的正文将被删除，且不可撤销。</>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletePending}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deletePending}
              onClick={confirmDeleteScene}
            >
              {deletePending ? '删除中…' : '删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
