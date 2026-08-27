import { useEffect, useMemo, useState } from 'react'
import { Maximize2, Plus, Sparkles } from 'lucide-react'
import type { EpisodeId, SceneId, Shot, ShotId } from '@dreamloom/script-core'
import type { SceneProjection } from '@dreamloom/script-core'
import { useScriptProjection } from '@dreamloom/script-react'
import { Button } from '@/components/ui/button'
import { useAppRuntime } from '../runtime.js'
import { ShotCard } from '../components/ShotCard.js'
import { ShotEditDrawer } from '../components/ShotEditDrawer.js'

const pad = (value: number) => String(value).padStart(2, '0')

/** Zero-padded derived shot number: sceneOrder+1 / shotOrder+1 ("01-01"). */
function shotNumber(sceneOrder: number, shotOrder: number): string {
  return `${pad(sceneOrder + 1)}-${pad(shotOrder + 1)}`
}

function shortIntExt(intExt: SceneProjection['intExt']): string {
  return intExt === 'EXT' ? '外' : intExt === 'INT_EXT' ? '内外' : '内'
}

type DrawerState =
  | { kind: 'closed' }
  | { kind: 'new'; sceneId: SceneId; order: number }
  | { kind: 'edit'; shot: Shot }

/**
 * The storyboard sub-view: scenes stacked vertically as framed panels, each
 * panel's shots in a horizontal scrollable row. Layout follows Laper's board —
 * a clapper-stripe-topped header holding the scene's SCENE/I/E/LOCATION/D·N
 * label grid and the only two header actions (打开 jumps to the canvas,
 * 自动分镜 is a disabled AI placeholder) — rotated so shots run horizontally.
 * Shot metadata is read straight from the session CRDT and re-derived on every
 * session change (same version-counter pattern as the other views). Shot
 * numbers are derived from scene/shot order, never stored.
 */
export function StoryboardView({
  episodeId,
  onOpenShot,
  onOpenScene,
}: {
  episodeId: EpisodeId
  onOpenShot?: (sceneId: SceneId, shotId: ShotId) => void
  onOpenScene?: (sceneId: SceneId) => void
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
          <div className="flex flex-col gap-4">
            {scenesWithShots.map(({ scene, shots }) => (
              <section
                key={scene.sceneId}
                data-testid={`scene-strip-${scene.sceneId}`}
                className="overflow-hidden rounded-xl ring-1 ring-foreground/10"
              >
                <div className="flex items-stretch">
                  {/* scene head: an integral zone of the frame itself (Laper's
                      scene column rotated) — shot cards live in the scrollable
                      area to its right. */}
                  <div
                    data-testid={`scene-head-${scene.sceneId}`}
                    className="w-64 shrink-0 bg-card"
                  >
                    <div
                      aria-hidden
                      className="h-5 rounded-t-xl rounded-br-xl opacity-40"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(-45deg, var(--foreground) 0 10px, transparent 10px 20px)',
                      }}
                    />
                    {/* Divider lives on the content wrapper so it starts below
                        the stripe and never crosses its rounded right cap. */}
                    <div className="flex min-h-[calc(100%-1.25rem)] flex-col gap-3 border-r border-border p-3">
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                        <div>
                          <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                            SCENE
                          </dt>
                          <dd className="text-sm font-semibold">{pad(scene.order + 1)}</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                            I/E
                          </dt>
                          <dd className="text-sm font-semibold">{shortIntExt(scene.intExt)}</dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                            LOCATION
                          </dt>
                          <dd className="text-sm font-semibold">
                            {scene.locationName ?? scene.headingText}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                            D/N
                          </dt>
                          <dd className="text-sm font-semibold">{scene.timeOfDay}</dd>
                        </div>
                      </dl>
                      <div className="mt-auto flex items-center gap-2">
                        {onOpenScene && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex-1"
                            onClick={() => onOpenScene(scene.sceneId)}
                          >
                            <Maximize2 data-icon="inline-start" />
                            打开
                          </Button>
                        )}
                        <Button size="sm" className="flex-1" disabled title="AI 自动分镜即将上线">
                          <Sparkles data-icon="inline-start" />
                          自动分镜
                        </Button>
                      </div>
                    </div>
                  </div>

                  <div className="flex min-w-0 flex-1 gap-3 overflow-x-auto bg-muted/20 p-3">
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
                        {...(onOpenShot ? { onOpen: () => onOpenShot(scene.sceneId, shot.id) } : {})}
                      />
                    ))}
                    <button
                      type="button"
                      data-testid={`add-shot-${scene.sceneId}`}
                      className="flex min-h-48 w-64 shrink-0 flex-col items-center justify-center gap-1.5 self-stretch rounded-xl border border-dashed border-border text-sm text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                      onClick={() =>
                        setDrawer({ kind: 'new', sceneId: scene.sceneId, order: shots.length })
                      }
                    >
                      <Plus className="size-5" />
                      {shots.length === 0 ? '暂无镜头，点击新增' : '新增镜头'}
                    </button>
                  </div>
                </div>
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
