import { useEffect, useMemo, useState } from 'react'
import { createId } from '@dreamloom/script-core'
import { Maximize2, MoveRight, Plus, Sparkles } from 'lucide-react'
import type { EpisodeId, SceneId, ShotId } from '@dreamloom/script-core'
import type { SceneProjection } from '@dreamloom/script-core'
import { useScriptProjection } from '@dreamloom/script-react'
import { Button } from '@/components/ui/button'
import { useAppRuntime } from '../runtime.js'
import { ShotCard } from '../components/ShotCard.js'

const pad = (value: number) => String(value).padStart(2, '0')

/** Zero-padded derived shot number: sceneOrder+1 / shotOrder+1 ("01-01"). */
function shotNumber(sceneOrder: number, shotOrder: number): string {
  return `${pad(sceneOrder + 1)}-${pad(shotOrder + 1)}`
}

function shortIntExt(intExt: SceneProjection['intExt']): string {
  return intExt === 'EXT' ? '外' : intExt === 'INT_EXT' ? '内外' : '内'
}

/**
 * The storyboard sub-view: scenes stacked vertically as framed panels, each
 * panel's shots in a horizontal scrollable row joined by order connectors.
 * Layout follows Laper's board — a clapper-stripe-topped header holding the
 * scene's SCENE/I/E/LOCATION/D·N label grid and the only two header actions
 * (打开 jumps to the canvas, 自动分镜 is a disabled AI placeholder) — rotated
 * so shots run horizontally. Cards edit inline (no dialog): description and
 * image on the card, camera settings in a popover; 新增 creates the shot
 * immediately and drops it into description editing. Shot metadata is read
 * straight from the session CRDT and re-derived on every session change.
 * Shot numbers are derived from scene/shot order, never stored.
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

  // The card whose description is being edited inline (set right after create).
  const [editingShotId, setEditingShotId] = useState<ShotId | null>(null)

  const scenesWithShots = useMemo(
    () =>
      projection.scenes.map((scene) => ({
        scene,
        shots: session.getShotsByScene(scene.sceneId),
      })),
    // version invalidates the CRDT-derived shot lists.
    [projection, session, version],
  )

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
                    className="w-72 shrink-0 bg-card"
                  >
                    <div
                      aria-hidden
                      className="h-8 rounded-t-md opacity-40"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(-45deg, var(--foreground) 0 10px, transparent 10px 20px)',
                      }}
                    />
                    {/* Divider lives on the content wrapper so the stripe
                        spans the full width of the head zone above it. */}
                    <div className="flex h-48 flex-col justify-between gap-3 border-r border-border p-3">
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
                      <div className="mb-0 flex items-center gap-2">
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
                    {shots.flatMap((shot, index) => [
                      <ShotCard
                        key={shot.id}
                        shot={shot}
                        number={shotNumber(scene.order, index)}
                        imageUrl={shot.assetId ? assetStore.url(shot.assetId) : null}
                        editing={shot.id === editingShotId}
                        onEditingChange={(next) => setEditingShotId(next ? shot.id : null)}
                        onUpdate={(next) => session.upsertShot(next)}
                        onUploadImage={async (file) => {
                          const { assetId } = await assetStore.upload(file, 'storyboard_shot')
                          session.upsertShot({ ...shot, assetId })
                        }}
                        onDelete={() => session.deleteShot(shot.id)}
                        onMoveLeft={() => session.moveShot(shot.id, 'up')}
                        onMoveRight={() => session.moveShot(shot.id, 'down')}
                        disableMoveLeft={index === 0}
                        disableMoveRight={index === shots.length - 1}
                        {...(onOpenShot ? { onOpen: () => onOpenShot(scene.sceneId, shot.id) } : {})}
                      />,
                      // Order connector between adjacent shots — never before
                      // the trailing add card.
                      ...(index < shots.length - 1
                        ? [
                            <div
                              key={`${shot.id}-connector`}
                              aria-hidden
                              data-testid="shot-connector"
                              className="flex shrink-0 items-center text-muted-foreground/50"
                            >
                              <MoveRight className="size-4" />
                            </div>,
                          ]
                        : []),
                    ])}
                    <button
                      type="button"
                      data-testid={`add-shot-${scene.sceneId}`}
                      className="flex min-h-48 w-64 shrink-0 flex-col items-center justify-center gap-1.5 self-stretch rounded-xl border border-dashed border-border text-sm text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                      onClick={() => {
                        const id = createId('shot') as ShotId
                        session.upsertShot({
                          id,
                          episodeId,
                          sceneId: scene.sceneId,
                          order: shots.length,
                          description: '',
                          createdAt: Date.now(),
                        })
                        setEditingShotId(id)
                      }}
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
    </div>
  )
}
