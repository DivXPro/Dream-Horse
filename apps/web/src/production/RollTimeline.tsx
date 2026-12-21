import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
} from '@dnd-kit/core'
import { ContextMenu } from '@base-ui/react/context-menu'
import { ArrowArcLeft, ArrowArcRight, DotsSixVertical, FilmStrip, MagnifyingGlass, Pause, Play, Plus, Warning, X } from '@phosphor-icons/react'
import { useTranslation } from '@/i18n'
import { cn } from '@/lib/utils'
import './roll-timeline.css'

export type RollTimelinePreview = {
  videoAssetId: string
  videoUrl: string
  stillUrl?: string
  loadFrames?(videoAssetId: string, count: number): Promise<string[]>
}

type RollTimelineItem = {
  id: string
  name: string
  durationMs: number
  overBudget: boolean
  preview: RollTimelinePreview | undefined
  editor: ReactNode
  menu: ReactNode
}

type Placement = { targetId: string; edge: 'before' | 'after' }
type Clip = RollTimelineItem & { startMs: number; endMs: number; index: number }
type Playhead = { clipId: string; selectionId: string | null; offsetMs: number }
type PlayerFrame = { left: number; top: number; width: number; height: number }
type PlayerGesture =
  | { kind: 'move'; pointerId: number; clientX: number; clientY: number; frame: PlayerFrame }
  | { kind: 'resize'; pointerId: number; clientX: number; clientY: number; frame: PlayerFrame }

const PLAYER_MIN_WIDTH = 260
const PLAYER_MIN_HEIGHT = 178
const PLAYER_VIEWPORT_GAP = 8
const DEFAULT_ZOOM_PERCENT = 100
const MIN_ZOOM_PERCENT = 50
const MAX_ZOOM_PERCENT = 200

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function clampPlayerFrame(frame: PlayerFrame): PlayerFrame {
  const maxWidth = Math.max(PLAYER_MIN_WIDTH, window.innerWidth - PLAYER_VIEWPORT_GAP * 2)
  const maxHeight = Math.max(PLAYER_MIN_HEIGHT, window.innerHeight - PLAYER_VIEWPORT_GAP * 2)
  const width = clamp(frame.width, PLAYER_MIN_WIDTH, maxWidth)
  const height = clamp(frame.height, PLAYER_MIN_HEIGHT, maxHeight)
  return {
    width,
    height,
    left: clamp(frame.left, PLAYER_VIEWPORT_GAP, window.innerWidth - width - PLAYER_VIEWPORT_GAP),
    top: clamp(frame.top, PLAYER_VIEWPORT_GAP, window.innerHeight - height - PLAYER_VIEWPORT_GAP),
  }
}

function clipAt(clips: Clip[], ms: number) {
  return clips.find((clip) => ms < clip.endMs) ?? clips.at(-1)
}

function timecode(ms: number) {
  const tenths = Math.floor(ms / 100)
  const minutes = String(Math.floor(tenths / 600)).padStart(2, '0')
  const seconds = String(Math.floor(tenths / 10) % 60).padStart(2, '0')
  return `${minutes}:${seconds}.${tenths % 10}`
}

function rulerStamp(seconds: number) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const remainder = seconds % 60
  const stamp = [hours && `${hours}h`, minutes && `${minutes}m`, remainder && `${remainder}s`]
  return stamp.filter(Boolean).join('') || '0s'
}

function PreviewFrames({ id, preview, count, renderDragPreview }: {
  id: string
  preview: RollTimelinePreview | undefined
  count: number
  renderDragPreview: ((media: ReactNode) => ReactNode) | undefined
}) {
  const { t } = useTranslation()
  const media = useRef<HTMLSpanElement>(null)
  const [frames, setFrames] = useState<string[] | null>(null)
  const [failedFrames, setFailedFrames] = useState<string[]>([])
  const [failedStill, setFailedStill] = useState(false)
  const [failedVideo, setFailedVideo] = useState(false)
  const loadFrames = preview?.loadFrames
  const assetId = preview?.videoAssetId
  useEffect(() => {
    const element = media.current
    if (!element || !loadFrames || !assetId) return
    let cancelled = false
    const load = () => {
      void loadFrames(assetId, count)
        .then((urls) => { if (!cancelled) setFrames(urls.slice(0, count)) })
        .catch(() => { if (!cancelled) setFrames([]) })
    }
    if (typeof IntersectionObserver === 'undefined') {
      load()
      return () => { cancelled = true }
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      observer.disconnect()
      load()
    }, { rootMargin: '160px' })
    observer.observe(element)
    return () => { cancelled = true; observer.disconnect() }
  }, [assetId, count, loadFrames])

  const visibleFrames = frames?.filter((url) => !failedFrames.includes(url))
  const loadingFrames = Boolean(loadFrames && frames === null)
  function renderMedia(cardId?: string): ReactNode {
    if (visibleFrames?.length) {
      return (
        <span className="roll-timeline-filmstrip" data-testid={cardId && `roll-filmstrip-${cardId}`}>
          {visibleFrames.map((url) => (
            <img key={url} src={url} alt="" decoding="async" draggable={false}
              onError={cardId ? () => setFailedFrames((failed) => [...failed, url]) : undefined} />
          ))}
        </span>
      )
    }
    if (preview?.stillUrl && !failedStill) {
      return <img className="roll-timeline-media" data-testid={cardId && `roll-still-${cardId}`}
        src={preview.stillUrl} alt="" loading="lazy" decoding="async" draggable={false}
        onError={cardId ? () => setFailedStill(true) : undefined} />
    }
    if (preview && !failedVideo && !loadingFrames) {
      return <video className="roll-timeline-media" data-testid={cardId && `roll-video-frame-${cardId}`}
        src={`${preview.videoUrl}#t=0.1`} preload="metadata" muted playsInline aria-hidden="true"
        onError={cardId ? () => setFailedVideo(true) : undefined} />
    }
    return (
      <span className="roll-timeline-placeholder">
        <FilmStrip className="size-5" aria-hidden="true" />
        {!loadingFrames && <span>{t(preview ? 'production.roll.previewUnavailable' : 'production.roll.unshot')}</span>}
      </span>
    )
  }
  return (
    <>
      <span ref={media} className="roll-timeline-media-layer">{renderMedia(id)}</span>
      {renderDragPreview?.(<span className="roll-timeline-media-layer">{renderMedia()}</span>)}
    </>
  )
}

const multiFrameWidths = [240, 360, 480, 610, 720]

function DropHalf({ id, edge }: { id: string; edge: Placement['edge'] }) {
  const { setNodeRef } = useDroppable({ id: `${id}:${edge}`, data: { targetId: id, edge } })
  return <span ref={setNodeRef} aria-hidden="true" className={`roll-timeline-drop-${edge}`} />
}

function TimelineCard({
  clip, width, active, sortable, insertion, overlayHost, onSelect, onArrowMove,
}: {
  clip: Clip
  width: number
  active: boolean
  sortable: boolean
  insertion: { edge: Placement['edge']; index: number } | undefined
  overlayHost: RefObject<HTMLElement | null>
  onSelect(): void
  onArrowMove(direction: -1 | 1): void
}) {
  const { t } = useTranslation()
  const { listeners, isDragging, setNodeRef, setActivatorNodeRef } = useDraggable({
    id: clip.id,
    disabled: !sortable,
  })
  const moveLabel = t('production.roll.reorder', { name: clip.name })
  const menuLabel = t('production.roll.menu', { name: clip.name })
  const overBudgetLabel = t('production.roll.overBudget')
  const frameCount = 1 + multiFrameWidths.filter((minimumWidth) => width >= minimumWidth).length
  const dragPreviewHost = isDragging ? overlayHost.current : null
  const renderLabel = (id?: string) => (
    <span className="roll-timeline-label" data-testid={id && `roll-label-${id}`}>
      <span className="roll-timeline-index">#{String(clip.index + 1).padStart(2, '0')}</span>
      <span className="roll-timeline-name">{clip.name}</span>
      {clip.overBudget && (
        <span role="img" aria-label={overBudgetLabel} title={overBudgetLabel}
          className="roll-timeline-warning" data-testid={id && `roll-over-budget-${id}`}>
          <Warning className="size-3.5" aria-hidden="true" />
        </span>
      )}
    </span>
  )

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        ref={setNodeRef}
        data-testid={`roll-card-${clip.id}`}
        data-start-ms={clip.startMs}
        data-end-ms={clip.endMs}
        data-dragging={isDragging ? '' : undefined}
        aria-current={active ? 'true' : undefined}
        style={{ width }}
        className={cn('roll-timeline-card', clip.durationMs === 0 && 'roll-timeline-card-untimed',
          isDragging && 'opacity-40')}
        onClick={(event) => {
          if (event.target === event.currentTarget) onSelect()
        }}
      >
        <button
          {...listeners}
          ref={setActivatorNodeRef}
          type="button"
          className={cn('roll-timeline-preview', sortable && 'roll-timeline-preview-sortable')}
          aria-label={clip.name}
          aria-description={[clip.overBudget && overBudgetLabel, sortable && moveLabel].filter(Boolean).join('. ') || undefined}
          aria-haspopup="menu"
          aria-keyshortcuts={sortable ? 'Shift+F10 ArrowLeft ArrowRight' : 'Shift+F10'}
          title={clip.name}
          data-testid={`roll-select-${clip.id}`}
          onClick={onSelect}
          onKeyDown={(event) => {
            if (sortable && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
              event.preventDefault()
              onArrowMove(event.key === 'ArrowLeft' ? -1 : 1)
              return
            }
            if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
            event.preventDefault()
            const { left, top } = event.currentTarget.getBoundingClientRect()
            event.currentTarget.dispatchEvent(new MouseEvent('contextmenu', {
              bubbles: true, cancelable: true, button: 2, clientX: left + 8, clientY: top + 20,
            }))
          }}
        >
          <PreviewFrames
            key={`${clip.preview?.videoAssetId}:${clip.preview?.videoUrl}:${clip.preview?.stillUrl}:${frameCount}`}
            id={clip.id}
            preview={clip.preview}
            count={frameCount}
            renderDragPreview={dragPreviewHost ? (media) => createPortal(
              <DragOverlay dropAnimation={null} zIndex={3} style={{ pointerEvents: 'none' }}>
                <div
                  aria-hidden="true"
                  className={cn('roll-timeline-preview roll-timeline-drag-preview',
                    clip.durationMs === 0 && 'roll-timeline-card-untimed')}
                  data-testid="roll-timeline-drag-preview"
                >
                  {media}
                  {renderLabel()}
                </div>
              </DragOverlay>,
              dragPreviewHost,
            ) : undefined}
          />
          {renderLabel(clip.id)}
        </button>
        {clip.editor}
        {sortable && <><DropHalf id={clip.id} edge="before" /><DropHalf id={clip.id} edge="after" /></>}
        {insertion && (
          <span
            className={`roll-timeline-insertion roll-timeline-insertion-${insertion.edge}`}
            data-testid="roll-timeline-insertion"
          >
            <span>{t('production.roll.insertion', { index: insertion.index + 1 })}</span>
          </span>
        )}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50 outline-none" side="bottom" align="start" sideOffset={4}>
          <ContextMenu.Popup
            aria-label={menuLabel}
            className="t-dropdown min-w-40 origin-(--transform-origin) rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none"
          >
            {clip.menu}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

function dropPlacement(event: DragEndEvent | DragOverEvent): Placement | null {
  return (event.over?.data.current as Placement | undefined) ?? null
}

function PlaybackWindow({
  frame, title, label, moveLabel, resizeLabel, closeLabel, onFrameChange, onClose, children,
}: {
  frame: PlayerFrame
  title: string
  label: string
  moveLabel: string
  resizeLabel: string
  closeLabel: string
  onFrameChange(frame: PlayerFrame): void
  onClose(): void
  children: ReactNode
}) {
  const gesture = useRef<PlayerGesture | null>(null)
  const moveBy = (dx: number, dy: number) => onFrameChange(clampPlayerFrame({
    ...frame,
    left: frame.left + dx,
    top: frame.top + dy,
  }))
  const resizeBy = (dx: number, dy: number) => onFrameChange(clampPlayerFrame({
    ...frame,
    width: frame.width + dx,
    height: frame.height + dy,
  }))
  const beginGesture = (kind: PlayerGesture['kind'], event: PointerEvent) => {
    if (event.button !== 0) return
    gesture.current = {
      kind,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      frame,
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const moveGesture = (event: PointerEvent) => {
    const active = gesture.current
    if (!active || active.pointerId !== event.pointerId) return
    const dx = event.clientX - active.clientX
    const dy = event.clientY - active.clientY
    if (active.kind === 'move') {
      onFrameChange(clampPlayerFrame({
        ...active.frame,
        left: active.frame.left + dx,
        top: active.frame.top + dy,
      }))
    } else {
      onFrameChange(clampPlayerFrame({
        ...active.frame,
        width: active.frame.width + dx,
        height: active.frame.height + dy,
      }))
    }
  }
  const endGesture = (event: PointerEvent) => {
    if (gesture.current?.pointerId !== event.pointerId) return
    gesture.current = null
  }
  return createPortal(
    <div
      className="roll-timeline-player"
      data-testid="roll-timeline-player"
      role="dialog"
      aria-label={label}
      style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
    >
      <div
        className="roll-timeline-player-header"
        data-testid="roll-player-drag-handle"
        role="group"
        tabIndex={0}
        aria-label={moveLabel}
        title={moveLabel}
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest('button')) return
          beginGesture('move', event)
        }}
        onPointerMove={moveGesture}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onLostPointerCapture={() => { gesture.current = null }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 24 : 8
          const delta = {
            ArrowLeft: [-step, 0], ArrowRight: [step, 0],
            ArrowUp: [0, -step], ArrowDown: [0, step],
          }[event.key]
          if (!delta) return
          event.preventDefault()
          moveBy(delta[0]!, delta[1]!)
        }}
      >
        <DotsSixVertical className="size-4 shrink-0" aria-hidden="true" />
        <span className="truncate">{title}</span>
        <button type="button" className="roll-timeline-icon"
          aria-label={closeLabel} title={closeLabel}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={onClose}>
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="roll-timeline-player-body">{children}</div>
      <button
        type="button"
        className="roll-timeline-player-resize"
        data-testid="roll-player-resize"
        aria-label={resizeLabel}
        title={resizeLabel}
        onPointerDown={(event) => beginGesture('resize', event)}
        onPointerMove={moveGesture}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onLostPointerCapture={() => { gesture.current = null }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 24 : 8
          const delta = {
            ArrowLeft: [-step, 0], ArrowRight: [step, 0],
            ArrowUp: [0, -step], ArrowDown: [0, step],
          }[event.key]
          if (!delta) return
          event.preventDefault()
          resizeBy(delta[0]!, delta[1]!)
        }}
      />
    </div>,
    document.body,
  )
}

export function RollTimeline({
  items, activeId, canUndo, canRedo, onUndo, onRedo, onSelect, onAdd, onMove,
}: {
  items: RollTimelineItem[]
  activeId: string | null
  canUndo: boolean
  canRedo: boolean
  onUndo(): void
  onRedo(): void
  onSelect(id: string): void
  onAdd(): void
  onMove(id: string, targetId: string, placement: Placement['edge']): boolean
}) {
  const { t } = useTranslation()
  const timeline = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const handleDrag = useRef<{ pointerId: number; offsetX: number } | null>(null)
  const zoomScrollLeft = useRef<number | undefined>(undefined)
  const [viewportWidth, setViewportWidth] = useState(0)
  const [zoomPercent, setZoomPercent] = useState(DEFAULT_ZOOM_PERCENT)
  const [head, setHead] = useState<Playhead>()
  const [playing, setPlaying] = useState(false)
  const [playerOpen, setPlayerOpen] = useState(false)
  const [playerFrame, setPlayerFrame] = useState<PlayerFrame>()
  const [failedPlaybackUrl, setFailedPlaybackUrl] = useState<string>()
  const [draggedId, setDraggedId] = useState<string>()
  const [placement, setPlacement] = useState<Placement | null>(null)
  const [moveAnnouncement, setMoveAnnouncement] = useState('')
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const hasClips = items.length > 0
  useEffect(() => {
    const element = scroller.current
    if (!element) return
    const measure = () => setViewportWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasClips])

  const { clips, timed, untimed, totalMs } = useMemo(() => {
    let duration = 0
    const arranged = items.map((item, index): Clip => {
      const startMs = duration
      duration += item.durationMs
      return { ...item, index, startMs, endMs: duration }
    })
    return {
      clips: arranged,
      timed: arranged.filter((clip) => clip.durationMs > 0),
      untimed: arranged.filter((clip) => clip.durationMs === 0),
      totalMs: duration,
    }
  }, [items])
  const active = clips.find((clip) => clip.id === activeId)
  const headClip = head?.selectionId === activeId ? clips.find((clip) => clip.id === head.clipId) : undefined
  const currentMs = head && headClip
    ? headClip.startMs + Math.min(headClip.durationMs, head.offsetMs)
    : active?.startMs ?? 0
  const playbackClip = playerOpen ? clipAt(timed, currentMs) : undefined
  const playbackUrl = playbackClip?.preview?.videoUrl
  const playbackMounted = Boolean(playerOpen && playerFrame)
  const position = useRef(currentMs)
  useLayoutEffect(() => { position.current = currentMs }, [currentMs])
  const shortestMs = timed.reduce((shortest, clip) => Math.min(shortest, clip.durationMs), Infinity)
  const fitScale = Math.min(64, Math.max(36, viewportWidth / Math.max(totalMs / 1000 + 3, 10)))
  const zoom = zoomPercent / DEFAULT_ZOOM_PERCENT
  const pxPerSec = Math.max(fitScale, 124000 / Math.max(100, shortestMs)) * zoom
  const toPixels = (ms: number) => ms * pxPerSec / 1000
  const rulerSeconds = Math.ceil(Math.max(totalMs / 1000 + 2, viewportWidth / pxPerSec))
  const rulerStep = Math.max(1, Math.floor(120 / pxPerSec), Math.ceil(rulerSeconds / 600))
  const zoomProgress = (zoomPercent - MIN_ZOOM_PERCENT) / (MAX_ZOOM_PERCENT - MIN_ZOOM_PERCENT) * 100
  const resetZoomLabel = t('production.editor.zoomToPercent', { percent: DEFAULT_ZOOM_PERCENT })

  const changeZoom = (requestedPercent: number) => {
    const nextPercent = clamp(requestedPercent, MIN_ZOOM_PERCENT, MAX_ZOOM_PERCENT)
    if (nextPercent === zoomPercent) return
    const element = scroller.current
    if (element && totalMs > 0) {
      const { clientWidth, scrollLeft } = element
      const playheadOffset = toPixels(currentMs) - scrollLeft
      const anchorOffset = playheadOffset >= 0 && playheadOffset < clientWidth ? playheadOffset : clientWidth / 2
      zoomScrollLeft.current = Math.max(0, (scrollLeft + anchorOffset) * nextPercent / zoomPercent - anchorOffset)
    }
    setZoomPercent(nextPercent)
  }

  useLayoutEffect(() => {
    if (scroller.current && zoomScrollLeft.current !== undefined) {
      scroller.current.scrollLeft = zoomScrollLeft.current
    }
    zoomScrollLeft.current = undefined
  }, [zoomPercent])

  useLayoutEffect(() => {
    if (!playerOpen || playerFrame) return
    const width = Math.min(420, Math.max(PLAYER_MIN_WIDTH, window.innerWidth - PLAYER_VIEWPORT_GAP * 2))
    const height = Math.min(
      Math.round(width * 9 / 16) + 38,
      Math.max(PLAYER_MIN_HEIGHT, window.innerHeight - PLAYER_VIEWPORT_GAP * 2),
    )
    const timelineBounds = timeline.current?.getBoundingClientRect()
    setPlayerFrame(clampPlayerFrame({
      width,
      height,
      left: (timelineBounds?.right ?? window.innerWidth) - width - 16,
      top: (timelineBounds?.bottom ?? 0) + 8,
    }))
  }, [playerOpen, playerFrame])

  useEffect(() => {
    if (!playerOpen) return
    const keepVisible = () => setPlayerFrame((frame) => frame ? clampPlayerFrame(frame) : frame)
    window.addEventListener('resize', keepVisible)
    return () => window.removeEventListener('resize', keepVisible)
  }, [playerOpen])

  useEffect(() => {
    const element = scroller.current
    const selected = element?.querySelector('[aria-current="true"]')
    if (!element || !selected) return
    const viewport = element.getBoundingClientRect()
    const card = selected.getBoundingClientRect()
    if (card.left < viewport.left) element.scrollLeft += card.left - viewport.left
    else if (card.right > viewport.right) {
      element.scrollLeft += Math.min(card.left - viewport.left, card.right - viewport.right)
    }
  }, [activeId])

  useEffect(() => {
    const media = video.current
    if (!media || !playbackClip) return
    let cancelled = false
    const alignMedia = () => {
      const target = Math.max(0, (position.current - playbackClip.startMs) / 1000)
      const bounded = Number.isFinite(media.duration) ? Math.min(media.duration, target) : target
      if (Math.abs(media.currentTime - bounded) > 0.2) media.currentTime = bounded
      if (playing) {
        void media.play().catch(() => { if (!cancelled) setFailedPlaybackUrl(playbackClip.preview!.videoUrl) })
      } else {
        media.pause()
      }
    }
    if (media.readyState >= 1) alignMedia()
    else media.addEventListener('loadedmetadata', alignMedia, { once: true })
    return () => {
      cancelled = true
      media.removeEventListener('loadedmetadata', alignMedia)
    }
  }, [playbackClip?.id, playbackClip?.startMs, playbackMounted, playbackUrl, playing])

  useEffect(() => {
    if (!playing || !playbackClip) return
    let previous: number | undefined
    let request: number
    const advance = (now: number) => {
      const elapsed = previous === undefined ? 0 : Math.min(100, now - previous)
      previous = now
      const current = position.current
      const media = video.current
      const sourceEnded = media && (media.ended || current - playbackClip.startMs >= media.duration * 1000)
      const useMediaTime = media && playbackUrl !== failedPlaybackUrl && !sourceEnded
      const next = Math.min(playbackClip.endMs, useMediaTime
        ? Math.max(current, playbackClip.startMs + media.currentTime * 1000)
        : current + elapsed)
      if (next !== current) {
        const nextClip = clipAt(timed, next)!
        position.current = next
        setHead({ clipId: nextClip.id, selectionId: activeId, offsetMs: next - nextClip.startMs })
      }
      if (next >= totalMs) setPlaying(false)
      else if (next < playbackClip.endMs) request = requestAnimationFrame(advance)
    }
    request = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(request)
  }, [activeId, failedPlaybackUrl, playbackClip, playbackUrl, playing, timed, totalMs])

  useEffect(() => {
    const element = scroller.current
    if (!playing || !element || !element.clientWidth) return
    const x = (currentMs * pxPerSec) / 1000
    if (x < element.scrollLeft || x > element.scrollLeft + element.clientWidth - 24) {
      element.scrollLeft = Math.max(0, x - 24)
    }
  }, [currentMs, playing, pxPerSec])

  const togglePlayback = () => {
    if (playing) {
      setPlaying(false)
      return
    }
    if (currentMs >= totalMs && timed[0]) {
      setHead({ clipId: timed[0].id, selectionId: activeId, offsetMs: 0 })
    }
    setFailedPlaybackUrl(undefined)
    setPlayerOpen(true)
    setPlaying(true)
  }

  const scrub = (ms: number, select = true) => {
    const at = Math.min(totalMs, Math.max(0, ms))
    const clip = clipAt(timed, at)
    if (!clip) return
    setPlaying(false)
    setHead({ clipId: clip.id, selectionId: select ? clip.id : activeId, offsetMs: at - clip.startMs })
    if (clip.id === playbackClip?.id) {
      const media = video.current
      if (media && media.readyState >= 1) {
        const target = (at - clip.startMs) / 1000
        media.currentTime = Number.isFinite(media.duration) ? Math.min(media.duration, target) : target
      }
    }
    if (select && clip.id !== activeId) onSelect(clip.id)
  }
  const scrubFromPointer = (event: PointerEvent, done: boolean) => {
    const drag = handleDrag.current
    const bounds = ruler.current?.getBoundingClientRect()
    if (!drag || drag.pointerId !== event.pointerId || !bounds) return
    const offset = event.clientX - bounds.left - drag.offsetX
    scrub(Math.round(offset / pxPerSec * 10) * 100, done)
    if (done) handleDrag.current = null
  }
  const scrubWithKeyboard = (event: KeyboardEvent) => {
    const times: Record<string, number> = {
      ArrowLeft: currentMs - 100, ArrowRight: currentMs + 100,
      ArrowDown: currentMs - 100, ArrowUp: currentMs + 100, Home: 0, End: totalMs,
    }
    const nextTime = times[event.key]
    if (typeof nextTime !== 'number') return
    event.preventDefault()
    scrub(nextTime)
  }
  const currentPlacement = (id: string, target: Placement | null) => {
    if (!target || id === target.targetId) return undefined
    const from = clips.find((clip) => clip.id === id)?.index
    const to = clips.find((clip) => clip.id === target.targetId)?.index
    if (from === undefined || to === undefined) return undefined
    const index = to + (target.edge === 'after' ? 1 : 0) - (from < to ? 1 : 0)
    return index === from ? undefined : { edge: target.edge, index }
  }
  const clearDrag = () => {
    setDraggedId(undefined)
    setPlacement(null)
  }
  const renderCard = (clip: Clip) => (
    <TimelineCard
      key={clip.id}
      clip={clip}
      width={clip.durationMs ? toPixels(clip.durationMs) : 154 * zoom}
      active={clip.id === activeId}
      sortable={clips.length > 1}
      insertion={draggedId && placement?.targetId === clip.id ? currentPlacement(draggedId, placement) : undefined}
      overlayHost={timeline}
      onSelect={() => {
        setPlaying(false)
        setHead(undefined)
        onSelect(clip.id)
      }}
      onArrowMove={(direction) => {
        const target = clips[clip.index + direction]
        if (target && onMove(clip.id, target.id, direction === -1 ? 'before' : 'after')) {
          setMoveAnnouncement(t('production.roll.moved', { name: clip.name, index: target.index + 1 }))
        }
      }}
    />
  )

  return (
    <section ref={timeline} aria-label={t('production.roll.strip')} data-testid="roll-strip" className="roll-timeline shrink-0">
      <span role="status" className="sr-only">{moveAnnouncement}</span>
      <div className="roll-timeline-toolbar-container">
        <div className="roll-timeline-toolbar">
          <div className="roll-timeline-actions flex min-w-0 items-center gap-1">
            <button type="button" data-testid="production-add-roll" className="roll-timeline-icon"
              aria-label={t('production.roll.add')} title={t('production.roll.add')} onClick={onAdd}>
              <Plus className="size-4" aria-hidden="true" />
            </button>
            <button type="button" disabled={!canUndo} className="roll-timeline-icon"
              aria-label={t('production.editor.undo')} title={t('production.editor.undo')} onClick={onUndo}>
              <ArrowArcLeft className="size-4" aria-hidden="true" />
            </button>
            <button type="button" disabled={!canRedo} className="roll-timeline-icon"
              aria-label={t('production.editor.redo')} title={t('production.editor.redo')} onClick={onRedo}>
              <ArrowArcRight className="size-4" aria-hidden="true" />
            </button>
            <button type="button" disabled={totalMs === 0} className="roll-timeline-icon"
              data-testid="roll-timeline-play"
              aria-label={t(playing ? 'production.roll.pause' : 'production.roll.play')}
              title={t(playing ? 'production.roll.pause' : 'production.roll.play')}
              onClick={togglePlayback}>
              {playing ? <Pause className="size-4" weight="fill" /> : <Play className="size-4" weight="fill" />}
            </button>
          </div>
          <output className="roll-timeline-clock" data-testid="roll-timeline-time">
            <strong>{timecode(currentMs)}</strong><span aria-hidden="true"> / </span>{timecode(totalMs)}
          </output>
          {hasClips && (
            <div className="roll-timeline-zoom">
              <MagnifyingGlass className="size-3.5 shrink-0" aria-hidden="true" />
              <input
                className="roll-timeline-zoom-slider"
                type="range"
                min={MIN_ZOOM_PERCENT}
                max={MAX_ZOOM_PERCENT}
                step={1}
                value={zoomPercent}
                aria-label={t('production.roll.zoom')}
                aria-valuetext={`${zoomPercent}%`}
                style={{ '--roll-zoom-progress': `${zoomProgress}%` } as CSSProperties}
                onChange={(event) => changeZoom(event.currentTarget.valueAsNumber)}
              />
              <button type="button" className="roll-timeline-icon roll-timeline-zoom-value"
                aria-label={`${zoomPercent}% · ${resetZoomLabel}`} title={resetZoomLabel}
                onClick={() => changeZoom(DEFAULT_ZOOM_PERCENT)}>
                {zoomPercent}%
              </button>
            </div>
          )}
        </div>
      </div>
      {hasClips && (
        <DndContext
          sensors={sensors}
          collisionDetection={pointerWithin}
          onDragStart={({ active: source }) => {
            setPlaying(false)
            setDraggedId(String(source.id))
          }}
          onDragOver={(event) => setPlacement(dropPlacement(event))}
          onDragCancel={clearDrag}
          onDragEnd={(event) => {
            const target = dropPlacement(event)
            const sourceId = String(event.active.id)
            if (target && currentPlacement(sourceId, target)) onMove(sourceId, target.targetId, target.edge)
            clearDrag()
          }}
        >
          <div className="roll-timeline-grid">
            <div className="roll-timeline-track-header" aria-hidden="true">
              <div className="roll-timeline-track-icon"><FilmStrip className="size-3.5" /></div>
            </div>
            <div className="roll-timeline-scroll" ref={scroller}>
              <div
                className="roll-timeline-scale"
                style={{
                  width: rulerSeconds * pxPerSec,
                  '--roll-grid-step': `${pxPerSec * rulerStep}px`,
                } as CSSProperties}
              >
                <div
                  ref={ruler}
                  className="roll-timeline-ruler"
                  role="slider"
                  tabIndex={timed.length ? 0 : -1}
                  aria-label={t('production.roll.scrub')}
                  aria-valuemin={0}
                  aria-valuemax={totalMs}
                  aria-valuenow={currentMs}
                  aria-valuetext={timecode(currentMs)}
                  onClick={(event) => scrub(Math.round((event.clientX - event.currentTarget.getBoundingClientRect().left) / pxPerSec * 10) * 100)}
                  onKeyDown={scrubWithKeyboard}
                >
                  {Array.from({ length: Math.ceil(rulerSeconds / rulerStep) }, (_, index) => {
                    const seconds = index * rulerStep
                    return (
                      <span key={seconds} aria-hidden="true" className="roll-timeline-stamp"
                        style={{ left: toPixels(seconds * 1000) }}>
                        {rulerStamp(seconds)}
                      </span>
                    )
                  })}
                </div>
                <div className="roll-timeline-clips" data-testid="roll-strip-frames">
                  {timed.map(renderCard)}
                </div>
                {timed.length > 0 && (
                  <span className="roll-timeline-playhead" style={{ left: toPixels(currentMs) }} aria-hidden="true">
                    <span
                      className="roll-timeline-playhead-handle"
                      data-testid="roll-playhead-handle"
                      onPointerDown={(event) => {
                        if (event.button !== 0 || !ruler.current) return
                        event.preventDefault()
                        setPlaying(false)
                        ruler.current.focus({ preventScroll: true })
                        handleDrag.current = {
                          pointerId: event.pointerId,
                          offsetX: event.clientX - ruler.current.getBoundingClientRect().left - toPixels(currentMs),
                        }
                        event.currentTarget.setPointerCapture?.(event.pointerId)
                      }}
                      onPointerMove={(event) => scrubFromPointer(event, false)}
                      onPointerUp={(event) => scrubFromPointer(event, true)}
                      onLostPointerCapture={() => { handleDrag.current = null }}
                    />
                  </span>
                )}
              </div>
            </div>
          </div>
          {untimed.length > 0 && (
            <div className="roll-timeline-untimed">
              <span>{t('production.roll.untimed')}</span>
              <div className="roll-timeline-untimed-cards">{untimed.map(renderCard)}</div>
            </div>
          )}
        </DndContext>
      )}
      {playbackClip && playerFrame && (
        <PlaybackWindow
          frame={playerFrame}
          title={playbackClip.name}
          label={t('production.roll.playbackPreview')}
          moveLabel={t('production.roll.movePreview')}
          resizeLabel={t('production.roll.resizePreview')}
          closeLabel={t('common.close')}
          onFrameChange={setPlayerFrame}
          onClose={() => {
            setPlaying(false)
            setPlayerOpen(false)
          }}
        >
          {playbackUrl && playbackUrl !== failedPlaybackUrl ? (
            <video key={playbackClip.id + playbackUrl} ref={video} src={playbackUrl} playsInline preload="auto"
              aria-label={playbackClip.name} onError={() => setFailedPlaybackUrl(playbackUrl)} />
          ) : (
            <div className="roll-timeline-player-empty">
              <FilmStrip className="size-5" aria-hidden="true" />
              {t(playbackUrl ? 'production.roll.previewUnavailable' : 'production.roll.unshot')}
            </div>
          )}
        </PlaybackWindow>
      )}
    </section>
  )
}
