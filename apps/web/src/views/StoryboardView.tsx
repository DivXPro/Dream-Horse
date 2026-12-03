import { useEffect, useMemo, useState } from 'react'
import { autoStoryboardGroupId, createId } from '@dreamloom/script-core'
import { ArrowsOut as Maximize2, Plus, Sparkle as Sparkles } from '@phosphor-icons/react'
import type { EpisodeId, SceneId, ShotId } from '@dreamloom/script-core'
import { useScriptProjection, timeOfDayLabel, useScriptLanguage } from '@dreamloom/script-react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import { requestAgentPrompt } from '../agent/prompt-request.js'
import { useAppRuntime } from '../runtime.js'
import { ShotCard } from '../components/ShotCard.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { buildAutoStoryboardRequestText } from './storyboard-prompt.js'
import { storyboardScenes } from './storyboard-scenes.js'

const pad = (value: number) => String(value).padStart(2, '0')

/** Zero-padded derived shot number: sceneOrder+1 / shotOrder+1 ("01-01"). */
function shotNumber(sceneOrder: number, shotOrder: number): string {
  return `${pad(sceneOrder + 1)}-${pad(shotOrder + 1)}`
}

/**
 * The storyboard sub-view: scenes stacked vertically as framed panels, each
 * panel's shots in a horizontal scrollable row.
 * Layout follows Laper's board — a clapper-stripe-topped header holding the
 * scene's SCENE/I/E/SET/D·N label grid and header actions
 * (打开 jumps to the canvas, 自动分镜 asks DreamHorse to storyboard the scene) — rotated
 * so shots run horizontally. The board is an overview: cards don't
 * edit here, clicking one opens the canvas focused on that shot, and 新增
 * creates the shot immediately then jumps there the same way. Shot metadata
 * is read straight from the session CRDT and re-derived on every session
 * change. Shot numbers are derived from scene/shot order, never stored.
 */
export function StoryboardView({
  episodeId,
  sceneTitles,
  onOpenShot,
  onOpenScene,
}: {
  episodeId: EpisodeId
  sceneTitles?: ReadonlyMap<SceneId, string> | undefined
  onOpenShot?: (sceneId: SceneId, shotId: ShotId) => void
  onOpenScene?: (sceneId: SceneId) => void
}) {
  const { session, entityStore, assetStore, imageGen } = useAppRuntime()
  const { stateForRef } = useImageGenJobs(imageGen ?? null)
  const { t, i18n } = useTranslation()
  useScriptLanguage()
  const projection = useScriptProjection(session, entityStore, episodeId)

  // Auto-storyboard instructions follow the drama's script language, not the
  // UI language. Latin-script/other detected languages use the English copy;
  // the server-side content-language rule still pins the actual output to the
  // screenplay's own language.
  const contentLanguage = session.getContentLanguage?.()
  const promptLanguage =
    contentLanguage === 'zh-CN' || contentLanguage === 'ja' || contentLanguage === 'ru'
      ? contentLanguage
      : contentLanguage
        ? 'en'
        : i18n.language
  const promptT = i18n.getFixedT(promptLanguage)

  // Re-derive shots whenever the session changes.
  const [version, setVersion] = useState(0)
  useEffect(() => session.subscribe(() => setVersion((v) => v + 1)), [session])

  const scenesWithShots = useMemo(
    () =>
      storyboardScenes(projection.scenes, sceneTitles?.keys()).map((scene) => ({
        scene,
        shots: session.getShotsByScene(scene.sceneId),
      })),
    // version invalidates the CRDT-derived shot lists.
    [projection, sceneTitles, session, version],
  )

  return (
    <div className="flex h-full flex-col" data-testid="storyboard-view">
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {scenesWithShots.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            {t('storyboard.empty.noScenes')}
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
                    className="w-80 shrink-0 bg-card"
                  >
                    <div
                      aria-hidden
                      className="h-12 rounded-t-md opacity-40"
                      style={{
                        backgroundImage:
                          'repeating-linear-gradient(-45deg, var(--foreground) 0 10px, transparent 10px 20px)',
                      }}
                    />
                    {/* Divider lives on the content wrapper so the stripe
                        spans the full width of the head zone above it. Info
                        content is vertically centered in the zone. */}
                    <div className="flex min-h-36 flex-col justify-center gap-2 border-r border-border px-3 py-2">
                      {sceneTitles?.has(scene.sceneId) && (
                        <h2 className="truncate text-sm font-semibold" title={sceneTitles.get(scene.sceneId)}>
                          {sceneTitles.get(scene.sceneId)}
                        </h2>
                      )}
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                        <div className="min-w-0">
                          <dt className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
                            SCENE
                          </dt>
                          <dd className="truncate text-sm font-semibold">{pad(scene.order + 1)}</dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
                            I/E
                          </dt>
                          <dd className="truncate text-sm font-semibold">
                            {scene.intExt === 'EXT'
                              ? t('storyboard.intExt.ext')
                              : scene.intExt === 'INT_EXT'
                                ? t('storyboard.intExt.intExt')
                                : scene.intExt === 'EXT_INT'
                                  ? t('storyboard.intExt.extInt')
                                  : t('storyboard.intExt.int')}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
                            SET
                          </dt>
                          <dd
                            className="truncate text-sm font-semibold"
                            title={scene.setName ?? scene.headingText}
                          >
                            {scene.setName ?? scene.headingText}
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
                            D/N
                          </dt>
                          <dd className="truncate text-sm font-semibold">{timeOfDayLabel(scene.timeOfDay, session.primaryLanguage)}</dd>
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
                            {t('storyboard.board.open')}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="accent"
                          className="flex-1"
                          title={t('storyboard.board.autoStoryboardTitle')}
                          onClick={() => {
                            const storyboardLabel = t('agent.resources.storyboardLabel', { order: scene.order + 1 })
                            const requestText = buildAutoStoryboardRequestText(promptT)
                            requestAgentPrompt(
                              {
                                ...requestText,
                                resourceParts: [
                                  {
                                    type: 'data-resource-ref',
                                    data: {
                                      role: 'context',
                                      groupId: autoStoryboardGroupId(scene.sceneId),
                                      ref: {
                                        v: 1,
                                        kind: 'storyboard',
                                        id: scene.sceneId,
                                        episodeId,
                                        sceneId: scene.sceneId,
                                        snapshot: { label: storyboardLabel },
                                      },
                                    },
                                  },
                                ],
                              },
                            )
                          }}
                        >
                          <Sparkles data-icon="inline-start" />
                          {t('storyboard.board.autoStoryboard')}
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
                        generationStatus={stateForRef(shot.id).activeJob?.status}
                        {...(onOpenShot ? { onOpen: () => onOpenShot(scene.sceneId, shot.id) } : {})}
                      />
                    ))}
                    <button
                      type="button"
                      data-testid={`add-shot-${scene.sceneId}`}
                      className="flex min-h-36 w-64 shrink-0 flex-col items-center justify-center gap-1.5 self-stretch rounded-xl border border-dashed border-border text-sm text-muted-foreground transition-colors hover:border-accent-action/50 hover:bg-accent-action/5 hover:text-accent-action"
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
                        // Editing lives on the canvas — take the user there.
                        onOpenShot?.(scene.sceneId, id)
                      }}
                    >
                      <Plus className="size-5" />
                      {shots.length === 0 ? t('storyboard.empty.noShots') : t('storyboard.board.addShot')}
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
