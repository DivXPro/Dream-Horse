import { useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import type { EpisodeId, SceneId, Shot, ShotId } from '@dreamloom/script-core'
import type { SceneProjection } from '@dreamloom/script-core'
import { useScriptProjection } from '@dreamloom/script-react'
import { Button } from '@/components/ui/button'
import { useAppRuntime } from '../runtime.js'
import { ShotCard } from '../components/ShotCard.js'
import { ShotEditDrawer } from '../components/ShotEditDrawer.js'

/** Zero-padded derived shot number: sceneOrder+1 / shotOrder+1 ("01-01"). */
function shotNumber(sceneOrder: number, shotOrder: number): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(sceneOrder + 1)}-${pad(shotOrder + 1)}`
}

function shortIntExt(intExt: SceneProjection['intExt']): string {
  return intExt === 'EXT' ? '外' : intExt === 'INT_EXT' ? '内外' : '内'
}

function sceneHeadingText(scene: SceneProjection): string {
  const parts = [
    `${scene.order + 1}.`,
    shortIntExt(scene.intExt),
    scene.locationName,
    scene.timeOfDay,
  ].filter((part): part is string => typeof part === 'string' && part !== '')
  return parts.join(' ') || (scene.headingText || '未命名场次')
}

type DrawerState =
  | { kind: 'closed' }
  | { kind: 'new'; sceneId: SceneId; order: number }
  | { kind: 'edit'; shot: Shot }

/**
 * The storyboard sub-view: scenes laid out vertically, each scene's shots in a
 * horizontal scrollable row. Shot metadata is read straight from the session
 * CRDT and re-derived on every session change (same version-counter pattern as
 * the other views). Shot numbers are derived from scene/shot order, never
 * stored.
 */
export function StoryboardView({
  episodeId,
  onOpenShot,
}: {
  episodeId: EpisodeId
  onOpenShot?(sceneId: SceneId, shotId: ShotId): void
}) {
  const { session, entityStore, assetStore } = useAppRuntime()
  const projection = useScriptProjection(session, entityStore, episodeId)

  // Re-derive shots whenever the session changes.
  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((v) => v + 1)), [session])

  const [drawer, setDrawer] = useState<DrawerState>({ kind: 'closed' })

  const scenesWithShots = useMemo(
    () =>
      projection.scenes.map((scene) => ({
        scene,
        shots: session.getShotsByScene(scene.sceneId),
      })),
    // version invalidates the CRDT-derived shot lists.
    [projection, session, version],
  )

  const closeDrawer = () => setDrawer({ kind: 'closed' })

  const handleSave = (shot: Shot) => session.upsertShot(shot)
  const handleDelete = (shotId: ShotId) => session.deleteShot(shotId)

  return (
    <div className="flex h-full flex-col" data-testid="storyboard-view">
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {projection.scenes.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            当前剧集暂无场次
          </p>
        ) : (
          <div className="flex flex-col gap-6">
            {scenesWithShots.map(({ scene, shots }) => (
              <section key={scene.sceneId} data-testid={`scene-strip-${scene.sceneId}`}>
                <header className="mb-2 flex items-center gap-3">
                  <span className="text-sm font-semibold">{sceneHeadingText(scene)}</span>
                  <span className="text-xs text-muted-foreground">{shots.length} 镜头</span>
                  <Button
                    variant="outline"
                    size="xs"
                    className="ml-auto"
                    onClick={() =>
                      setDrawer({ kind: 'new', sceneId: scene.sceneId, order: shots.length })
                    }
                  >
                    <Plus data-icon="inline-start" />
                    新增镜头
                  </Button>
                </header>

                {shots.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                    暂无镜头，点击新增
                  </p>
                ) : (
                  <div className="flex gap-3 overflow-x-auto pb-2">
                    {shots.map((shot, index) => (
                      <ShotCard
                        key={shot.id}
                        shot={shot}
                        number={shotNumber(scene.order, index)}
                        imageUrl={shot.assetId ? assetStore.url(shot.assetId) : null}
                        onEdit={() => setDrawer({ kind: 'edit', shot })}
                        onDelete={() => setDrawer({ kind: 'edit', shot })}
                        onMoveLeft={() => session.moveShot(shot.id, 'up')}
                        onMoveRight={() => session.moveShot(shot.id, 'down')}
                        disableMoveLeft={index === 0}
                        disableMoveRight={index === shots.length - 1}
                        {...(onOpenShot
                          ? { onOpen: () => onOpenShot(scene.sceneId, shot.id) }
                          : {})}
                      />
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </div>

      <ShotEditDrawer
        open={drawer.kind !== 'closed'}
        isNew={drawer.kind === 'new'}
        defaultEpisodeId={episodeId}
        onOpenChange={(open) => {
          if (!open) closeDrawer()
        }}
        onSave={handleSave}
        onDelete={handleDelete}
        {...(drawer.kind === 'edit' ? { shot: drawer.shot } : {})}
        {...(drawer.kind === 'new'
          ? { defaultSceneId: drawer.sceneId, defaultOrder: drawer.order }
          : {})}
      />
    </div>
  )
}
