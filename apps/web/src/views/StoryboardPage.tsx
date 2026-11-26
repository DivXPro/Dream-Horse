import { useEffect, useRef, useState } from 'react'
import type { EpisodeId, SceneId, ShotId } from '@dreamloom/script-core'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslation } from '@/i18n/index.js'
import { useHashRoute } from '../router.js'
import type { StoryboardTab } from '../router.js'
import { StoryboardView } from './StoryboardView.js'
import { StoryboardCanvasView } from './StoryboardCanvasView.js'
import { ShotTableView } from './ShotTableView.js'

const TABS: { key: StoryboardTab; labelKey: 'storyboard.tabs.board' | 'storyboard.tabs.canvas' | 'storyboard.tabs.table' }[] = [
  { key: 'board', labelKey: 'storyboard.tabs.board' },
  { key: 'canvas', labelKey: 'storyboard.tabs.canvas' },
  { key: 'table', labelKey: 'storyboard.tabs.table' },
]

/**
 * Storyboard page: hosts the three storyboard views (board / canvas / shot
 * table) behind a segmented tab control. The active tab and the canvas's open
 * scene are route-driven beneath the selected drama path so they survive
 * reloads and deep links; only the transient focus-shot highlight
 * stays in memory. A ref remembers the last canvas scene so flipping away and
 * back to the canvas tab restores it instead of falling back to scene one.
 */
export function StoryboardPage({ episodeId }: { episodeId: EpisodeId }) {
  const { route, navigate } = useHashRoute()
  const { t } = useTranslation()
  const tab: StoryboardTab = route.name === 'storyboard' ? (route.tab ?? 'board') : 'board'
  const routeSceneId =
    route.name === 'storyboard' ? ((route.sceneId ?? null) as SceneId | null) : null
  const [focusShotId, setFocusShotId] = useState<ShotId | null>(null)

  const lastSceneRef = useRef<SceneId | null>(null)
  useEffect(() => {
    if (routeSceneId) lastSceneRef.current = routeSceneId
  }, [routeSceneId])
  const canvasSceneId = routeSceneId ?? lastSceneRef.current

  const goTab = (next: StoryboardTab) => {
    navigate({
      name: 'storyboard',
      episodeId,
      tab: next,
      ...(next === 'canvas' && canvasSceneId ? { sceneId: canvasSceneId } : {}),
    })
  }

  const openInCanvas = (sceneId: SceneId, shotId: ShotId | null) => {
    setFocusShotId(shotId)
    navigate({ name: 'storyboard', episodeId, tab: 'canvas', sceneId })
  }

  return (
    <div className="flex h-full flex-col" data-testid="storyboard-page">
      {/* h-13 matches the sidebar header (ScriptView) so the two top panels
          sit at the same height. */}
      <div className="flex h-13 shrink-0 items-center justify-center border-b border-border bg-sidebar backdrop-blur-xl">
        <Tabs value={tab} onValueChange={(key) => goTab(key as StoryboardTab)}>
          <TabsList className="h-11 rounded-lg p-0.5">
            {TABS.map((item) => (
              <TabsTrigger
                key={item.key}
                value={item.key}
                className="rounded-md px-5 py-1 text-sm data-active:text-accent-ink dark:data-active:text-accent-ink"
              >
                {t(item.labelKey)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <div className="min-h-0 flex-1">
        {tab === 'board' && (
          <StoryboardView
            episodeId={episodeId}
            onOpenShot={(sceneId, shotId) => openInCanvas(sceneId, shotId)}
            onOpenScene={(sceneId) => openInCanvas(sceneId, null)}
          />
        )}
        {tab === 'canvas' && (
          <StoryboardCanvasView
            episodeId={episodeId}
            sceneId={canvasSceneId}
            focusShotId={focusShotId}
            onSceneChange={(next) => {
              setFocusShotId(null)
              if (next !== routeSceneId) {
                navigate({ name: 'storyboard', episodeId, tab: 'canvas', sceneId: next })
              }
            }}
          />
        )}
        {tab === 'table' && (
          <ShotTableView
            episodeId={episodeId}
            onLocateShot={(sceneId, shotId) => openInCanvas(sceneId, shotId)}
          />
        )}
      </div>
    </div>
  )
}
