import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CaretLeft as ChevronLeft, CaretRight as ChevronRight, GridNine, Plus, TextAa } from '@phosphor-icons/react'
import { createId, DEFAULT_INTERACTIVE_ASPECT_RATIO, interactiveFrameSize } from '@dreamloom/script-core'
import type { EpisodeId, SceneId, Shot, ShotId } from '@dreamloom/script-core'
import { useScriptProjection, useScriptLanguage } from '@dreamloom/script-react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/index.js'
import { UiError } from '@/i18n/ui-error.js'
import { canScrollElement } from '@/lib/wheel-scroll.js'
import { useAppRuntime } from '../runtime.js'
import { CanvasShotCard } from '../components/CanvasShotCard.js'
import { SceneScriptDialog } from '../components/SceneScriptDialog.js'
import { StoryboardSketchSwitch } from '../components/StoryboardSketchSwitch.js'
import { StoryboardToggleSwitch } from '../components/StoryboardToggleSwitch.js'
import { ImageInpaintDialog, type ImageInpaintDialogSubmission } from '../components/ImageInpaintDialog.js'
import { StoryboardImageAdvancedDialog } from '../components/StoryboardImageAdvancedDialog.js'
import { CARD_HEIGHT, CARD_WIDTH, panBy, shotCanvasPosition, zoomAt, type Viewport } from '../components/canvas-viewport.js'
import { useImageGenJobs } from '../imagegen/useImageGenJobs.js'
import { applyShotImageBinding } from '../imagegen/useShotBindingBackfill.js'
import { waitForImageJob } from '../imagegen/waitForImageJob.js'
import { collectStoryboardReferences, shotMentionedCharacters, shotPromptText } from '../imagegen/references.js'
import {
  imageModelCanGenerate,
  imageModelMaxReferences,
  imageModelRequest,
  imageModelSupportsEdit,
  resolveImageModel,
} from '../imagegen/model-selection.js'
import { ImageModelControl } from '../production/ImageModelControl.js'
import { AutoStoryboardButton } from './AutoStoryboardButton.js'
import { storyboardScenes } from './storyboard-scenes.js'
import { CanvasContextMenu, type CanvasMenuEntry } from '../production/CanvasContextMenu.js'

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

/** Allow small pointer movements during a click without starting a drag. */
const CARD_DRAG_THRESHOLD = 3
const DEFAULT_ANCHOR = { width: CARD_WIDTH, y: CARD_HEIGHT / 2 }

/**
 * The storyboard canvas: one scene at a time, cards freely positioned on a
 * dot-grid plane with pan/zoom, consecutive shots joined by bezier order
 * connectors. Cards edit inline; 新增镜头 creates the shot
 * immediately. Dragging a card updates local state live and persists
 * coordinates once on release; cards without coordinates fall back to a
 * derived grid. Pan/zoom uses screen-space deltas (the pattern from the
 * relation graph — no CTM conversions, no jitter).
 */
export function StoryboardCanvasView({
  episodeId,
  sceneId,
  sceneIds,
  focusShotId,
  onSceneChange,
  sceneTitle,
}: {
  episodeId: EpisodeId
  sceneId: SceneId | null
  sceneIds?: readonly SceneId[] | undefined
  focusShotId: ShotId | null
  onSceneChange?(sceneId: SceneId): void
  sceneTitle?: string | undefined
}) {
  const { session, entityStore, assetStore, imageGen, persistence } = useAppRuntime()
  const { t } = useTranslation()
  useScriptLanguage()
  const projection = useScriptProjection(session, entityStore, episodeId)
  const imageJobs = useImageGenJobs(imageGen ?? null)
  const aspectRatio = session.getInteractiveAspectRatio()

  const [version, setVersion] = useState(0)
  // 角色/布景改名时刷新画布上从实体目录派生的内容。
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1)
    const unsubscribeEntities = entityStore.subscribe(bump)
    const unsubscribeSession = session.subscribe(bump)
    return () => {
      unsubscribeEntities()
      unsubscribeSession()
    }
  }, [session, entityStore])

  const scenes = storyboardScenes(projection.scenes, sceneIds)
  const scene = scenes.find((item) => item.sceneId === sceneId) ?? (onSceneChange ? scenes[0] : undefined)
  const sceneIndex = scene ? scenes.indexOf(scene) : -1
  const canSwitchScenes = onSceneChange && (!sceneIds || scenes.length > 1)

  // The route may omit the scene (or name a stale one) — the canvas falls back
  // to the first scene, so report the actually-open scene back to keep the URL
  // (and the outline selection derived from it) truthful.
  useEffect(() => {
    if (scene && scene.sceneId !== sceneId) onSceneChange?.(scene.sceneId)
  }, [scene, sceneId, onSceneChange])

  const shots = useMemo(
    () => (scene ? session.getShotsByScene(scene.sceneId) : []),
    // version invalidates CRDT-derived lists.
    [session, scene, version],
  )

  const [viewport, setViewport] = useState<Viewport>({ panX: 0, panY: 0, zoom: 1 })
  const [showShotText, setShowShotText] = useState(true)
  const [dragPos, setDragPos] = useState<{ shotId: ShotId; x: number; y: number } | null>(null)
  const [shotAnchors, setShotAnchors] = useState(() => new Map<string, typeof DEFAULT_ANCHOR>())
  const [inpaintTarget, setInpaintTarget] = useState<{ shotId: ShotId; assetId: string } | null>(null)
  const [advancedShotId, setAdvancedShotId] = useState<ShotId | null>(null)
  const [canvasMenu, setCanvasMenu] = useState<{
    x: number
    y: number
    canvasX: number
    canvasY: number
  } | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const planeRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(viewport.zoom)

  useEffect(() => {
    setCanvasMenu(null)
  }, [scene?.sceneId])

  const inpaintShot = inpaintTarget
    ? shots.find((shot) => shot.id === inpaintTarget.shotId && shot.assetId === inpaintTarget.assetId)
    : undefined
  const resolveShotModel = (shot: Shot) =>
    resolveImageModel(imageJobs.providers, imageJobs.defaultProvider, shot.modelSelection)
  const inpaintModel = inpaintShot ? resolveShotModel(inpaintShot) : null
  const canInpaint = inpaintModel !== null && imageModelSupportsEdit(inpaintModel)

  useEffect(() => {
    if (inpaintTarget && !inpaintShot) setInpaintTarget(null)
  }, [inpaintShot, inpaintTarget])

  const closeInpaint = () => setInpaintTarget((current) => current === inpaintTarget ? null : current)

  useEffect(() => {
    zoomRef.current = viewport.zoom
  }, [viewport.zoom])

  useLayoutEffect(() => {
    const surfaces = planeRef.current?.querySelectorAll<HTMLDivElement>('[data-shot-surface]')
    if (!surfaces) return

    const measure = () => {
      const next = new Map<string, typeof DEFAULT_ANCHOR>()
      for (const surface of surfaces) {
        const { offsetWidth, offsetHeight, offsetTop } = surface
        const shotId = surface.dataset.shotSurface
        if (shotId && offsetWidth > 0 && offsetHeight > 0) {
          // Offsets are relative to the card root and unaffected by canvas zoom.
          next.set(shotId, { width: offsetWidth, y: offsetTop + offsetHeight / 2 })
        }
      }
      setShotAnchors((previous) => {
        if (previous.size !== next.size) return next
        for (const [id, anchor] of next) {
          const old = previous.get(id)
          if (old?.width !== anchor.width || old.y !== anchor.y) return next
        }
        return previous
      })
    }

    measure()
    const observer = new ResizeObserver(measure)
    for (const surface of surfaces) observer.observe(surface, { box: 'border-box' })
    return () => observer.disconnect()
  }, [shots])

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
      const scrollField = event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-shot-description-scroll]')
        : null
      if (!event.ctrlKey && !event.metaKey && scrollField && canScrollElement(scrollField)) return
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
      const dx = event.clientX - drag.startClientX
      const dy = event.clientY - drag.startClientY
      if (!drag.moved && Math.hypot(dx, dy) < CARD_DRAG_THRESHOLD) return
      drag.moved = true
      setDragPos({
        shotId: drag.shotId,
        x: drag.startX + dx / zoomRef.current,
        y: drag.startY + dy / zoomRef.current,
      })
    }
    const finishDrag = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      dragRef.current = null
      if (drag.kind === 'card') {
        // Persist from the release point with the same math as onMove. A CRDT
        // write inside the setDragPos updater would run during React's render
        // phase (and twice under StrictMode), so it lives in the handler.
        if (drag.moved && event.type !== 'pointercancel') {
          const x = drag.startX + (event.clientX - drag.startClientX) / zoomRef.current
          const y = drag.startY + (event.clientY - drag.startClientY) / zoomRef.current
          session.moveShotOnCanvas(drag.shotId, x, y)
        }
        setDragPos(null)
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', finishDrag)
    window.addEventListener('pointercancel', finishDrag)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finishDrag)
      window.removeEventListener('pointercancel', finishDrag)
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
    if (next) onSceneChange?.(next.sceneId)
  }

  const addShot = (position?: { x: number; y: number }) => {
    const shot: Shot = {
      id: createId('shot') as ShotId,
      episodeId,
      sceneId: scene.sceneId,
      order: shots.length,
      description: '',
      createdAt: Date.now(),
      ...(position ? { canvasX: position.x, canvasY: position.y } : {}),
    }
    session.upsertShot(shot)
  }
  const resetCanvas = () => session.resetSceneCanvas(scene.sceneId)

  const canvasMenuEntries: CanvasMenuEntry[] = [
    {
      type: 'item',
      key: 'add-shot',
      label: t('storyboard.canvas.addShot'),
      icon: <Plus />,
      onSelect: () => addShot(canvasMenu ? { x: canvasMenu.canvasX, y: canvasMenu.canvasY } : undefined),
    },
    {
      type: 'item',
      key: 'reset-canvas',
      label: t('storyboard.canvas.resetCanvas'),
      icon: <GridNine />,
      onSelect: resetCanvas,
    },
    {
      type: 'item',
      key: 'toggle-text',
      label: t(showShotText ? 'storyboard.canvas.hideText' : 'storyboard.canvas.showText'),
      icon: <TextAa />,
      onSelect: () => setShowShotText((visible) => !visible),
    },
  ]

  const shotImageInput = (shot: Shot) => {
    const set = scene.setId
      ? (entityStore.getSets().find((item) => item.id === scene.setId) ?? null)
      : null
    const characters = shotMentionedCharacters(shot, entityStore)
    const contentLanguage = session.getContentLanguage() ?? 'zh-CN'
    const prompt = [
      shotPromptText(shot, entityStore),
      (shot.stageReferenceAssetId ? [shot.movement] : [shot.framing, shot.angle, shot.movement, shot.lens])
        .filter((tag): tag is string => typeof tag === 'string' && tag !== '')
        .join(','),
    ]
      .filter((part) => part !== '')
      .join(',')
    return { set, characters, contentLanguage, prompt }
  }

  const generateShotImage = async (shot: Shot) => {
    const resolvedModel = resolveShotModel(shot)
    if (!imageModelCanGenerate(resolvedModel) || (shot.stageReferenceAssetId && !imageModelMaxReferences(resolvedModel))) return
    const { set, characters, contentLanguage, prompt } = shotImageInput(shot)
    const limit = imageModelMaxReferences(resolvedModel)
    const { ids, labels, note } = collectStoryboardReferences(
      set, characters, Math.max(0, limit - (shot.stageReferenceAssetId ? 1 : 0)), contentLanguage,
      shot.stageReferenceAssetId ? new Set([shot.stageReferenceAssetId]) : undefined,
    )
    return imageJobs.createJob({
      ...imageModelRequest(resolvedModel),
      prompt,
      contentLanguage,
      ...(ids.length > 0 ? { mode: 'image_to_image' as const, referenceAssetIds: ids } : {}),
      size: interactiveFrameSize(aspectRatio ?? DEFAULT_INTERACTIVE_ASPECT_RATIO),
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
          throw new Error(t('agent.chat.scriptSyncFailed'))
        }
      },
    })
  }

  const applyInpaint = async ({ prompt, size, prepareBody }: ImageInpaintDialogSubmission) => {
    if (!imageGen || !inpaintTarget || !inpaintShot || !inpaintModel || !canInpaint) return
    const { shotId, assetId } = inpaintTarget
    const binding = { entity: 'shot' as const, entityId: shotId, sceneId: inpaintShot.sceneId, expectedAssetId: assetId }
    const job = await imageJobs.createJob({
      ...imageModelRequest(inpaintModel),
      prompt,
      mode: 'edit',
      referenceAssetIds: [assetId],
      size,
      targetAssetType: 'storyboard_shot',
      refId: shotId,
      binding,
    }, {
      agent: false,
      beforeSubmit: async () => {
        await persistence.flush()
        if (persistence.getStatus().state === 'error') throw new UiError('agent.chat.scriptSyncFailed')
        const current = session.getShot(shotId)
        if (current?.assetId !== assetId || current.sceneId !== binding.sceneId) {
          throw new UiError('production.nodes.inpaintFailed')
        }
      },
      prepareBody,
    })
    const result = await waitForImageJob(imageGen, job)
    const resultAssetId = result.assetIds?.[0]
    if (!resultAssetId) throw new UiError('production.nodes.inpaintFailed')
    applyShotImageBinding(session, binding, resultAssetId)
    closeInpaint()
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
        {canSwitchScenes && (
          <Button variant="ghost" size="icon-xs" aria-label={t('storyboard.canvas.prevScene')} onClick={() => gotoScene(-1)}>
            <ChevronLeft />
          </Button>
        )}
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold" title={sceneTitle ?? scene.setName ?? scene.headingText}>
            {sceneTitle ?? scene.setName ?? scene.headingText}
          </h1>
        </div>
        {canSwitchScenes && (
          <Button variant="ghost" size="icon-xs" aria-label={t('storyboard.canvas.nextScene')} onClick={() => gotoScene(1)}>
            <ChevronRight />
          </Button>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <SceneScriptDialog scene={scene} previousScene={projection.scenes[projection.scenes.indexOf(scene) - 1] ?? null} />
          <StoryboardSketchSwitch sceneId={scene.sceneId} />
          <StoryboardToggleSwitch
            label={t('storyboard.canvas.textLabel')}
            icon={<TextAa aria-hidden="true" className="size-4 text-muted-foreground" />}
            checked={showShotText}
            onCheckedChange={setShowShotText}
          />
          <div className="flex flex-wrap items-center gap-2">
            <AutoStoryboardButton episodeId={episodeId} scene={scene} size="lg" variant="outline" />
            <Button
              size="lg"
              variant="accent"
              onClick={() => addShot()}
            >
              <Plus className="size-[18px]" data-icon="inline-start" />
              {t('storyboard.canvas.addShot')}
            </Button>
          </div>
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
          onContextMenu={(event) => {
            if (event.defaultPrevented || !(event.target instanceof Element) ||
              !event.currentTarget.contains(event.target)) return
            event.preventDefault()
            const rect = event.currentTarget.getBoundingClientRect()
            setCanvasMenu({
              x: event.clientX,
              y: event.clientY,
              canvasX: (event.clientX - rect.left - viewport.panX) / viewport.zoom,
              canvasY: (event.clientY - rect.top - viewport.panY) / viewport.zoom,
            })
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
            {/* order connectors: right edge midpoint of each shot → left edge midpoint of the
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
                  const fromAnchor = shotAnchors.get(shots[index]!.id) ?? DEFAULT_ANCHOR
                  const toAnchor = shotAnchors.get(shots[index + 1]!.id) ?? DEFAULT_ANCHOR
                  const fromX = from.x + fromAnchor.width
                  const fromY = from.y + fromAnchor.y
                  const toX = to.x
                  const toY = to.y + toAnchor.y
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
              const assetId = shot.assetId
              const resolvedModel = resolveShotModel(shot)
              const shotCanInpaint = imageModelSupportsEdit(resolvedModel)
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
                    aspectRatio={aspectRatio}
                    highlighted={shot.id === focusShotId}
                    showText={showShotText}
                    onUpdate={(next) => session.upsertShot(next)}
                    onDelete={() => session.deleteShot(shot.id)}
                    onUpload={async (file) => {
                      const { assetId } = await assetStore.upload(file, 'storyboard_shot')
                      const latest = session.getShot(shot.id)
                      if (latest) session.upsertShot({ ...latest, assetId })
                    }}
                    onStageReferenceChange={(stageReferenceAssetId) => {
                      session.setShotStageReference(shot.id, { stageReferenceAssetId: stageReferenceAssetId ?? null })
                    }}
                    {...(imageGen
                      ? {
                          imageGen: {
                            state: imageJobs.stateForRef(shot.id),
                            generate: () => generateShotImage(shot),
                            canGenerate: shot.stageReferenceAssetId ? imageModelMaxReferences(resolvedModel) > 0 : imageModelCanGenerate(resolvedModel),
                            openAdvanced: () => setAdvancedShotId(shot.id),
                            modelPicker: (
                              <ImageModelControl
                                providers={imageJobs.providers}
                                defaultProvider={imageJobs.defaultProvider}
                                selection={shot.modelSelection}
                                onChange={(modelSelection) => {
                                  const latest = session.getShot(shot.id)
                                  if (latest) session.upsertShot({ ...latest, modelSelection })
                                }}
                                disabled={imageJobs.stateForRef(shot.id).activeJob != null}
                                testId={`canvas-shot-model-${shot.id}`}
                              />
                            ),
                            ...(shotCanInpaint && assetId ? {
                              inpaint: () => setInpaintTarget({ shotId: shot.id, assetId }),
                            } : {}),
                          },
                        }
                      : {})}
                    onDragStart={(event) => {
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
                    orderActions={{
                      canMoveEarlier: index > 0,
                      canMoveLater: index < shots.length - 1,
                      onMoveEarlier: () => session.moveShot(shot.id, 'up'),
                      onMoveLater: () => session.moveShot(shot.id, 'down'),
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
      </div>
      <CanvasContextMenu
        open={canvasMenu !== null}
        anchor={canvasMenu}
        label={t('storyboard.tabs.canvas')}
        entries={canvasMenuEntries}
        testIdPrefix="storyboard"
        onOpenChange={(open) => {
          if (!open) setCanvasMenu(null)
        }}
      />
      {inpaintShot && inpaintTarget && canInpaint && (
        <ImageInpaintDialog
          key={inpaintTarget.shotId}
          id={inpaintTarget.shotId}
          imageUrl={assetStore.url(inpaintTarget.assetId)}
          assetStore={assetStore}
          referenceTarget={{ kind: 'storyboard', shotId: inpaintTarget.shotId, assetId: inpaintTarget.assetId }}
          maxReferences={inpaintModel.capabilities?.maxReferences ?? 1}
          onClose={closeInpaint}
          onApply={applyInpaint}
        />
      )}
      {advancedShotId && (() => {
        const shot = shots.find((item) => item.id === advancedShotId)
        if (!shot) return null
        const input = shotImageInput(shot)
        return <StoryboardImageAdvancedDialog
          key={shot.id}
          shot={shot}
          prompt={input.prompt}
          set={input.set}
          characters={input.characters}
          contentLanguage={input.contentLanguage}
          providers={imageJobs.providers}
          defaultProvider={imageJobs.defaultProvider}
          onClose={() => setAdvancedShotId(null)}
          onSubmit={async ({ prompt, referenceAssetIds, references, provider, model }) => {
            await imageJobs.createJob({
              ...(provider ? { provider } : {}), ...(model ? { model } : {}), prompt,
              contentLanguage: input.contentLanguage, mode: 'image_to_image', referenceAssetIds,
              size: interactiveFrameSize(aspectRatio ?? DEFAULT_INTERACTIVE_ASPECT_RATIO),
              targetAssetType: 'storyboard_shot', refId: shot.id,
              brief: { references },
              binding: { entity: 'shot', entityId: shot.id, sceneId: shot.sceneId },
            }, { agent: false, beforeSubmit: async () => {
              await persistence.flush()
              if (persistence.getStatus().state === 'error') throw new UiError('agent.chat.scriptSyncFailed')
              if (session.getShot(shot.id)?.sceneId !== shot.sceneId) throw new UiError('production.nodes.genFailed')
            } })
          }}
        />
      })()}
    </div>
  )
}
