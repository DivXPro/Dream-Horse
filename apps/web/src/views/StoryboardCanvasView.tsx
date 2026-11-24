import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CaretLeft as ChevronLeft, CaretRight as ChevronRight, FileText, SquaresFour as LayoutGrid, Plus } from '@phosphor-icons/react'
import { createId } from '@dreamloom/script-core'
import type { EpisodeId, SceneId, Shot, ShotId } from '@dreamloom/script-core'
import { useScriptProjection, timeOfDayLabel, useScriptLanguage } from '@dreamloom/script-react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import { useAppRuntime } from '../runtime.js'
import { CanvasShotCard } from '../components/CanvasShotCard.js'
import { StoryboardSketchSwitch } from '../components/StoryboardSketchSwitch.js'
import { panBy, shotCanvasPosition, zoomAt, type Viewport } from '../components/canvas-viewport.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { collectStoryboardReferences, shotMentionedCharacters, shotPromptText } from '../imagegen/references.js'
import { displayBlockText } from '../lib/script-block-text.js'

type DragState =
  | { kind: 'pan'; pointerId: number; lastX: number; lastY: number }
  | {
      kind: 'card'
      pointerId: number
      startClientX: number
      startClientY: number
      startX: number
      startY: number
      shotId: ShotId
      moved: boolean
    }

/** In-scene shot number for the canvas ("01"). */
const canvasNumber = (index: number) => String(index + 1).padStart(2, '0')

/** Card width in canvas units (w-80) — the connector's right-edge anchor. */
const CARD_WIDTH = 320
/** Connector anchor height: just under the drag strip. */
const CONNECTOR_Y = 24

/**
 * The storyboard canvas: one scene at a time, cards freely positioned on a
 * dot-grid plane with pan/zoom, consecutive shots joined by bezier order
 * connectors. Cards edit inline (no dialog); 新增镜头 creates the shot
 * immediately. Dragging a card updates local state live and persists
 * coordinates once on release; cards without coordinates fall back to a
 * derived grid. Pan/zoom uses screen-space deltas (the pattern from the
 * relation graph — no CTM conversions, no jitter).
 */
export function StoryboardCanvasView({
  episodeId,
  sceneId,
  focusShotId,
  onSceneChange,
}: {
  episodeId: EpisodeId
  sceneId: SceneId | null
  focusShotId: ShotId | null
  onSceneChange(sceneId: SceneId): void
}) {
  const { session, entityStore, assetStore, imageGen, persistence } = useAppRuntime()
  const { t } = useTranslation()
  useScriptLanguage()
  const projection = useScriptProjection(session, entityStore, episodeId)
  const imageJobs = useImageGenJobs(imageGen ?? null)

  const [version, setVersion] = useState(0)
  // 角色/布景改名会写 entityStore;订阅它才能让“本场剧本”等派生内容即时刷新。
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1)
    const unsubscribeEntities = entityStore.subscribe(bump)
    const unsubscribeSession = session.subscribe(bump)
    return () => {
      unsubscribeEntities()
      unsubscribeSession()
    }
  }, [session, entityStore])

  const scenes = projection.scenes
  const scene = scenes.find((item) => item.sceneId === sceneId) ?? scenes[0]
  const sceneIndex = scene ? scenes.indexOf(scene) : -1

  // The route may omit the scene (or name a stale one) — the canvas falls back
  // to the first scene, so report the actually-open scene back to keep the URL
  // (and the outline selection derived from it) truthful.
  useEffect(() => {
    if (scene && scene.sceneId !== sceneId) onSceneChange(scene.sceneId)
  }, [scene, sceneId, onSceneChange])

  const shots = useMemo(
    () => (scene ? session.getShotsByScene(scene.sceneId) : []),
    // version invalidates CRDT-derived lists.
    [session, scene, version],
  )

  const [viewport, setViewport] = useState<Viewport>({ panX: 0, panY: 0, zoom: 1 })
  const [dragPos, setDragPos] = useState<{ shotId: ShotId; x: number; y: number } | null>(null)
  const [scriptOpen, setScriptOpen] = useState(false)
  const dragRef = useRef<DragState | null>(null)
  const planeRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(viewport.zoom)

  useEffect(() => {
    zoomRef.current = viewport.zoom
  }, [viewport.zoom])

  // Center the focused shot once (jumped from board/table).
  useEffect(() => {
    if (!focusShotId || !planeRef.current) return
    const index = shots.findIndex((shot) => shot.id === focusShotId)
    if (index === -1) return
    const pos = shotCanvasPosition(shots[index]!, index)
    const box = planeRef.current.getBoundingClientRect()
    setViewport({
      zoom: 1,
      panX: box.width / 2 - pos.x - 160,
      panY: box.height / 2 - pos.y - 120,
    })
    // Only on the focus change, not on every shots change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusShotId])

  // Wheel zoom must be non-passive to preventDefault (page scroll).
  // Trackpad mapping matches Laper/Figma: two-finger drag pans, pinch zooms.
  // A mouse wheel zooms too — but "wheel vs trackpad scroll" cannot be told
  // apart reliably outside Firefox, hence the heuristic below:
  //  - ctrlKey/metaKey pixel deltas are a trackpad pinch → continuous zoom.
  //  - Line/page deltaMode (Firefox mouse wheel) → one discrete zoom notch.
  //  - Pixel mode with deltaX === 0 and |deltaY| >= 50 is a wheel notch in
  //    Chrome/Safari/Edge → discrete zoom step. A trackpad fling can briefly
  //    cross the 50px threshold mid-gesture (accepted tradeoff: one stray
  //    notch); Safari trackpad pinch (GestureEvent, no ctrlKey wheel) is
  //    unsupported.
  useEffect(() => {
    const el = planeRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      setViewport((view) => {
        if (event.ctrlKey || event.metaKey) {
          return zoomAt(
            view,
            event.clientX - rect.left,
            event.clientY - rect.top,
            Math.exp(-event.deltaY * 0.0015),
          )
        }
        const isWheelNotch =
          event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
          (event.deltaX === 0 && Math.abs(event.deltaY) >= 50)
        if (isWheelNotch) {
          return zoomAt(
            view,
            event.clientX - rect.left,
            event.clientY - rect.top,
            Math.exp(-Math.sign(event.deltaY) * 0.2),
          )
        }
        return panBy(view, -event.deltaX, -event.deltaY)
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Window-level pointer move/up for both pan and card drags.
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      if (drag.kind === 'pan') {
        const dx = event.clientX - drag.lastX
        const dy = event.clientY - drag.lastY
        drag.lastX = event.clientX
        drag.lastY = event.clientY
        setViewport((view) => panBy(view, dx, dy))
        return
      }
      drag.moved = true
      setDragPos({
        shotId: drag.shotId,
        x: drag.startX + (event.clientX - drag.startClientX) / zoomRef.current,
        y: drag.startY + (event.clientY - drag.startClientY) / zoomRef.current,
      })
    }
    const onUp = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      dragRef.current = null
      if (drag.kind === 'card') {
        // Persist from the release point with the same math as onMove. A CRDT
        // write inside the setDragPos updater would run during React's render
        // phase (and twice under StrictMode), so it lives in the handler.
        if (drag.moved) {
          const x = drag.startX + (event.clientX - drag.startClientX) / zoomRef.current
          const y = drag.startY + (event.clientY - drag.startClientY) / zoomRef.current
          session.moveShotOnCanvas(drag.shotId, x, y)
        }
        setDragPos(null)
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [session])

  if (!scene) {
    return (
      <div className="flex h-full items-center justify-center p-4" data-testid="storyboard-canvas">
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          {t('storyboard.empty.noScenes')}
        </p>
      </div>
    )
  }

  const gotoScene = (delta: number) => {
    const next = scenes[(sceneIndex + delta + scenes.length) % scenes.length]
    if (next) onSceneChange(next.sceneId)
  }

  const sceneBlocks = session
    .getEpisodeBlocks(episodeId)
    .filter((block) => scene.blockIds.includes(block.blockId))

  // 镜头画面生成:参考图 = 布景堪景主图/多视角/俯视布局 + 该镜头 @角色 的形象/定妆照;binding 为
  // shot,完成后的回填统一走 App 级 useShotBindingBackfill(Agent 发起的同理)。
  // 提示词由镜头描述(mention 回填名字)+ 运镜标签拼装,点击直接出图,无弹窗。
  const generateShotImage = async (shot: Shot) => {
    const set = scene.setId
      ? (entityStore.getSets().find((item) => item.id === scene.setId) ?? null)
      : null
    const characters = shotMentionedCharacters(shot, entityStore)
    const { ids, labels, note } = collectStoryboardReferences(
      set,
      characters,
      imageJobs.maxReferences,
    )
    const prompt = [
      shotPromptText(shot, entityStore),
      [shot.framing, shot.angle, shot.movement, shot.lens]
        .filter((tag): tag is string => typeof tag === 'string' && tag !== '')
        .join(','),
    ]
      .filter((part) => part !== '')
      .join(',')
    await imageJobs.createJob({
      prompt,
      ...(ids.length > 0 ? { mode: 'image_to_image' as const, referenceAssetIds: ids } : {}),
      size: { width: 1920, height: 1080 },
      targetAssetType: 'storyboard_shot',
      refId: shot.id,
      brief: {
        ...(set ? { set: set.name } : {}),
        ...(characters.length > 0 ? { characters: characters.map((c) => c.name) } : {}),
        ...(labels.length > 0 ? { references: labels } : {}),
        ...(note !== undefined ? { note } : {}),
      },
      binding: { entity: 'shot', entityId: shot.id, sceneId: shot.sceneId },
    }, {
      beforeSubmit: async () => {
        // Jobs read the scene preference from the stored script, including an immediate toggle.
        await persistence.flush()
        if (persistence.getStatus().state === 'error') {
          const message = t('agent.chat.scriptSyncFailed')
          toast.error(message)
          throw new Error(message)
        }
      },
    })
  }

  // Live positions (drag preview wins over persisted/derived) — shared by the
  // cards and the connector layer so a dragged card pulls its connectors.
  const positions = shots.map((shot, index) =>
    dragPos?.shotId === shot.id ? { x: dragPos.x, y: dragPos.y } : shotCanvasPosition(shot, index),
  )

  return (
    <div className="flex h-full flex-col" data-testid="storyboard-canvas">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-sidebar px-4 py-2 backdrop-blur-xl">
        <Button variant="ghost" size="icon-xs" aria-label={t('storyboard.canvas.prevScene')} onClick={() => gotoScene(-1)}>
          <ChevronLeft />
        </Button>
        <span className="text-sm font-semibold">
          {scene.order + 1}. {scene.setName ?? scene.headingText} {timeOfDayLabel(scene.timeOfDay)}
        </span>
        <Button variant="ghost" size="icon-xs" aria-label={t('storyboard.canvas.nextScene')} onClick={() => gotoScene(1)}>
          <ChevronRight />
        </Button>
        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-2">
          <StoryboardSketchSwitch sceneId={scene.sceneId} />
          <Button
            variant={scriptOpen ? 'secondary' : 'outline'}
            size="xs"
            onClick={() => setScriptOpen((open) => !open)}
          >
            <FileText data-icon="inline-start" />
            {t('storyboard.canvas.sceneScript')}
          </Button>
          <Button variant="outline" size="xs" onClick={() => session.resetSceneCanvas(scene.sceneId)}>
            <LayoutGrid data-icon="inline-start" />
            {t('storyboard.canvas.resetCanvas')}
          </Button>
          <Button
            size="xs"
            onClick={() =>
              session.upsertShot({
                id: createId('shot') as ShotId,
                episodeId,
                sceneId: scene.sceneId,
                order: shots.length,
                description: '',
                createdAt: Date.now(),
              })
            }
          >
            <Plus data-icon="inline-start" />
            {t('storyboard.canvas.addShot')}
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* viewport */}
        <div
          ref={planeRef}
          data-testid="canvas-viewport"
          className="relative min-w-0 flex-1 overflow-hidden bg-muted/30"
          style={{
            touchAction: 'none',
            backgroundImage: 'radial-gradient(circle, var(--border) 1px, transparent 1px)',
            backgroundSize: `${24 * viewport.zoom}px ${24 * viewport.zoom}px`,
            backgroundPosition: `${viewport.panX}px ${viewport.panY}px`,
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return
            dragRef.current = {
              kind: 'pan',
              pointerId: event.pointerId,
              lastX: event.clientX,
              lastY: event.clientY,
            }
          }}
        >
          <div
            data-testid="canvas-plane"
            className="absolute left-0 top-0"
            style={{
              transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})`,
              transformOrigin: '0 0',
            }}
          >
            {/* order connectors: right edge of each shot → left edge of the
                next, painted under the cards. No arrowheads — a dashed stroke
                whose dash offset marches along the path reads as flow in the
                shot order (keyframes in app.css). */}
            {positions.length > 1 && (
              <svg
                aria-hidden
                className="pointer-events-none absolute left-0 top-0 overflow-visible"
              >
                {positions.slice(0, -1).map((from, index) => {
                  const to = positions[index + 1]!
                  const fromX = from.x + CARD_WIDTH
                  const fromY = from.y + CONNECTOR_Y
                  const toX = to.x
                  const toY = to.y + CONNECTOR_Y
                  const dx = Math.max(48, Math.abs(toX - fromX) / 2)
                  return (
                    <path
                      key={shots[index]!.id}
                      data-testid="canvas-connector"
                      className="canvas-connector-flow"
                      d={`M ${fromX} ${fromY} C ${fromX + dx} ${fromY}, ${toX - dx} ${toY}, ${toX} ${toY}`}
                      fill="none"
                      stroke="var(--muted-foreground)"
                      strokeOpacity={0.55}
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeDasharray="2 10"
                    />
                  )
                })}
              </svg>
            )}
            {shots.map((shot, index) => {
              const pos = positions[index]!
              return (
                <div
                  key={shot.id}
                  className="absolute"
                  style={{ left: pos.x, top: pos.y }}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <CanvasShotCard
                    shot={shot}
                    number={canvasNumber(index)}
                    imageUrl={shot.assetId ? assetStore.url(shot.assetId) : null}
                    highlighted={shot.id === focusShotId}
                    onUpdate={(next) => session.upsertShot(next)}
                    onDelete={() => session.deleteShot(shot.id)}
                    onUpload={async (file) => {
                      const { assetId } = await assetStore.upload(file, 'storyboard_shot')
                      session.upsertShot({ ...shot, assetId })
                    }}
                    {...(imageGen
                      ? {
                          imageGen: {
                            state: imageJobs.stateForRef(shot.id),
                            generate: () => generateShotImage(shot),
                          },
                        }
                      : {})}
                    onDragHandleDown={(event) => {
                      if (event.button !== 0) return
                      dragRef.current = {
                        kind: 'card',
                        pointerId: event.pointerId,
                        startClientX: event.clientX,
                        startClientY: event.clientY,
                        startX: pos.x,
                        startY: pos.y,
                        shotId: shot.id,
                        moved: false,
                      }
                    }}
                  />
                </div>
              )
            })}
          </div>

          {shots.length === 0 && (
            <p className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
              {t('storyboard.empty.noShots')}
            </p>
          )}
        </div>

        {/* scene script panel */}
        {scriptOpen && (
          <aside
            data-testid="scene-script-panel"
            className="w-72 shrink-0 overflow-y-auto border-l border-border bg-sidebar p-4 backdrop-blur-xl"
          >
            <h3 className="mb-2 text-sm font-semibold">{t('storyboard.canvas.sceneScript')}</h3>
            {sceneBlocks.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('storyboard.canvas.scriptEmpty')}</p>
            ) : (
              sceneBlocks.map((block) => (
                <p key={block.blockId} className="mb-2 text-xs leading-5 text-foreground">
                  {displayBlockText(block, entityStore)}
                </p>
              ))
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
