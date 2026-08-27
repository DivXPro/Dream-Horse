import { useState } from 'react'
import type { EpisodeId, SceneId, ShotId } from '@dreamloom/script-core'
import { StoryboardView } from './StoryboardView.js'
import { StoryboardCanvasView } from './StoryboardCanvasView.js'
import { ShotTableView } from './ShotTableView.js'

type StoryboardTab = 'board' | 'canvas' | 'table'

const TABS: { key: StoryboardTab; label: string }[] = [
  { key: 'board', label: '分镜板' },
  { key: 'canvas', label: '画布' },
  { key: 'table', label: '镜头表' },
]

/**
 * Storyboard page: hosts the three storyboard views (board / canvas / shot
 * table) behind a segmented tab control, and owns the cross-view jump state
 * (which scene the canvas shows, which shot to highlight).
 */
export function StoryboardPage({ episodeId }: { episodeId: EpisodeId }) {
  const [tab, setTab] = useState<StoryboardTab>('board')
  const [canvasSceneId, setCanvasSceneId] = useState<SceneId | null>(null)
  const [focusShotId, setFocusShotId] = useState<ShotId | null>(null)

  const openInCanvas = (sceneId: SceneId, shotId: ShotId | null) => {
    setCanvasSceneId(sceneId)
    setFocusShotId(shotId)
    setTab('canvas')
  }

  return (
    <div className="flex h-full flex-col" data-testid="storyboard-page">
      <div className="flex justify-center border-b border-border py-2">
        <div className="inline-flex rounded-full bg-muted p-1">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`rounded-full px-3 py-1 text-sm transition-colors ${
                tab === item.key
                  ? 'bg-background font-medium text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
              onClick={() => setTab(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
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
              setCanvasSceneId(next)
              setFocusShotId(null)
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
