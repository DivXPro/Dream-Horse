import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  CaretDown,
  CaretUp,
  Check,
  Circle,
  Cursor,
  DotsSixVertical,
  DotsThree as Ellipsis,
  Eye,
  EyeSlash,
  Images,
  LockKey,
  Path,
  Shapes,
  Square,
  StackSimple,
  TextT,
  Trash as Trash2,
  Triangle,
  UploadSimple,
  X,
} from '@phosphor-icons/react'
import {
  Ellipse,
  Group,
  Image as KonvaImage,
  Layer,
  Line,
  Rect,
  Stage,
  Text,
  Transformer,
} from 'react-konva'
import type Konva from 'konva'
import type { KonvaEventObject } from 'konva/lib/Node'
import { createId } from '@dreamloom/script-core'
import type {
  ProductionImageEditorDocument,
  ProductionImageEditorLayer,
  ProductionImageEditorPoint,
  ProductionImageEditorStroke,
  ProductionImageNode,
  ProductionImageNodeId,
} from '@dreamloom/script-core'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslation } from '@/i18n'
import { cn } from '@/lib/utils'
import { CanvasZoomControl } from './CanvasZoomControl.js'
import { useProductionFlow } from './flow-context.js'
import {
  appendEditorLayer,
  commitEditorLayerTransform,
  createEditorShapeLayer,
  createEditorTextLayer,
  createEditorVectorLayer,
  createImageEditorDocument,
  cropEditorFrame,
  editorBrushBounds,
  editorExportPixelRatio,
  editorBoundsIntersect,
  editorBoundsUnion,
  editorLayerWorldBounds,
  editorMarqueeBounds,
  editorSelectionBounds,
  editorVectorSegmentMidpoint,
  editorVectorWorldPoint,
  editorSnap,
  editorSnapResize,
  fitEditorImageLayer,
  insertEditorVectorAnchor,
  moveEditorLayer,
  moveEditorVectorAnchor,
  patchEditorLayer,
  removeEditorLayer,
  removeEditorVectorAnchor,
  reorderEditorLayer,
  updateEditorLayer,
  type EditorBounds,
} from './image-editor.js'
import { renderEditorBitmap } from './image-editor-bitmap.js'
import {
  patchProductionImageNode,
  productionImageDefaultName,
  productionImageNextDefaultName,
} from './image-nodes.js'
import {
  ImageEditorFrameProperties,
  ImageEditorLayerProperties,
  ImageEditorMultiSelectionProperties,
  type EditorAlignment,
  type EditorImageTool,
} from './ImageEditorProperties.js'

type EditorTool = 'select' | 'vector'

type ImageOption = {
  assetId: string
  label: string
  url: string
}

type LiveStroke = {
  layerId: string
  color: string
  width: number
  points: ProductionImageEditorPoint[]
  erasing?: boolean
}

const MIN_LAYER_SIZE = 24
const AUTO_SAVE_DELAY_MS = 800
const HISTORY_LIMIT = 100
const WORKSPACE_INSET = 96
const SNAP_DISTANCE = 8
const OVERLAY_PANEL = 'flex min-h-0 flex-col overflow-hidden rounded-xl border border-border/70 bg-background/95 shadow-lg'
const TEXT_FONT = 'Geist Variable, Arial, sans-serif'

const isEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  target.closest('input, textarea, select, [contenteditable="true"]') !== null

const isTextEditingTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  target.closest('textarea, input:not([type="range"]):not([type="color"]), [contenteditable="true"]') !== null

function flattenPoints(points: ProductionImageEditorPoint[]): number[] {
  if (points.length === 1 && points[0]) {
    return [points[0].x, points[0].y, points[0].x + 0.01, points[0].y]
  }
  return points.flatMap((point) => [point.x, point.y])
}

function EditorImageContent({ layer, image }: {
  layer: Extract<ProductionImageEditorLayer, { type: 'image' }>
  image: HTMLImageElement | null
}) {
  const { adjustments, eraserStrokes, pixelRemovals } = layer
  const bitmap = useMemo(
    () => image === null ? null : renderEditorBitmap(image, adjustments, eraserStrokes, pixelRemovals),
    [adjustments, eraserStrokes, image, pixelRemovals],
  )
  return (
    <Group id={`${layer.id}-content`} x={layer.flipX ? layer.width : 0} y={layer.flipY ? layer.height : 0}
      scaleX={layer.flipX ? -1 : 1} scaleY={layer.flipY ? -1 : 1}>
      <Rect width={layer.width} height={layer.height} fill={layer.background ?? 'transparent'} />
      {bitmap && <KonvaImage image={bitmap} width={layer.width} height={layer.height} />}
    </Group>
  )
}

function EditorTextContent({ layer }: {
  layer: Extract<ProductionImageEditorLayer, { type: 'text' }>
}) {
  const textRef = useRef<Konva.Text>(null)
  const [measuredHeight, setMeasuredHeight] = useState(layer.fontSize)
  useEffect(() => {
    const text = textRef.current
    if (text) setMeasuredHeight(text.height())
  }, [layer])
  const height = layer.height ?? measuredHeight
  return (
    <Group x={layer.flipX ? layer.width : 0} y={layer.flipY ? height : 0}
      scaleX={layer.flipX ? -1 : 1} scaleY={layer.flipY ? -1 : 1}>
      <Rect width={layer.width} height={height} fill={layer.background ?? 'transparent'} />
      <Text ref={textRef} text={layer.text} width={layer.width} {...(layer.height !== undefined ? { height: layer.height } : {})}
        fontSize={layer.fontSize} fill={layer.color} fontFamily={layer.fontFamily ?? TEXT_FONT}
        fontStyle={`${layer.italic ? 'italic ' : ''}${layer.fontWeight ?? 'normal'}`}
        lineHeight={layer.lineHeight ?? 1} letterSpacing={layer.letterSpacing ?? 0}
        align={layer.align ?? 'left'} verticalAlign={layer.verticalAlign ?? 'top'}
        shadowColor="rgba(0,0,0,0.55)" shadowBlur={6} shadowOffset={{ x: 0, y: 2 }} />
    </Group>
  )
}

function EditorShapeContent({ layer }: {
  layer: Extract<ProductionImageEditorLayer, { type: 'shape' }>
}) {
  const stroke = layer.stroke
  const strokeWidth = layer.strokeWidth ?? 0
  const style = {
    fill: layer.fill ?? 'transparent',
    ...(stroke ? { stroke, strokeWidth } : {}),
  }
  return (
    <Group x={layer.flipX ? layer.width : 0} y={layer.flipY ? layer.height : 0}
      scaleX={layer.flipX ? -1 : 1} scaleY={layer.flipY ? -1 : 1}>
      {layer.shape === 'rectangle' && (
        <Rect width={layer.width} height={layer.height}
          cornerRadius={layer.cornerRadius ?? 0} {...style} />
      )}
      {layer.shape === 'ellipse' && (
        <Ellipse x={layer.width / 2} y={layer.height / 2}
          radiusX={layer.width / 2} radiusY={layer.height / 2} {...style} />
      )}
      {layer.shape === 'triangle' && (
        <Line points={[layer.width / 2, 0, layer.width, layer.height, 0, layer.height]}
          closed lineJoin="round" {...style} />
      )}
    </Group>
  )
}

function EditorVectorContent({ layer }: {
  layer: Extract<ProductionImageEditorLayer, { type: 'vector' }>
}) {
  const points = flattenPoints(layer.points.map((point) => ({
    x: point.x * layer.width,
    y: point.y * layer.height,
  })))
  return (
    <Group x={layer.flipX ? layer.width : 0} y={layer.flipY ? layer.height : 0}
      scaleX={layer.flipX ? -1 : 1} scaleY={layer.flipY ? -1 : 1}>
      <Line points={points} closed={layer.closed === true}
        fill={layer.fill ?? 'transparent'} stroke={layer.stroke}
        strokeWidth={layer.strokeWidth} lineCap="round" lineJoin="round"
        tension={layer.tension ?? 0} />
    </Group>
  )
}

function SortableLayerRow({
  id,
  disabled,
  testId,
  activeId,
  index,
  activeIndex,
  className,
  children,
}: {
  id: string
  disabled: boolean
  testId: string
  activeId: string | null
  index: number
  activeIndex: number
  className: (state: {
    isDragging: boolean
    isOver: boolean
    isDropTarget: boolean
    insertAfter: boolean
  }) => string
  children: (handle: {
    dragHandleProps: ButtonHTMLAttributes<HTMLButtonElement>
    setActivatorNodeRef: (element: HTMLElement | null) => void
    isDropTarget: boolean
    insertAfter: boolean
  }) => ReactNode
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
    isOver,
  } = useSortable({ id, disabled })
  const isDropTarget = activeId !== null && activeId !== id && isOver && !isDragging
  const insertAfter = activeIndex < index
  return (
    <div
      ref={setNodeRef}
      data-testid={testId}
      className={className({ isDragging, isOver, isDropTarget, insertAfter })}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        ...(isDragging ? { zIndex: 2 } : {}),
      }}
    >
      {children({
        dragHandleProps: { ...attributes, ...listeners } as ButtonHTMLAttributes<HTMLButtonElement>,
        setActivatorNodeRef,
        isDropTarget,
        insertAfter,
      })}
    </div>
  )
}

export function ProductionImageEditor({
  source,
  sourcePosition,
}: {
  source: ProductionImageNode | null
  sourcePosition?: { x: number; y: number } | undefined
}) {
  const { t } = useTranslation()
  const flow = useProductionFlow()
  const { assetStore, session, currentRoll, closeImageEditor } = flow
  const [document, setDocument] = useState<ProductionImageEditorDocument | null>(null)
  const [selectedLayerIds, setSelectedLayerIds] = useState<string[]>([])
  const [tool, setTool] = useState<EditorTool>('select')
  const [imageTool, setImageTool] = useState<EditorImageTool | null>(null)
  const [pixelTolerance, setPixelTolerance] = useState(15)
  const [crop, setCrop] = useState<EditorBounds | null>(null)
  const [imagePickerOpen, setImagePickerOpen] = useState(false)
  const [uploadingImage, setUploadingImage] = useState(false)
  const [vectorDraft, setVectorDraft] = useState<ProductionImageEditorPoint[]>([])
  const [vectorPointer, setVectorPointer] = useState<ProductionImageEditorPoint | null>(null)
  const [selectedVectorAnchorIndex, setSelectedVectorAnchorIndex] = useState<number | null>(null)
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null })
  const [brushColor, setBrushColor] = useState('#ff5a3c')
  const [brushWidth, setBrushWidth] = useState(14)
  const [loading, setLoading] = useState(false)
  const [closing, setClosing] = useState(false)
  const [editingTextLayerId, setEditingTextLayerId] = useState<string | null>(null)
  const [viewport, setViewport] = useState({ width: 960, height: 640, fitWidth: 528, fitHeight: 568 })
  const [zoomPercent, setZoomPercent] = useState<number | null>(null)
  const [activeLayerId, setActiveLayerId] = useState<string | null>(null)
  const [dragLayerWidth, setDragLayerWidth] = useState<number | null>(null)
  const [liveStroke, setLiveStroke] = useState<LiveStroke | null>(null)
  const [marquee, setMarquee] = useState<EditorBounds | null>(null)
  const [imageRevision, setImageRevision] = useState(0)
  const canvasHostRef = useRef<HTMLDivElement>(null)
  const canvasFitRef = useRef<HTMLElement>(null)
  const stageRef = useRef<Konva.Stage>(null)
  const transformerRef = useRef<Konva.Transformer>(null)
  const frameGroupRef = useRef<Konva.Group>(null)
  const decorationsRef = useRef<Konva.Group>(null)
  const cropRectRef = useRef<Konva.Rect>(null)
  const selectionRectRef = useRef<Konva.Rect>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const inlineTextRef = useRef<HTMLTextAreaElement>(null)
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const documentRef = useRef<ProductionImageEditorDocument | null>(null)
  const historyRef = useRef<{
    undo: ProductionImageEditorDocument[]
    redo: ProductionImageEditorDocument[]
  }>({ undo: [], redo: [] })
  const historyGroupRef = useRef<{
    target: EventTarget | Konva.Node
    recorded: boolean
  } | null>(null)
  const sourceRef = useRef<ProductionImageNode | null>(source)
  const sourcePositionRef = useRef(sourcePosition)
  const initializedSourceKeyRef = useRef<string | null>(null)
  const targetNodeIdRef = useRef<ProductionImageNodeId | null>(null)
  const lastSavedSerializedRef = useRef('')
  const savePromiseRef = useRef<Promise<boolean> | null>(null)
  const autoSaveTimerRef = useRef<number | null>(null)
  const closingRef = useRef(false)
  const transformingRef = useRef(false)
  const resizeModifiersRef = useRef({ alt: false, shift: false })
  const draggingRef = useRef(false)
  const dragGroupRef = useRef<{
    primaryId: string
    positions: Map<string, ProductionImageEditorPoint>
    selectionOrigin: ProductionImageEditorPoint | undefined
  } | null>(null)
  const groupTransformRef = useRef<{
    origin: ProductionImageEditorPoint
    layers: { layer: ProductionImageEditorLayer; node: Konva.Node }[]
  } | null>(null)
  const marqueeRef = useRef<{
    pointerId: number
    start: ProductionImageEditorPoint
    current: ProductionImageEditorPoint
    additive: boolean
    moved: boolean
    bounds: DOMRect
  } | null>(null)
  const selectedLayerIdsRef = useRef<string[]>([])
  const vectorAnchorDraggingRef = useRef(false)
  const activeStrokeRef = useRef<{
    pointerId: number
    layerId: string
    color: string
    width: number
    points: ProductionImageEditorPoint[]
    erasing?: boolean
  } | null>(null)
  const vectorDraftRef = useRef<ProductionImageEditorPoint[]>([])
  const imageCacheRef = useRef(new Map<string, HTMLImageElement>())
  const restoreOpenerOnClose = useRef(false)

  const sourceId = source?.id ?? null
  const sourceAssetId = source?.imageAssetId ?? null
  const sourceIsComposite = source?.kind === 'composite'
  const sourceEditor = sourceIsComposite ? source?.editor : undefined

  sourceRef.current = source
  sourcePositionRef.current = sourcePosition

  useEffect(() => {
    if (sourceId === null) return
    restoreOpenerOnClose.current = false
    const previous = window.document.activeElement
    const app = window.document.getElementById('root')
    const wasInert = app?.inert ?? false
    if (app) app.inert = true
    overlayRef.current?.focus({ preventScroll: true })
    return () => {
      if (app) app.inert = wasInert
      if (restoreOpenerOnClose.current && previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [sourceId])

  const selectLayerIds = useCallback((layerIds: string[]) => {
    const next = [...new Set(layerIds)]
    selectedLayerIdsRef.current = next
    setSelectedLayerIds(next)
  }, [])

  const initializeDocument = useCallback(
    (next: ProductionImageEditorDocument) => {
      documentRef.current = next
      lastSavedSerializedRef.current = JSON.stringify(next)
      targetNodeIdRef.current = sourceIsComposite ? sourceId : null
      historyRef.current = { undo: [], redo: [] }
      historyGroupRef.current = null
      setDocument(next)
      selectLayerIds([])
      setEditingTextLayerId(null)
      setZoomPercent(null)
      setTool('select')
      setImageTool(null)
      setCrop(null)
      setImagePickerOpen(false)
      vectorDraftRef.current = []
      setVectorDraft([])
      setVectorPointer(null)
      setSelectedVectorAnchorIndex(null)
      setGuides({ x: null, y: null })
    },
    [selectLayerIds, sourceIsComposite, sourceId],
  )

  useEffect(() => {
    const sourceKey = sourceId
    if (sourceId === null) {
      initializedSourceKeyRef.current = null
      documentRef.current = null
      setDocument(null)
      selectLayerIds([])
      setEditingTextLayerId(null)
      return
    }
    if (initializedSourceKeyRef.current === sourceKey) return
    initializedSourceKeyRef.current = sourceKey
    if (sourceEditor) {
      initializeDocument(sourceEditor)
      setLoading(false)
      return
    }
    if (sourceAssetId === null) {
      documentRef.current = null
      setDocument(null)
      selectLayerIds([])
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    const image = new window.Image()
    image.crossOrigin = 'anonymous'
    const finish = (width: number, height: number) => {
      if (!active) return
      const next = createImageEditorDocument({
        sourceAssetId,
        sourceNodeId: sourceId,
        width,
        height,
      })
      initializeDocument(next)
      setLoading(false)
    }
    image.onload = () => finish(image.naturalWidth, image.naturalHeight)
    image.onerror = () => finish(1024, 1024)
    image.src = assetStore.url(sourceAssetId)
    return () => {
      active = false
      image.onload = null
      image.onerror = null
    }
  }, [assetStore, initializeDocument, selectLayerIds, sourceAssetId, sourceEditor, sourceId])

  const hasDocument = document !== null
  useEffect(() => {
    const host = canvasHostRef.current
    const fit = canvasFitRef.current
    if (!host || !fit || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const { width, height } = host.getBoundingClientRect()
      const { width: fitWidth, height: fitHeight } = fit.getBoundingClientRect()
      if (width > 0 && height > 0) setViewport({ width, height, fitWidth, fitHeight })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    observer.observe(fit)
    return () => observer.disconnect()
  }, [hasDocument, loading, sourceId])

  useEffect(() => {
    if (editingTextLayerId === null) return
    const frame = window.requestAnimationFrame(() => {
      inlineTextRef.current?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [editingTextLayerId])

  const documentSize = document
    ? { width: document.width, height: document.height }
    : { width: 1, height: 1 }
  const workspaceInset = Math.max(
    24,
    Math.min(WORKSPACE_INSET, viewport.fitWidth / 4, viewport.fitHeight / 4),
  )
  const fitViewScale = Math.max(
    0.01,
    Math.min(
      Math.max(1, viewport.fitWidth - workspaceInset * 2) / documentSize.width,
      Math.max(1, viewport.fitHeight - workspaceInset * 2) / documentSize.height,
      1,
    ),
  )
  const viewScale = zoomPercent === null
    ? fitViewScale
    : Math.max(0.01, zoomPercent / 100)
  const fitToCanvas = useCallback(() => setZoomPercent(null), [])
  const setCanvasZoom = useCallback((next: number) => {
    setZoomPercent(Math.max(5, Math.min(400, Math.round(next * 100))))
  }, [])
  const displayWidth = documentSize.width * viewScale
  const displayHeight = documentSize.height * viewScale
  const offsetX = (viewport.width - displayWidth) / 2
  const offsetY = (viewport.height - displayHeight) / 2

  const imageAssetIds = useMemo(
    () =>
      [
        ...new Set(
          (document?.layers ?? []).flatMap((layer) =>
            layer.type === 'image' ? [layer.assetId] : [],
          ),
        ),
      ].sort(),
    [document?.layers],
  )

  useEffect(() => {
    if (imageAssetIds.length === 0 || typeof window === 'undefined') return
    let active = true
    for (const assetId of imageAssetIds) {
      if (imageCacheRef.current.has(assetId)) continue
      const image = new window.Image()
      image.crossOrigin = 'anonymous'
      image.onload = () => {
        if (!active) return
        imageCacheRef.current.set(assetId, image)
        setImageRevision((value) => value + 1)
      }
      image.onerror = () => {
        // Keep the layer selectable even if the bitmap cannot be decoded.
      }
      image.src = assetStore.url(assetId)
    }
    return () => {
      active = false
    }
  }, [assetStore, imageAssetIds])

  const selectedLayerId = selectedLayerIds.at(-1) ?? null
  const selectedLayerIdsSet = useMemo(
    () => new Set(selectedLayerIds),
    [selectedLayerIds],
  )
  const selectedLayer =
    document?.layers.find((layer) => layer.id === selectedLayerId) ?? null
  const selectedLayers = useMemo(
    () => document?.layers.filter((layer) => selectedLayerIdsSet.has(layer.id)) ?? [],
    [document?.layers, selectedLayerIdsSet],
  )
  const transformableLayers = useMemo(
    () => selectedLayers.filter((layer) =>
      !layer.locked && !layer.hidden && (layer.type !== 'brush' || layer.strokes.length > 0),
    ),
    [selectedLayers],
  )
  const groupTransformEnabled = crop === null && tool === 'select' && imageTool === null &&
    transformableLayers.length > 1
  const selectedVectorLayer =
    selectedLayerIds.length === 1 &&
    selectedLayer?.type === 'vector' &&
    selectedLayer.hidden !== true &&
    selectedLayer.locked !== true
      ? selectedLayer
      : null
  const editingTextLayer =
    document?.layers.find(
      (
        layer,
      ): layer is Extract<ProductionImageEditorLayer, { type: 'text' }> =>
        layer.id === editingTextLayerId && layer.type === 'text',
    ) ?? null

  useEffect(() => {
    if (
      selectedVectorLayer === null ||
      selectedVectorAnchorIndex === null ||
      selectedVectorAnchorIndex >= selectedVectorLayer.points.length
    ) {
      setSelectedVectorAnchorIndex(null)
    }
  }, [selectedVectorAnchorIndex, selectedVectorLayer])

  useLayoutEffect(() => {
    const transformer = transformerRef.current
    const stage = stageRef.current
    if (!transformer || !stage) return
    if (groupTransformRef.current || dragGroupRef.current) return
    if (crop !== null && cropRectRef.current) {
      transformer.nodes([cropRectRef.current])
      transformer.getLayer()?.batchDraw()
      return
    }
    const selection = selectionRectRef.current
    if (groupTransformEnabled && selection) {
      const parent = frameGroupRef.current
      const bounds = editorBoundsUnion(transformableLayers.map((layer) => {
        const node = stage.findOne(`#${layer.id}`)
        return parent && node
          ? node.getClientRect({ relativeTo: parent, skipShadow: true })
          : editorLayerWorldBounds(layer)
      }))
      if (bounds) {
        selection.setAttrs({ ...bounds, scaleX: 1, scaleY: 1, rotation: 0 })
        transformer.nodes([selection])
        transformer.getLayer()?.batchDraw()
        return
      }
    }
    if (
      tool !== 'select' ||
      imageTool !== null ||
      selectedLayerIds.length !== 1 ||
      selectedLayerId === null ||
      selectedVectorAnchorIndex !== null ||
      editingTextLayerId === selectedLayerId ||
      selectedLayer?.hidden === true ||
      selectedLayer?.locked === true ||
      (selectedLayer?.type === 'brush' && selectedLayer.strokes.length === 0)
    ) {
      transformer.nodes([])
      transformer.getLayer()?.batchDraw()
      return
    }
    const node = stage.findOne(`#${selectedLayerId}`)
    transformer.nodes(node ? [node] : [])
    transformer.getLayer()?.batchDraw()
  }, [
    document?.layers,
    crop,
    editingTextLayerId,
    groupTransformEnabled,
    imageRevision,
    imageTool,
    selectedLayer,
    selectedLayerId,
    selectedLayerIds.length,
    selectedVectorAnchorIndex,
    tool,
    transformableLayers,
    viewScale,
  ])

  const imageOptions = useMemo<ImageOption[]>(() => {
    const options = new Map<string, ImageOption>()
    for (const node of currentRoll.roll.imageNodes ?? []) {
      if (!node.imageAssetId) continue
      const fallbackName = productionImageDefaultName(
        currentRoll.roll.imageNodes ?? [],
        node.id,
      )
      options.set(node.imageAssetId, {
        assetId: node.imageAssetId,
        label:
          node.name?.trim() ||
          (fallbackName ? t(fallbackName.key, fallbackName.params) : ''),
        url: assetStore.url(node.imageAssetId),
      })
    }
    return [...options.values()]
  }, [assetStore, currentRoll.roll.imageNodes, t])

  const replaceDocument = useCallback((next: ProductionImageEditorDocument) => {
    const current = documentRef.current
    if (current === null || current === next || JSON.stringify(current) === JSON.stringify(next)) return
    const history = historyRef.current
    const group = historyGroupRef.current
    if (!group?.recorded) {
      history.undo.push(current)
      if (history.undo.length > HISTORY_LIMIT) history.undo.shift()
      if (group) group.recorded = true
    }
    history.redo = []
    documentRef.current = next
    setDocument(next)
  }, [])

  const restoreHistory = useCallback((direction: 'undo' | 'redo') => {
    if (
      closingRef.current ||
      draggingRef.current ||
      transformingRef.current ||
      vectorAnchorDraggingRef.current ||
      activeStrokeRef.current
    ) return
    const current = documentRef.current
    const history = historyRef.current
    const next = current ? history[direction].pop() : undefined
    if (!current || !next) return
    history[direction === 'undo' ? 'redo' : 'undo'].push(current)
    historyGroupRef.current = null
    documentRef.current = next
    setDocument(next)
    selectLayerIds(
      selectedLayerIdsRef.current.filter((id) =>
        next.layers.some((layer) => layer.id === id),
      ),
    )
    setEditingTextLayerId(null)
    setTool('select')
    setImageTool(null)
    setCrop(null)
    vectorDraftRef.current = []
    setVectorDraft([])
    setVectorPointer(null)
    setSelectedVectorAnchorIndex(null)
    setGuides({ x: null, y: null })
  }, [selectLayerIds])

  const updateDocument = useCallback(
    (updater: (current: ProductionImageEditorDocument) => ProductionImageEditorDocument) => {
      const current = documentRef.current
      if (current !== null) replaceDocument(updater(current))
    },
    [replaceDocument],
  )

  const startGroupTransform = () => {
    const selection = selectionRectRef.current
    const stage = stageRef.current
    if (!selection || !stage) return
    const layers = transformableLayers.flatMap((layer) => {
      const node = stage.findOne(`#${layer.id}`)
      return node ? [{ layer, node }] : []
    })
    if (layers.length < 2) return
    groupTransformRef.current = { origin: selection.position(), layers }
    transformingRef.current = true
    historyGroupRef.current = null
  }

  const previewGroupTransform = () => {
    const selection = selectionRectRef.current
    const group = groupTransformRef.current
    if (!selection || !group) return
    const scale = selection.scaleX()
    const transform = selection.getTransform()
    for (const { layer, node } of group.layers) {
      node.setAttrs({
        ...transform.point({
          x: (layer.x ?? 0) - group.origin.x,
          y: (layer.y ?? 0) - group.origin.y,
        }),
        rotation: (layer.rotation ?? 0) + selection.rotation(),
        scaleX: scale * (layer.type === 'brush' ? layer.scaleX ?? 1 : 1),
        scaleY: scale * (layer.type === 'brush' ? layer.scaleY ?? 1 : 1),
      })
    }
  }

  const finishGroupTransform = () => {
    const selection = selectionRectRef.current
    const group = groupTransformRef.current
    if (!selection || !group) return
    groupTransformRef.current = null
    transformingRef.current = false
    setGuides({ x: null, y: null })
    const scale = selection.scaleX()
    if (scale === 1 && selection.rotation() === 0 &&
      selection.x() === group.origin.x && selection.y() === group.origin.y) return
    const transformed = new Map(group.layers.map(({ layer, node }) => {
      const next = commitEditorLayerTransform(
        layer, { ...node.position(), rotation: node.rotation() }, scale,
      )
      if (layer.type !== 'brush') node.scale({ x: 1, y: 1 })
      return [layer.id, next]
    }))
    updateDocument((current) => ({
      ...current,
      layers: current.layers.map((layer) => transformed.get(layer.id) ?? layer),
    }))
  }

  const layerSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const reorderLayer = useCallback(
    (event: DragEndEvent) => {
      const activeId = String(event.active.id)
      const overId = event.over === null ? null : String(event.over.id)
      setActiveLayerId(null)
      setDragLayerWidth(null)
      if (overId === null || activeId === overId) return
      updateDocument((current) =>
        reorderEditorLayer(current, activeId, overId),
      )
    },
    [updateDocument],
  )

  const startLayerDrag = useCallback((event: DragStartEvent) => {
    const activeId = String(event.active.id)
    setActiveLayerId(activeId)
    setDragLayerWidth(event.active.rect.current.initial?.width ?? null)
  }, [])

  const cancelLayerDrag = useCallback(() => {
    setActiveLayerId(null)
    setDragLayerWidth(null)
  }, [])

  const patchLayer = useCallback(
    (
      layerId: string,
      patch:
        | Partial<Extract<ProductionImageEditorLayer, { type: 'image' }>>
        | Partial<Extract<ProductionImageEditorLayer, { type: 'text' }>>
        | Partial<Extract<ProductionImageEditorLayer, { type: 'shape' }>>
        | Partial<Extract<ProductionImageEditorLayer, { type: 'vector' }>>
        | Partial<Extract<ProductionImageEditorLayer, { type: 'brush' }>>,
    ) => {
      updateDocument((current) => patchEditorLayer(current, layerId, patch))
    },
    [updateDocument],
  )

  const clearVectorDraft = useCallback(() => {
    vectorDraftRef.current = []
    setVectorDraft([])
    setVectorPointer(null)
  }, [])

  const selectLayer = useCallback((layerId: string | null, options?: { additive?: boolean }) => {
    const current = selectedLayerIdsRef.current
    const next = layerId === null
      ? []
      : options?.additive
        ? current.includes(layerId)
          ? current.filter((id) => id !== layerId)
          : [...current, layerId]
        : current.includes(layerId) && current.length > 1
          ? current
          : [layerId]
    selectLayerIds(next)
    setTool('select')
    setImageTool(null)
    setCrop(null)
    setEditingTextLayerId(null)
    setSelectedVectorAnchorIndex(null)
    clearVectorDraft()
  }, [clearVectorDraft, selectLayerIds])

  const addTextLayer = useCallback(() => {
    if (!document) return
    clearVectorDraft()
    const layer = createEditorTextLayer({
      x: document.width * 0.1,
      y: document.height * 0.1,
      width: document.width * 0.8,
      fontSize: Math.max(28, Math.round(document.width / 14)),
    })
    replaceDocument(appendEditorLayer(document, layer))
    selectLayerIds([layer.id])
    setTool('select')
    setImageTool(null)
    setCrop(null)
    setEditingTextLayerId(layer.id)
  }, [clearVectorDraft, document, replaceDocument, selectLayerIds])

  const addShapeLayer = useCallback((shape: Extract<ProductionImageEditorLayer, { type: 'shape' }>['shape']) => {
    if (!document) return
    clearVectorDraft()
    setEditingTextLayerId(null)
    setCrop(null)
    setImageTool(null)
    const size = Math.min(document.width, document.height) * 0.34
    const layer = createEditorShapeLayer({
      shape,
      x: (document.width - size) / 2,
      y: (document.height - size) / 2,
      width: size,
      height: shape === 'triangle' ? size * 0.82 : size,
      fill: '#ffffff',
      ...(shape === 'rectangle' ? { cornerRadius: Math.max(4, size * 0.035) } : {}),
    })
    replaceDocument(appendEditorLayer(document, layer))
    selectLayerIds([layer.id])
    setTool('select')
  }, [clearVectorDraft, document, replaceDocument, selectLayerIds])

  const startVectorTool = useCallback(() => {
    if (!document) return
    clearVectorDraft()
    setEditingTextLayerId(null)
    setCrop(null)
    setImageTool(null)
    selectLayerIds([])
    setTool('vector')
    setSelectedVectorAnchorIndex(null)
  }, [clearVectorDraft, document, selectLayerIds])

  const cancelVectorTool = useCallback(() => {
    clearVectorDraft()
    setTool('select')
    setSelectedVectorAnchorIndex(null)
  }, [clearVectorDraft])

  const finishVectorDraft = useCallback((closed = false) => {
    const points = vectorDraftRef.current
    const latest = documentRef.current
    clearVectorDraft()
    setTool('select')
    if (!latest || points.length < 2) return
    const layer = createEditorVectorLayer(points, { closed })
    replaceDocument(appendEditorLayer(latest, layer))
    selectLayerIds([layer.id])
    setSelectedVectorAnchorIndex(null)
  }, [clearVectorDraft, replaceDocument, selectLayerIds])

  const updateVectorLayer = useCallback((
    layerId: string,
    update: (
      layer: Extract<ProductionImageEditorLayer, { type: 'vector' }>,
    ) => Extract<ProductionImageEditorLayer, { type: 'vector' }>,
  ) => {
    updateDocument((current) => updateEditorLayer(current, layerId, (layer) =>
      layer.type === 'vector' ? update(layer) : layer,
    ))
  }, [updateDocument])

  const moveVectorAnchor = useCallback((
    layerId: string,
    index: number,
    worldPoint: ProductionImageEditorPoint,
  ) => {
    updateVectorLayer(layerId, (layer) => moveEditorVectorAnchor(layer, index, worldPoint))
  }, [updateVectorLayer])

  const insertVectorAnchor = useCallback((
    layer: Extract<ProductionImageEditorLayer, { type: 'vector' }>,
    segmentIndex: number,
  ) => {
    const midpoint = editorVectorSegmentMidpoint(layer, segmentIndex)
    if (!midpoint) return
    updateVectorLayer(layer.id, (current) =>
      insertEditorVectorAnchor(current, segmentIndex + 1, midpoint),
    )
    setSelectedVectorAnchorIndex(segmentIndex + 1)
  }, [updateVectorLayer])

  const deleteVectorAnchor = useCallback((
    layerId: string,
    index: number,
  ) => {
    updateVectorLayer(layerId, (layer) => removeEditorVectorAnchor(layer, index))
    setSelectedVectorAnchorIndex(null)
  }, [updateVectorLayer])

  const loadImageForLayer = useCallback(
    (assetId: string): Promise<HTMLImageElement | null> => {
      const cached = imageCacheRef.current.get(assetId)
      if (cached) return Promise.resolve(cached)
      return new Promise((resolve) => {
        const image = new window.Image()
        image.crossOrigin = 'anonymous'
        image.onload = () => {
          imageCacheRef.current.set(assetId, image)
          setImageRevision((value) => value + 1)
          resolve(image)
        }
        image.onerror = () => resolve(null)
        image.src = assetStore.url(assetId)
      })
    },
    [assetStore],
  )

  const addImageAssetLayer = useCallback(
    async (assetId: string) => {
      const editorSource = sourceRef.current?.id
      const image = await loadImageForLayer(assetId)
      const latest = documentRef.current
      if (!image || !latest || editorSource !== sourceRef.current?.id || closingRef.current) return
      const naturalWidth = image.naturalWidth
      const naturalHeight = image.naturalHeight
      const ratio = naturalWidth / naturalHeight
      const maxWidth = latest.width * 0.62
      const maxHeight = latest.height * 0.62
      const width = Math.min(maxWidth, maxHeight * ratio)
      const height = width / ratio
      const layer: Extract<ProductionImageEditorLayer, { type: 'image' }> = {
        id: createId('piedlayer'),
        type: 'image',
        assetId,
        x: (latest.width - width) / 2,
        y: (latest.height - height) / 2,
        width,
        height,
        rotation: 0,
        opacity: 1,
      }
      replaceDocument(appendEditorLayer(latest, layer))
      selectLayer(layer.id)
    },
    [loadImageForLayer, replaceDocument, selectLayer],
  )

  const addImageLayer = useCallback(
    async (option: ImageOption) => {
      await addImageAssetLayer(option.assetId)
    },
    [addImageAssetLayer],
  )

  const uploadImageLayer = useCallback(async (file: File) => {
    if (!file.type.startsWith('image/')) return
    setUploadingImage(true)
    try {
      const { assetId } = await assetStore.upload(file, 'production_image')
      await addImageAssetLayer(assetId)
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t('production.editor.uploadImageFailed'),
      )
    } finally {
      setUploadingImage(false)
    }
  }, [addImageAssetLayer, assetStore, t])

  const docPointFromEvent = useCallback(
    (stage: Konva.Stage): ProductionImageEditorPoint | null => {
      const pointer = stage.getPointerPosition()
      if (!pointer) return null
      return {
        x: (pointer.x - offsetX) / viewScale,
        y: (pointer.y - offsetY) / viewScale,
      }
    },
    [offsetX, offsetY, viewScale],
  )

  const strokePoint = useCallback((stage: Konva.Stage, layerId: string, erasing: boolean) => {
    const point = docPointFromEvent(stage)
    if (!point) return null
    const pointer = stage.getPointerPosition()
    const content = stage.findOne(`#${layerId}-content`)
    if (!pointer || !content) return erasing ? null : point
    const local = content.getAbsoluteTransform().copy().invert().point(pointer)
    if (!erasing) return local
    const image = documentRef.current?.layers.find((layer) => layer.id === layerId)
    if (image?.type !== 'image') return null
    const x = local.x / image.width
    const y = local.y / image.height
    return x >= 0 && y >= 0 && x <= 1 && y <= 1 ? { x, y } : null
  }, [docPointFromEvent])

  const onStagePointerDown = useCallback(
    (event: KonvaEventObject<PointerEvent>) => {
      const native = event.evt
      if (!document || native.button !== 0 || crop !== null) return
      const stage = event.target.getStage()
      if (!stage) return
      if (tool === 'select' && imageTool === null) {
        return
      }
      if (tool === 'vector') {
        const point = docPointFromEvent(stage)
        if (!point) return
        native.preventDefault()
        const draft = vectorDraftRef.current
        const first = draft[0]
        if (
          first !== undefined &&
          draft.length > 1 &&
          Math.hypot(point.x - first.x, point.y - first.y) * viewScale <= 12
        ) {
          finishVectorDraft(true)
        } else {
          const previous = draft[draft.length - 1]
          const next = previous && Math.hypot(point.x - previous.x, point.y - previous.y) < 1.5 / viewScale
            ? draft
            : [...draft, point]
          vectorDraftRef.current = next
          setVectorDraft(next)
          setVectorPointer(point)
        }
        event.cancelBubble = true
        return
      }
      const image = imageTool !== null && selectedLayer?.type === 'image' &&
        !selectedLayer.locked && !selectedLayer.hidden ? selectedLayer : null
      if (imageTool !== null && image === null) return
      native.preventDefault()
      if (!image) return
      const point = strokePoint(stage, image.id, true)
      if (!point) return
      if (imageTool === 'removePixels') {
        patchLayer(image.id, {
          pixelRemovals: [...(image.pixelRemovals ?? []), { ...point, tolerance: pixelTolerance }],
        })
        return
      }
      const width = brushWidth / image.width
      activeStrokeRef.current = {
        pointerId: native.pointerId,
        layerId: image.id,
        color: brushColor,
        width,
        points: [point],
        erasing: true,
      }
      setLiveStroke({
        layerId: image.id,
        color: brushColor,
        width,
        points: [point],
        erasing: true,
      })
      event.cancelBubble = true
    },
    [
      brushColor,
      brushWidth,
      crop,
      document,
      docPointFromEvent,
      finishVectorDraft,
      imageTool,
      patchLayer,
      pixelTolerance,
      selectLayer,
      selectedLayer,
      strokePoint,
      tool,
      viewScale,
    ],
  )

  const onCanvasHostPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (crop !== null || tool !== 'select' || imageTool !== null || event.button !== 0) return
      const stage = stageRef.current
      const canvas = event.target
      if (!stage || !(canvas instanceof HTMLCanvasElement)) return
      const bounds = canvas.getBoundingClientRect()
      const pointer = {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      }
      if (stage.getIntersection(pointer)) {
        marqueeRef.current = null
        setMarquee(null)
        return
      }
      const additive = event.shiftKey || event.metaKey || event.ctrlKey
      if (!additive) selectLayer(null)
      const start = {
        x: (pointer.x - offsetX) / viewScale,
        y: (pointer.y - offsetY) / viewScale,
      }
      marqueeRef.current = {
        pointerId: event.pointerId,
        start,
        current: start,
        additive,
        moved: false,
        bounds,
      }
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Pointer capture is unavailable in some embedded webviews.
      }
    },
    [crop, imageTool, offsetX, offsetY, selectLayer, tool, viewScale],
  )

  const onCanvasHostPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const active = marqueeRef.current
      if (!active || active.pointerId !== event.pointerId) return
      const current = {
        x: (event.clientX - active.bounds.left - offsetX) / viewScale,
        y: (event.clientY - active.bounds.top - offsetY) / viewScale,
      }
      active.current = current
      if (
        !active.moved &&
        Math.hypot(
          (current.x - active.start.x) * viewScale,
          (current.y - active.start.y) * viewScale,
        ) >= 3
      ) {
        active.moved = true
      }
      if (active.moved) setMarquee(editorMarqueeBounds(active.start, current))
    },
    [offsetX, offsetY, viewScale],
  )

  const finishMarquee = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const active = marqueeRef.current
    if (!active || active.pointerId !== event.pointerId) return
    marqueeRef.current = null
    setMarquee(null)
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Pointer capture is unavailable in some embedded webviews.
    }
    if (!active.moved) return
    const rect = editorMarqueeBounds(active.start, active.current)
    const latest = documentRef.current
    if (!latest) return
    const hits = latest.layers
      .filter((layer) =>
        layer.hidden !== true &&
        editorBoundsIntersect(rect, editorLayerWorldBounds(layer)),
      )
      .map((layer) => layer.id)
    selectLayerIds(
      active.additive
        ? [...selectedLayerIdsRef.current, ...hits]
        : hits,
    )
    setEditingTextLayerId(null)
    setSelectedVectorAnchorIndex(null)
    setImageTool(null)
    setCrop(null)
    clearVectorDraft()
  }, [clearVectorDraft, selectLayerIds])

  const onStageMouseDown = useCallback(
    (event: KonvaEventObject<MouseEvent>) => {
      if (crop !== null || tool !== 'select' || imageTool !== null) return
      const stage = event.target.getStage()
      if (!stage || event.evt.button !== 0) return
    },
    [crop, imageTool, tool],
  )

  const onStagePointerMove = useCallback(
    (event: KonvaEventObject<PointerEvent>) => {
      if (tool === 'vector') {
        const stage = event.target.getStage()
        if (stage) setVectorPointer(docPointFromEvent(stage))
        return
      }
      const active = activeStrokeRef.current
      if (!active || event.evt.pointerId !== active.pointerId) return
      const stage = event.target.getStage()
      if (!stage) return
      const point = strokePoint(stage, active.layerId, active.erasing === true)
      if (!point) return
      const previous = active.points[active.points.length - 1]
      if (previous && Math.hypot(point.x - previous.x, point.y - previous.y) < (active.erasing ? 0.001 : 0.75)) return
      active.points.push(point)
      setLiveStroke({
        layerId: active.layerId,
        color: active.color,
        width: active.width,
        points: [...active.points],
        erasing: active.erasing === true,
      })
    },
    [docPointFromEvent, strokePoint, tool],
  )

  const finishStroke = useCallback((event?: KonvaEventObject<PointerEvent>) => {
    const active = activeStrokeRef.current
    if (!active) return
    if (event && event.evt.pointerId !== active.pointerId) return
    activeStrokeRef.current = null
    setLiveStroke(null)
    const stroke: ProductionImageEditorStroke = {
      color: active.color,
      width: active.width,
      points: active.points,
    }
    updateDocument((current) =>
      updateEditorLayer(current, active.layerId, (layer) =>
        active.erasing && layer.type === 'image'
          ? { ...layer, eraserStrokes: [...(layer.eraserStrokes ?? []), stroke] }
          : layer,
      ),
    )
  }, [updateDocument])

  const onNodeDragStart = useCallback((layerId: string) => {
    draggingRef.current = true
    const ids = selectedLayerIdsRef.current.includes(layerId)
      ? selectedLayerIdsRef.current
      : [layerId]
    if (ids.length < 2) {
      dragGroupRef.current = null
      return
    }
    const positions = new Map<string, ProductionImageEditorPoint>()
    for (const id of ids) {
      const layer = documentRef.current?.layers.find((item) => item.id === id)
      if (layer && !layer.locked && !layer.hidden) {
        positions.set(id, { x: layer.x ?? 0, y: layer.y ?? 0 })
      }
    }
    dragGroupRef.current = {
      primaryId: layerId,
      positions,
      selectionOrigin: selectionRectRef.current?.position(),
    }
  }, [])

  const onNodeDragMove = useCallback((layerId: string, event: KonvaEventObject<DragEvent>) => {
    const group = dragGroupRef.current
    const primary = group?.positions.get(layerId)
    if (!group || group.primaryId !== layerId || !primary) return
    const dx = event.target.x() - primary.x
    const dy = event.target.y() - primary.y
    if (group.selectionOrigin) {
      selectionRectRef.current?.position({
        x: group.selectionOrigin.x + dx,
        y: group.selectionOrigin.y + dy,
      })
    }
    for (const [id, start] of group.positions) {
      if (id === layerId) continue
      stageRef.current?.findOne(`#${id}`)?.position({
        x: start.x + dx,
        y: start.y + dy,
      })
    }
  }, [])

  const onNodeDragEnd = useCallback(
    (layerId: string, event: KonvaEventObject<DragEvent>) => {
      draggingRef.current = false
      setGuides({ x: null, y: null })
      const group = dragGroupRef.current
      const primary = group?.positions.get(layerId)
      dragGroupRef.current = null
      if (group && group.primaryId === layerId && primary) {
        const dx = event.target.x() - primary.x
        const dy = event.target.y() - primary.y
        updateDocument((current) => {
          let next = current
          for (const [id, start] of group.positions) {
            next = patchEditorLayer(next, id, {
              x: start.x + dx,
              y: start.y + dy,
            })
          }
          return next
        })
        return
      }
      patchLayer(layerId, { x: event.target.x(), y: event.target.y() })
    },
    [patchLayer, updateDocument],
  )

  const snapTargets = useCallback((layerId: string | undefined): EditorBounds[] => {
    const frame = documentRef.current
    const parent = frameGroupRef.current
    const stage = stageRef.current
    if (!frame || !parent || !stage) return []
    const targets: EditorBounds[] = [{ x: 0, y: 0, width: frame.width, height: frame.height }]
    const margin = Math.min(frame.margin ?? 64, Math.floor(Math.min(frame.width, frame.height) / 2) - 1)
    if (frame.showMargin && margin > 0) {
      targets.push({ x: margin, y: margin, width: frame.width - margin * 2, height: frame.height - margin * 2 })
    }
    const excluded = new Set(
      layerId !== undefined && selectedLayerIdsRef.current.includes(layerId)
        ? selectedLayerIdsRef.current
        : layerId === undefined ? [] : [layerId],
    )
    for (const layer of frame.layers) {
      if (excluded.has(layer.id) || layer.hidden || (layer.type === 'brush' && !layer.strokes.length)) continue
      const node = stage.findOne(`#${layer.id}`)
      if (node) targets.push(node.getClientRect({ relativeTo: parent, skipShadow: true }))
    }
    return targets
  }, [])

  const snapLayerDrag = useCallback((layerId: string, position: ProductionImageEditorPoint, bypass: boolean) => {
    const parent = frameGroupRef.current
    const node = stageRef.current?.findOne(`#${layerId}`)
    if (!parent || !node || documentRef.current?.snapping === false || bypass) {
      setGuides({ x: null, y: null })
      return position
    }
    const bounds = node.getClientRect({ relativeTo: parent, skipShadow: true })
    const currentPosition = node.getAbsolutePosition()
    const { horizontal, vertical } = editorSnap(
      {
        ...bounds,
        x: bounds.x + (position.x - currentPosition.x) / viewScale,
        y: bounds.y + (position.y - currentPosition.y) / viewScale,
      },
      snapTargets(layerId),
      SNAP_DISTANCE / viewScale,
    )
    setGuides({ x: horizontal?.guide ?? null, y: vertical?.guide ?? null })
    return {
      x: position.x + (horizontal?.offset ?? 0) * viewScale,
      y: position.y + (vertical?.offset ?? 0) * viewScale,
    }
  }, [snapTargets, viewScale])

  const onNodeTransformEnd = useCallback(
    (layer: ProductionImageEditorLayer, event: KonvaEventObject<Event>) => {
      transformingRef.current = false
      const node = event.target
      const scaleX = node.scaleX()
      const scaleY = node.scaleY()
      const position = { x: node.x(), y: node.y(), rotation: node.rotation() }
      setGuides({ x: null, y: null })
      if (layer.type === 'brush') {
        patchLayer(layer.id, { ...position, scaleX, scaleY })
        return
      }
      node.scaleX(1)
      node.scaleY(1)
      const width = Math.max(MIN_LAYER_SIZE, layer.width * scaleX)
      if (layer.type === 'image' || layer.type === 'shape' || layer.type === 'vector') {
        patchLayer(layer.id, {
          ...position,
          width,
          height: Math.max(MIN_LAYER_SIZE, layer.height * scaleY),
        })
      } else if (layer.type === 'text') {
        const height = layer.height ?? node.getClientRect({ skipTransform: true, skipShadow: true }).height
        patchLayer(layer.id, {
          ...position,
          width,
          height: Math.max(1, height * scaleY),
          ...(layer.aspectLocked ? { fontSize: Math.max(8, layer.fontSize * scaleY) } : {}),
        })
      }
    },
    [patchLayer],
  )

  const removeLayers = useCallback(
    (layerIds: string[]) => {
      const removable = layerIds.filter((layerId) =>
        !documentRef.current?.layers.find((layer) => layer.id === layerId)?.locked,
      )
      if (removable.length === 0) return
      updateDocument((current) => {
        let next = current
        for (const layerId of removable) next = removeEditorLayer(next, layerId)
        return next
      })
      selectLayerIds(
        selectedLayerIdsRef.current.filter((id) => !removable.includes(id)),
      )
      setEditingTextLayerId((current) =>
        current !== null && removable.includes(current) ? null : current,
      )
      setImageTool(null)
    },
    [selectLayerIds, updateDocument],
  )

  const removeLayer = useCallback(
    (layerId: string) => {
      removeLayers([layerId])
    },
    [removeLayers],
  )

  useEffect(() => {
    if (source === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || groupTransformRef.current) return
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && !event.altKey && (key === 'z' || key === 'y')) {
        if (isTextEditingTarget(event.target)) return
        event.preventDefault()
        event.stopPropagation()
        restoreHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo')
        return
      }
      if (isEditableTarget(event.target)) return
      if (
        event.shiftKey &&
        event.code === 'Digit1' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        event.preventDefault()
        event.stopPropagation()
        fitToCanvas()
        return
      }
      if (
        event.target instanceof Element &&
        event.target.closest(
          '[data-slot="dropdown-menu-trigger"], [data-slot="dropdown-menu-content"], [role="menu"]',
        )
      ) {
        return
      }
      if (event.key === 'Escape' && selectedVectorAnchorIndex !== null) {
        event.preventDefault()
        event.stopPropagation()
        setSelectedVectorAnchorIndex(null)
        return
      }
      if (tool === 'vector' && event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        finishVectorDraft()
        return
      }
      if (tool === 'vector' && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault()
        event.stopPropagation()
        const next = vectorDraftRef.current.slice(0, -1)
        vectorDraftRef.current = next
        setVectorDraft(next)
        return
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        event.stopPropagation()
        if (selectedVectorLayer !== null && selectedVectorAnchorIndex !== null) {
          if (selectedVectorLayer.points.length > 2) {
            deleteVectorAnchor(selectedVectorLayer.id, selectedVectorAnchorIndex)
          }
          return
        }
        if (selectedLayerIdsRef.current.length > 0) {
          removeLayers([...selectedLayerIdsRef.current])
        }
        return
      }
      if (crop || event.metaKey || event.ctrlKey || event.altKey) return
      const delta = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key]
      if (!delta) return
      const movable = (documentRef.current?.layers ?? []).filter((layer) =>
        selectedLayerIdsRef.current.includes(layer.id) && !layer.locked,
      )
      if (movable.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      const step = event.shiftKey ? 10 : 1
      updateDocument((current) => {
        let next = current
        for (const layer of movable) {
          next = patchEditorLayer(next, layer.id, {
            x: (layer.x ?? 0) + delta[0] * step,
            y: (layer.y ?? 0) + delta[1] * step,
          })
        }
        return next
      })
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [
    crop,
    deleteVectorAnchor,
    fitToCanvas,
    finishVectorDraft,
    removeLayers,
    restoreHistory,
    selectedVectorAnchorIndex,
    selectedVectorLayer,
    source,
    tool,
    updateDocument,
  ])

  const exportDocument = useCallback(async (
    target: ProductionImageEditorDocument,
  ): Promise<Blob | null> => {
    const stage = stageRef.current
    const decorations = decorationsRef.current
    if (!stage) return null
    const editingLayer = editingTextLayerId === null
      ? null
      : target.layers.find((layer) => layer.id === editingTextLayerId)
    const editingNode =
      editingTextLayerId === null ? null : stage.findOne(`#${editingTextLayerId}`)
    if (editingLayer?.type === 'text' && editingLayer.hidden !== true) {
      editingNode?.visible(true)
    }
    const wasVisible = decorations?.visible() ?? false
    decorations?.visible(false)
    stage.draw()
    try {
      const dataUrl = stage.toDataURL({
        x: offsetX,
        y: offsetY,
        width: target.width * viewScale,
        height: target.height * viewScale,
        pixelRatio: editorExportPixelRatio(target, viewScale),
        mimeType: 'image/png',
      })
      const [header, payload] = dataUrl.split(',')
      if (!header || !payload) throw new Error(t('production.editor.saveFailed'))
      const mimeType = /data:([^;]+)/.exec(header)?.[1] ?? 'image/png'
      const binary = atob(payload)
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
      }
      return new Blob([bytes], { type: mimeType })
    } finally {
      decorations?.visible(wasVisible)
      if (editingLayer?.type === 'text' && editingLayer.hidden !== true) {
        editingNode?.visible(false)
      }
      stage.draw()
    }
  }, [editingTextLayerId, offsetX, offsetY, t, viewScale])

  const persistDocument = useCallback(async (next: ProductionImageEditorDocument) => {
    const targetNodeId = targetNodeIdRef.current
    const sourceNode = sourceRef.current
    const sourcePosition = sourcePositionRef.current
    const blob = await exportDocument(next)
    if (!blob) throw new Error(t('production.editor.saveFailed'))
    const { assetId } = await assetStore.upload(blob, 'production_image')
    const latest = session.getProductionRoll(currentRoll.roll.id)
    if (!latest) throw new Error(t('production.editor.saveFailed'))
    if (targetNodeId !== null) {
      const updated = patchProductionImageNode(latest, targetNodeId, {
        imageAssetId: assetId,
        editor: next,
      })
      if (!updated) throw new Error(t('production.editor.saveFailed'))
      session.upsertProductionRoll(updated)
      return
    }
    if (!sourceNode) throw new Error(t('production.editor.saveFailed'))
    const nodeId = createId('pimage') as ProductionImageNodeId
    const now = Date.now()
    const name = productionImageNextDefaultName(latest.imageNodes ?? [], 'composite')
    const node: ProductionImageNode = {
      id: nodeId,
      name: t(name.key, name.params),
      kind: 'composite',
      prompt: sourceNode.prompt,
      ...(sourceNode.aspectRatio ? { aspectRatio: sourceNode.aspectRatio } : {}),
      imageAssetId: assetId,
      editor: next,
      referenceNodeIds: [`image:${sourceNode.id}`],
      createdAt: now,
      updatedAt: now,
      operationId: createId('pimageop'),
    }
    session.upsertProductionRoll({
      ...latest,
      imageNodes: [...(latest.imageNodes ?? []), node],
      nodePositions: {
        ...(latest.nodePositions ?? {}),
        [`image:${nodeId}`]: {
          x: (sourcePosition?.x ?? 0) + 360,
          y: sourcePosition?.y ?? 0,
        },
      },
    })
    targetNodeIdRef.current = nodeId
  }, [
    assetStore,
    currentRoll.roll.id,
    exportDocument,
    session,
    t,
  ])

  const runSave = useCallback(async (next: ProductionImageEditorDocument) => {
    try {
      await persistDocument(next)
      lastSavedSerializedRef.current = JSON.stringify(next)
      return true
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('production.editor.saveFailed'),
      )
      return false
    }
  }, [persistDocument, t])

  const runSaveRef = useRef(runSave)
  runSaveRef.current = runSave

  const saveLatest = useCallback(async (): Promise<boolean> => {
    while (savePromiseRef.current !== null) await savePromiseRef.current
    const next = documentRef.current
    if (!next) return true
    if (JSON.stringify(next) === lastSavedSerializedRef.current) return true
    const promise = runSaveRef.current(next).finally(() => {
      savePromiseRef.current = null
    })
    savePromiseRef.current = promise
    return promise
  }, [])

  useEffect(() => {
    if (sourceId === null || document === null || closingRef.current) return
    if (savePromiseRef.current === null && JSON.stringify(document) === lastSavedSerializedRef.current) return
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current)
    }
    const scheduleSave = () => {
      if (
        activeStrokeRef.current ||
        draggingRef.current ||
        transformingRef.current ||
        vectorAnchorDraggingRef.current
      ) {
        autoSaveTimerRef.current = window.setTimeout(scheduleSave, AUTO_SAVE_DELAY_MS)
        return
      }
      autoSaveTimerRef.current = null
      void saveLatest()
    }
    autoSaveTimerRef.current = window.setTimeout(scheduleSave, AUTO_SAVE_DELAY_MS)
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current)
        autoSaveTimerRef.current = null
      }
    }
  }, [document, saveLatest, sourceId])

  const requestClose = useCallback(async (restoreFocus: boolean) => {
    if (closingRef.current || sourceRef.current === null || groupTransformRef.current) return
    closingRef.current = true
    setClosing(true)
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = null
    }
    let saved = await saveLatest()
    while (
      saved &&
      documentRef.current !== null &&
      JSON.stringify(documentRef.current) !== lastSavedSerializedRef.current
    ) {
      saved = await saveLatest()
    }
    closingRef.current = false
    setClosing(false)
    if (saved) {
      restoreOpenerOnClose.current = restoreFocus
      closeImageEditor()
    }
  }, [closeImageEditor, saveLatest])

  const layerLabel = useCallback(
    (layer: ProductionImageEditorLayer) => {
      if (layer.name?.trim()) return layer.name.trim()
      const sameType = (document?.layers ?? []).filter((item) => item.type === layer.type)
      const index = sameType.findIndex((item) => item.id === layer.id) + 1
      if (layer.type === 'image') {
        if (document?.sourceAssetId === layer.assetId) {
          return t('production.editor.sourceImage')
        }
        return t('production.editor.imageLayer', { index })
      }
      if (layer.type === 'text') return t('production.editor.textLayer', { index })
      if (layer.type === 'shape') return t('production.editor.shapeLayer', { index })
      if (layer.type === 'vector') return t('production.editor.vectorLayer', { index })
      return t('production.editor.brushLayer', { index })
    },
    [document, t],
  )

  const renderLayerThumbnail = (layer: ProductionImageEditorLayer) => {
    const thumbnailClass =
      'flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/70 bg-white text-neutral-900'
    if (layer.type === 'image') {
      return (
        <span
          aria-hidden="true"
          data-testid={`image-editor-layer-thumbnail-${layer.id}`}
          className={thumbnailClass}
        >
          <img
            src={assetStore.url(layer.assetId)}
            alt=""
            draggable={false}
            className="size-full object-cover"
          />
        </span>
      )
    }
    if (layer.type === 'text') {
      const rawColor = layer.color.replace(/^#/, '')
      const hex = rawColor.length === 3
        ? rawColor.split('').map((part) => `${part}${part}`).join('')
        : rawColor
      const isLightText = /^[0-9a-f]{6}$/i.test(hex)
        && (
          0.2126 * Number.parseInt(hex.slice(0, 2), 16)
          + 0.7152 * Number.parseInt(hex.slice(2, 4), 16)
          + 0.0722 * Number.parseInt(hex.slice(4, 6), 16)
        ) / 255 > 0.62
      return (
        <span
          aria-hidden="true"
          data-testid={`image-editor-layer-thumbnail-${layer.id}`}
          className={cn(thumbnailClass, isLightText ? 'bg-neutral-900' : 'bg-neutral-100')}
        >
          <span
            className="line-clamp-3 px-1 text-center text-[7px] leading-[1.15] font-semibold break-words"
            style={{ color: layer.color }}
          >
            {layer.text.trim() || 'T'}
          </span>
        </span>
      )
    }
    if (layer.type === 'shape' || layer.type === 'vector') {
      const viewBox = `0 0 ${Math.max(1, layer.width)} ${Math.max(1, layer.height)}`
      const stroke = layer.stroke
      const strokeWidth = layer.strokeWidth ?? 0
      return (
        <span
          aria-hidden="true"
          data-testid={`image-editor-layer-thumbnail-${layer.id}`}
          className={thumbnailClass}
        >
          <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet" className="size-full p-1">
            {layer.type === 'shape' && layer.shape === 'rectangle' && (
              <rect x="0" y="0" width={layer.width} height={layer.height}
                rx={layer.cornerRadius ?? 0} fill={layer.fill ?? 'none'}
                stroke={stroke} strokeWidth={strokeWidth} />
            )}
            {layer.type === 'shape' && layer.shape === 'ellipse' && (
              <ellipse cx={layer.width / 2} cy={layer.height / 2}
                rx={layer.width / 2} ry={layer.height / 2}
                fill={layer.fill ?? 'none'} stroke={stroke} strokeWidth={strokeWidth} />
            )}
            {layer.type === 'shape' && layer.shape === 'triangle' && (
              <polygon
                points={`${layer.width / 2},0 ${layer.width},${layer.height} 0,${layer.height}`}
                fill={layer.fill ?? 'none'} stroke={stroke} strokeWidth={strokeWidth}
              />
            )}
            {layer.type === 'vector' && (
              layer.closed ? (
                <polygon
                  points={layer.points.map((point) => `${point.x * layer.width},${point.y * layer.height}`).join(' ')}
                  fill={layer.fill ?? 'none'} stroke={layer.stroke} strokeWidth={layer.strokeWidth}
                />
              ) : (
                <polyline
                  points={layer.points.map((point) => `${point.x * layer.width},${point.y * layer.height}`).join(' ')}
                  fill="none" stroke={layer.stroke} strokeWidth={layer.strokeWidth}
                  strokeLinecap="round" strokeLinejoin="round"
                />
              )
            )}
          </svg>
        </span>
      )
    }
    const bounds = editorBrushBounds(layer.strokes)
    const padding = Math.max(2, Math.max(bounds.width, bounds.height) * 0.06)
    return (
      <span
        aria-hidden="true"
        data-testid={`image-editor-layer-thumbnail-${layer.id}`}
        className={thumbnailClass}
      >
        <svg
          viewBox={`${bounds.x - padding} ${bounds.y - padding} ${bounds.width + padding * 2} ${bounds.height + padding * 2}`}
          preserveAspectRatio="xMidYMid meet"
          className="size-full p-0.5"
        >
          {layer.strokes.map((stroke, index) =>
            stroke.points.length === 1 ? (
              <circle
                key={index}
                cx={stroke.points[0]?.x}
                cy={stroke.points[0]?.y}
                r={stroke.width / 2}
                fill={stroke.color}
              />
            ) : (
              <polyline
                key={index}
                points={stroke.points.map((point) => `${point.x},${point.y}`).join(' ')}
                fill="none"
                stroke={stroke.color}
                strokeWidth={stroke.width}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ),
          )}
        </svg>
      </span>
    )
  }

  const orderedLayers = document ? [...document.layers].reverse() : []
  const activeLayerIndex = orderedLayers.findIndex((layer) => layer.id === activeLayerId)
  const activeLayer = activeLayerIndex < 0 ? null : orderedLayers[activeLayerIndex] ?? null
  const selectedNode = selectedLayer ? stageRef.current?.findOne(`#${selectedLayer.id}`) : null
  const naturalBounds = selectedLayer?.type === 'brush'
    ? editorBrushBounds(selectedLayer.strokes)
    : { x: 0, y: 0, width: selectedLayer?.width ?? 1,
      height: selectedLayer?.type === 'text'
        ? selectedLayer.height ?? selectedNode?.getClientRect({ skipTransform: true, skipShadow: true }).height ?? selectedLayer.fontSize
        : selectedLayer?.height ?? 1 }
  const intrinsicSize = {
    width: Math.max(1, naturalBounds.width * (selectedLayer?.type === 'brush' ? selectedLayer.scaleX ?? 1 : 1)),
    height: Math.max(1, naturalBounds.height * (selectedLayer?.type === 'brush' ? selectedLayer.scaleY ?? 1 : 1)),
  }
  const layerBounds: EditorBounds = {
    x: selectedLayer?.x ?? 0, y: selectedLayer?.y ?? 0, ...intrinsicSize,
  }
  const selectedWorldBounds = editorSelectionBounds(selectedLayers)
  const alignLayer = (alignment: EditorAlignment) => {
    if (!document || selectedLayers.length === 0 || selectedWorldBounds === null) return
    const parent = frameGroupRef.current
    const bounds = selectedLayers.length > 1
      ? selectedWorldBounds
      : parent && selectedNode
        ? selectedNode.getClientRect({ relativeTo: parent, skipShadow: true })
        : layerBounds
    const { width, height } = document
    const targetX = ({ left: 0, centerX: (width - bounds.width) / 2, right: width - bounds.width,
      center: (width - bounds.width) / 2 } as Partial<Record<EditorAlignment, number>>)[alignment]
    const targetY = ({ top: 0, centerY: (height - bounds.height) / 2, bottom: height - bounds.height,
      center: (height - bounds.height) / 2 } as Partial<Record<EditorAlignment, number>>)[alignment]
    updateDocument((current) => {
      let next = current
      for (const layer of selectedLayers) {
        if (layer.locked) continue
        next = patchEditorLayer(next, layer.id, {
          ...(targetX !== undefined ? { x: (layer.x ?? 0) + targetX - bounds.x } : {}),
          ...(targetY !== undefined ? { y: (layer.y ?? 0) + targetY - bounds.y } : {}),
        })
      }
      return next
    })
  }
  const patchFrame = (patch: Partial<ProductionImageEditorDocument>) => updateDocument((current) => ({ ...current, ...patch }))
  const margin = document?.showMargin
    ? Math.max(0, Math.min(document.margin ?? 64, Math.floor(Math.min(document.width, document.height) / 2) - 1))
    : 0
  const download = async () => {
    if (!document) return
    try {
      const blob = await exportDocument(document)
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const link = window.document.createElement('a')
      link.href = url
      link.download = `${source?.name?.trim() || t('production.editor.subtitle')}.png`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      toast.error(t('production.editor.saveFailed'))
    }
  }

  if (!source) return null

  return createPortal(
      <div
        ref={overlayRef}
        tabIndex={-1}
        aria-label={t('production.editor.title')}
        className="fixed inset-y-0 right-0 left-(--app-sidebar-width) z-50 flex flex-col bg-neutral-950 p-3 text-foreground outline-none sm:p-4"
        data-testid="production-image-editor"
        onClick={(event) => event.stopPropagation()}
        onFocusCapture={(event) => {
          if (
            event.target.matches('textarea, [data-editor-color-input]')
          ) {
            historyGroupRef.current = { target: event.target, recorded: false }
          }
        }}
        onBlurCapture={(event) => {
          if (historyGroupRef.current?.target === event.target) historyGroupRef.current = null
        }}
        onPointerDownCapture={(event) => {
          if (event.target instanceof HTMLInputElement && event.target.type === 'range') {
            historyGroupRef.current = { target: event.target, recorded: false }
          } else if (
            event.target instanceof Element &&
            event.target.closest('[data-editor-color-drag]')
          ) {
            historyGroupRef.current = {
              target: event.target.closest('[data-editor-color-drag]')!,
              recorded: false,
            }
          } else if (historyGroupRef.current?.target !== event.target) {
            historyGroupRef.current = null
          }
        }}
        onPointerUpCapture={(event) => {
          if (
            event.target instanceof HTMLInputElement && event.target.type === 'range'
          ) {
            historyGroupRef.current = null
          } else if (
            event.target instanceof Element &&
            event.target.closest('[data-editor-color-drag]')
          ) {
            historyGroupRef.current = null
          }
        }}
        onPointerCancelCapture={() => { historyGroupRef.current = null }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return
          if (
            event.target instanceof Element &&
            event.target.closest(
              '[data-slot="dropdown-menu-trigger"], [data-slot="dropdown-menu-content"], [role="menu"]',
            )
          ) return
          if (event.target instanceof Node && !event.currentTarget.contains(event.target)) return
          if (crop) setCrop(null)
          else if (tool === 'vector') cancelVectorTool()
          else if (imageTool) selectLayer(selectedLayerId)
          else void requestClose(true)
        }}
      >
        <header className="pointer-events-none relative z-20 flex h-10 shrink-0 items-start gap-3 text-white">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{t('production.editor.title')}</p>
            <p className="truncate text-[11px] text-white/65">
              {source?.name?.trim() || t('production.editor.subtitle')}
            </p>
          </div>
          <div className="pointer-events-auto absolute left-1/2 top-0 -translate-x-1/2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 gap-2 rounded-full border border-white/10 bg-white/[0.07] px-3 text-white shadow-[0_10px_30px_rgba(0,0,0,0.24)] backdrop-blur-xl hover:bg-white/[0.14] hover:text-white"
              data-testid="production-image-editor-close"
              title={`${t('production.editor.close')} (Esc)`}
              aria-keyshortcuts="Escape"
              disabled={closing}
              onClick={(event) => void requestClose(event.detail === 0)}
            >
              <Check className="size-3.5" weight="bold" />
              {t('production.editor.done')}
              <kbd className="ml-0.5 rounded-md border border-white/10 bg-white/[0.08] px-1.5 py-0.5 font-sans text-[10px] leading-none text-white/60">
                Esc
              </kbd>
            </Button>
          </div>
          <div className="pointer-events-auto ml-auto flex items-center gap-2">
            <CanvasZoomControl
              zoom={viewScale}
              onFit={fitToCanvas}
              onZoom={setCanvasZoom}
              appearance="panel"
              fitActive={zoomPercent === null}
              testIdPrefix="image-editor"
            />
          </div>
        </header>

        {loading ? (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            {t('common.loading')}
          </div>
        ) : document === null ? (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            {t('production.editor.noImage')}
          </div>
        ) : (
          <div className="mt-3 grid min-h-0 flex-1 grid-cols-[minmax(208px,1fr)_minmax(0,3fr)_minmax(208px,1fr)] gap-2 pb-16 lg:grid-cols-[278px_minmax(0,1fr)_278px] lg:gap-4 xl:grid-cols-[300px_minmax(0,1fr)_300px]">
            <aside
              data-testid="image-editor-layers-panel"
              className={cn(OVERLAY_PANEL, 'relative z-20 h-full min-h-0')}
            >
              <div className="flex h-10 shrink-0 items-center justify-between px-3 text-xs font-semibold">
                <span className="flex items-center gap-2">
                  <StackSimple className="size-3.5 shrink-0 text-muted-foreground" />
                  {t('production.editor.layers')}
                </span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                <DndContext
                  sensors={layerSensors}
                  collisionDetection={closestCenter}
                  onDragStart={startLayerDrag}
                  onDragEnd={reorderLayer}
                  onDragCancel={cancelLayerDrag}
                >
                  <SortableContext
                    items={orderedLayers.map((layer) => layer.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    {orderedLayers.map((layer, layerIndex) => {
                      const originalIndex = document.layers.findIndex((item) => item.id === layer.id)
                      return (
                        <SortableLayerRow
                          key={layer.id}
                          id={layer.id}
                          disabled={layer.locked === true}
                          testId={`image-editor-layer-${layer.id}`}
                          activeId={activeLayerId}
                          index={layerIndex}
                          activeIndex={activeLayerIndex}
                          className={({ isDragging, isDropTarget }) =>
                            cn(
                              'group/layer relative mb-1 flex min-h-12 select-none items-center gap-1 rounded-xl border border-transparent p-1 transition-[background-color,border-color,box-shadow,opacity] duration-150',
                              selectedLayerIdsSet.has(layer.id)
                                ? 'border-border/70 bg-background text-foreground shadow-sm'
                                : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
                              isDropTarget && 'border-[#72a7ff]/40 bg-[#72a7ff]/[0.09] shadow-[inset_0_0_0_1px_rgba(114,167,255,0.08)]',
                              isDragging && 'cursor-grabbing border-dashed border-[#72a7ff]/35 bg-[#72a7ff]/[0.04] [&>*]:invisible',
                              layer.hidden === true && !isDragging && 'opacity-60',
                            )
                          }
                        >
                          {({ dragHandleProps, setActivatorNodeRef, isDropTarget, insertAfter }) => (
                            <>
                              {isDropTarget && (
                                <span
                                  aria-hidden="true"
                                  data-testid={`image-editor-layer-drop-${layer.id}`}
                                  className={cn(
                                    'pointer-events-none absolute -left-1 -right-1 z-20 flex h-2 items-center',
                                    insertAfter ? '-bottom-1.5' : '-top-1.5',
                                  )}
                                >
                                  <span className="size-1.5 shrink-0 rounded-full bg-[#72a7ff] shadow-[0_0_8px_rgba(114,167,255,0.95)]" />
                                  <span className="h-[2px] flex-1 rounded-full bg-[#72a7ff] shadow-[0_0_0_1px_rgba(114,167,255,0.22),0_0_12px_rgba(114,167,255,0.8)]" />
                                  <span className="size-1.5 shrink-0 rounded-full bg-[#72a7ff] shadow-[0_0_8px_rgba(114,167,255,0.95)]" />
                                </span>
                              )}
                              <button
                                ref={setActivatorNodeRef}
                                type="button"
                                {...dragHandleProps}
                                disabled={layer.locked}
                                data-testid={`image-editor-layer-drag-${layer.id}`}
                                aria-label={t('production.editor.reorderLayer')}
                                title={t('production.editor.reorderLayer')}
                                className="flex size-5 shrink-0 touch-none cursor-grab items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground active:cursor-grabbing disabled:cursor-default disabled:opacity-30"
                              >
                                <DotsSixVertical className="size-4" />
                              </button>
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        onClick={(event) => selectLayer(layer.id, {
                          additive: event.shiftKey || event.metaKey || event.ctrlKey,
                        })}
                      >
                        {renderLayerThumbnail(layer)}
                        <span className="min-w-0 flex-1 truncate text-xs font-medium">{layerLabel(layer)}</span>
                        {layer.locked && <LockKey className="size-3 shrink-0 text-muted-foreground" />}
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          data-testid={`image-editor-layer-visibility-${layer.id}`}
                          aria-label={
                            layer.hidden
                              ? t('production.editor.showLayer')
                              : t('production.editor.hideLayer')
                          }
                          className="size-7 rounded-lg"
                          aria-pressed={layer.hidden === true}
                          onClick={() => patchLayer(layer.id, { hidden: layer.hidden !== true })}
                        >
                          {layer.hidden ? <EyeSlash /> : <Eye />}
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                data-testid={`image-editor-layer-actions-${layer.id}`}
                                aria-label={t('production.editor.layerActions')}
                                className="size-7 rounded-lg"
                              />
                            }
                          >
                            <Ellipsis />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-44">
                            <DropdownMenuItem
                              disabled={layer.locked || originalIndex >= document.layers.length - 1}
                              onClick={() => updateDocument((current) => moveEditorLayer(current, layer.id, 'up'))}
                            >
                              <CaretUp data-icon="inline-start" />
                              {t('production.editor.moveUp')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={layer.locked || originalIndex <= 0}
                              onClick={() => updateDocument((current) => moveEditorLayer(current, layer.id, 'down'))}
                            >
                              <CaretDown data-icon="inline-start" />
                              {t('production.editor.moveDown')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={layer.locked}
                              className="hover:text-destructive focus:text-destructive"
                              onClick={() => removeLayer(layer.id)}
                            >
                              <Trash2 data-icon="inline-start" />
                              {t('production.editor.deleteLayer')}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                            </>
                          )}
                        </SortableLayerRow>
                      )
                    })}
                  </SortableContext>
                  {createPortal(
                    <DragOverlay
                      zIndex={1000}
                      dropAnimation={{
                        duration: 200,
                        easing: 'cubic-bezier(0.2, 0, 0, 1)',
                      }}
                    >
                      {activeLayer && (
                        <div
                          aria-hidden="true"
                          data-testid="image-editor-layer-drag-overlay"
                          className="relative flex min-h-12 cursor-grabbing items-center gap-2 overflow-hidden rounded-xl border border-[#72a7ff]/60 bg-popover/90 p-1.5 text-foreground shadow-[0_34px_80px_-18px_rgba(0,0,0,0.96),0_14px_32px_-12px_rgba(0,0,0,0.72),0_0_0_1px_rgba(114,167,255,0.26)] backdrop-blur-2xl will-change-transform"
                          style={{
                            width: dragLayerWidth ?? undefined,
                            opacity: activeLayer.hidden === true ? 0.72 : 1,
                            transform: 'translateY(-3px) scale(1.04) rotate(-0.6deg)',
                            transformOrigin: 'center',
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-[#72a7ff] shadow-[0_0_10px_rgba(114,167,255,0.9)]"
                          />
                          <span className="flex size-5 shrink-0 items-center justify-center text-[#72a7ff]">
                            <DotsSixVertical className="size-4" weight="bold" />
                          </span>
                          {renderLayerThumbnail(activeLayer)}
                          <span className="min-w-0 flex-1 truncate text-xs font-medium">
                            {layerLabel(activeLayer)}
                          </span>
                          <span className="flex size-7 shrink-0 items-center justify-center text-muted-foreground">
                            {activeLayer.hidden ? <EyeSlash className="size-3.5" /> : <Eye className="size-3.5" />}
                          </span>
                        </div>
                      )}
                    </DragOverlay>,
                    window.document.body,
                  )}
                </DndContext>
              </div>
            </aside>

            <main ref={canvasFitRef} className="min-h-0 min-w-0">
              <div
                ref={canvasHostRef}
                data-testid="production-image-editor-canvas"
                onPointerDownCapture={onCanvasHostPointerDown}
                onPointerMove={onCanvasHostPointerMove}
                onPointerUp={finishMarquee}
                onPointerCancel={finishMarquee}
                className={cn(
                  'absolute inset-0 isolate overflow-hidden',
                  tool === 'vector' || imageTool !== null ? 'cursor-crosshair' : 'cursor-default',
                )}
              >
                <div aria-hidden="true"
                  data-testid={document.background === null ? 'image-editor-frame-checkerboard' : undefined}
                  className="pointer-events-none absolute z-0 shadow-[0_14px_40px_#0006]"
                  style={{
                    left: offsetX, top: offsetY, width: displayWidth, height: displayHeight,
                    ...(document.background === null ? {
                      background: '#ddd conic-gradient(#eee 25%, #ccc 0 50%, #eee 0 75%, #ccc 0) 0 0 / 16px 16px',
                    } : {}),
                  }} />
                <div className="absolute inset-0 z-10">
                <Stage
                  ref={stageRef}
                  width={viewport.width}
                  height={viewport.height}
                  onMouseDown={onStageMouseDown}
                  onPointerDown={onStagePointerDown}
                  onPointerMove={onStagePointerMove}
                  onPointerUp={finishStroke}
                  onPointerCancel={finishStroke}
                  onPointerLeave={finishStroke}
                  onDblClick={() => {
                    if (tool === 'vector') finishVectorDraft()
                  }}
                  onDblTap={() => {
                    if (tool === 'vector') finishVectorDraft()
                  }}
                >
                  <Layer>
                    <Group ref={frameGroupRef} x={offsetX} y={offsetY} scaleX={viewScale} scaleY={viewScale}>
                    <Group name="image-editor-frame-background">
                      <Rect
                        width={document.width}
                        height={document.height}
                        fill={document.background === undefined ? '#ffffff' : document.background ?? 'transparent'}
                        listening={false}
                      />
                    </Group>
                    <Group name="image-editor-frame-boundary">
                      <Rect width={document.width} height={document.height} stroke="rgba(255,255,255,0.5)"
                        strokeWidth={1} strokeScaleEnabled={false} listening={false} />
                    </Group>
                    <Group name="image-editor-frame-content">
                      {document.layers.map((layer) => {
                        const selectable = crop === null && tool === 'select' && imageTool === null
                        const brushBounds = layer.type === 'brush' ? editorBrushBounds(layer.strokes) : null
                        const editText = () => {
                          if (layer.type !== 'text' || layer.locked || !selectable) return
                          selectLayer(layer.id)
                          setEditingTextLayerId(layer.id)
                        }
                        return (
                          <Group
                            key={layer.id}
                            id={layer.id}
                            x={layer.x ?? 0}
                            y={layer.y ?? 0}
                            rotation={layer.rotation ?? 0}
                            scaleX={layer.type === 'brush' ? layer.scaleX ?? 1 : 1}
                            scaleY={layer.type === 'brush' ? layer.scaleY ?? 1 : 1}
                            visible={!layer.hidden && editingTextLayerId !== layer.id}
                            opacity={layer.opacity}
                            globalCompositeOperation={layer.blendMode ?? 'source-over'}
                            listening={selectable}
                            draggable={selectable && !layer.locked}
                            onMouseDown={(event) => selectLayer(layer.id, {
                              additive: event.evt.shiftKey || event.evt.metaKey || event.evt.ctrlKey,
                            })}
                            onTap={(event) => selectLayer(layer.id, {
                              additive: event.evt.shiftKey || event.evt.metaKey || event.evt.ctrlKey,
                            })}
                            onDblClick={editText}
                            onDblTap={editText}
                            onDragStart={() => onNodeDragStart(layer.id)}
                            onDragMove={(event) => onNodeDragMove(layer.id, event)}
                            dragBoundFunc={(position, event) => snapLayerDrag(layer.id, position, event.altKey === true)}
                            onDragEnd={(event) => onNodeDragEnd(layer.id, event)}
                            onTransformStart={() => { transformingRef.current = true }}
                            onTransformEnd={(event) => onNodeTransformEnd(layer, event)}
                          >
                            {layer.type === 'image' && <EditorImageContent layer={layer}
                              image={imageCacheRef.current.get(layer.assetId) ?? null} />}
                            {layer.type === 'text' && <EditorTextContent layer={layer} />}
                            {layer.type === 'shape' && <EditorShapeContent layer={layer} />}
                            {layer.type === 'vector' && <EditorVectorContent layer={layer} />}
                            {layer.type === 'brush' && brushBounds && (
                              <Group id={`${layer.id}-content`}
                                x={layer.flipX ? brushBounds.x * 2 + brushBounds.width : 0}
                                y={layer.flipY ? brushBounds.y * 2 + brushBounds.height : 0}
                                scaleX={layer.flipX ? -1 : 1} scaleY={layer.flipY ? -1 : 1}>
                                {layer.strokes.map((stroke, index) => <Line key={index}
                                  points={flattenPoints(stroke.points)} stroke={stroke.color}
                                  strokeWidth={stroke.width} lineCap="round" lineJoin="round" tension={0.3} />)}
                                {liveStroke?.layerId === layer.id && <Line
                                  points={flattenPoints(liveStroke.points)} stroke={liveStroke.color}
                                  strokeWidth={liveStroke.width} lineCap="round" lineJoin="round" tension={0.3} listening={false} />}
                              </Group>
                            )}
                          </Group>
                        )
                      })}
                    </Group>
                    <Group ref={decorationsRef}>
                      {margin > 0 && <Rect x={margin} y={margin} width={document.width - margin * 2}
                        height={document.height - margin * 2} stroke="#72a7ff" strokeWidth={1 / viewScale}
                        dash={[5 / viewScale, 4 / viewScale]} listening={false} />}
                      {guides.x !== null && <Line points={[guides.x, -offsetY / viewScale, guides.x, (viewport.height - offsetY) / viewScale]}
                        stroke="#ea67b4" strokeWidth={1 / viewScale} listening={false} />}
                      {guides.y !== null && <Line points={[-offsetX / viewScale, guides.y, (viewport.width - offsetX) / viewScale, guides.y]}
                        stroke="#ea67b4" strokeWidth={1 / viewScale} listening={false} />}
                      {!groupTransformEnabled && selectedLayerIds.length > 1 && selectedLayers.map((layer) => {
                        const bounds = editorLayerWorldBounds(layer)
                        return <Rect key={`selection-${layer.id}`} {...bounds}
                          stroke="#b5b3ad" strokeWidth={1.5 / viewScale} listening={false} />
                      })}
                      {crop === null && tool === 'select' && imageTool === null && selectedVectorLayer !== null && (
                        <>
                          {selectedVectorLayer.points.map((_point, index) => {
                            const world = editorVectorWorldPoint(selectedVectorLayer, index)
                            if (!world) return null
                            const anchorSize = 9 / viewScale
                            return (
                              <Group
                                key={`vector-anchor-${selectedVectorLayer.id}-${index}`}
                                x={world.x}
                                y={world.y}
                                draggable={!selectedVectorLayer.locked}
                                onMouseDown={(event) => {
                                  event.cancelBubble = true
                                  setSelectedVectorAnchorIndex(index)
                                }}
                                onTouchStart={(event) => {
                                  event.cancelBubble = true
                                  setSelectedVectorAnchorIndex(index)
                                }}
                                onDragStart={(event) => {
                                  event.cancelBubble = true
                                  vectorAnchorDraggingRef.current = true
                                  historyGroupRef.current = {
                                    target: event.target,
                                    recorded: false,
                                  }
                                  setSelectedVectorAnchorIndex(index)
                                }}
                                onDragMove={(event) => {
                                  moveVectorAnchor(selectedVectorLayer.id, index, {
                                    x: event.target.x(),
                                    y: event.target.y(),
                                  })
                                }}
                                onDragEnd={() => {
                                  vectorAnchorDraggingRef.current = false
                                  historyGroupRef.current = null
                                }}
                                onDblClick={(event) => {
                                  event.cancelBubble = true
                                  if (selectedVectorLayer.points.length > 2) {
                                    deleteVectorAnchor(selectedVectorLayer.id, index)
                                  }
                                }}
                                onDblTap={(event) => {
                                  event.cancelBubble = true
                                  if (selectedVectorLayer.points.length > 2) {
                                    deleteVectorAnchor(selectedVectorLayer.id, index)
                                  }
                                }}
                              >
                                <Rect
                                  x={-anchorSize / 2}
                                  y={-anchorSize / 2}
                                  width={anchorSize}
                                  height={anchorSize}
                                  cornerRadius={anchorSize / 2}
                                  fill={selectedVectorAnchorIndex === index ? '#72a7ff' : '#ffffff'}
                                  stroke="#72a7ff"
                                  strokeWidth={1.5 / viewScale}
                                  hitStrokeWidth={12 / viewScale}
                                />
                              </Group>
                            )
                          })}
                          {selectedVectorLayer.points.map((_point, index) => {
                            const midpoint = editorVectorSegmentMidpoint(selectedVectorLayer, index)
                            if (!midpoint) return null
                            const hitSize = 16 / viewScale
                            const arm = 3.5 / viewScale
                            return (
                              <Group
                                key={`vector-segment-add-${selectedVectorLayer.id}-${index}`}
                                x={midpoint.x}
                                y={midpoint.y}
                                onClick={(event) => {
                                  event.cancelBubble = true
                                  insertVectorAnchor(selectedVectorLayer, index)
                                }}
                                onTap={(event) => {
                                  event.cancelBubble = true
                                  insertVectorAnchor(selectedVectorLayer, index)
                                }}
                              >
                                <Rect
                                  x={-hitSize / 2}
                                  y={-hitSize / 2}
                                  width={hitSize}
                                  height={hitSize}
                                  cornerRadius={hitSize / 2}
                                  fill="#72a7ff"
                                  opacity={0.16}
                                />
                                <Line
                                  points={[-arm, 0, arm, 0]}
                                  stroke="#ffffff"
                                  strokeWidth={1.6 / viewScale}
                                  lineCap="round"
                                  listening={false}
                                />
                                <Line
                                  points={[0, -arm, 0, arm]}
                                  stroke="#ffffff"
                                  strokeWidth={1.6 / viewScale}
                                  lineCap="round"
                                  listening={false}
                                />
                              </Group>
                            )
                          })}
                        </>
                      )}
                      {tool === 'vector' && vectorDraft.length > 0 && (
                        <>
                          <Line
                            points={flattenPoints([
                              ...vectorDraft,
                              ...(vectorPointer ? [vectorPointer] : []),
                            ])}
                            stroke="#72a7ff" strokeWidth={2 / viewScale}
                            dash={[6 / viewScale, 4 / viewScale]}
                            lineCap="round" lineJoin="round" listening={false} />
                          {vectorDraft.map((point, index) => (
                            <Line key={`${index}-${point.x}-${point.y}`}
                              points={[point.x - 3 / viewScale, point.y, point.x + 3 / viewScale, point.y]}
                              stroke="#ffffff" strokeWidth={6 / viewScale}
                              lineCap="round" listening={false} />
                          ))}
                        </>
                      )}
                      {liveStroke?.erasing && selectedLayer?.type === 'image' && (
                        <Group x={selectedLayer.x} y={selectedLayer.y} rotation={selectedLayer.rotation} listening={false}>
                          <Group x={selectedLayer.flipX ? selectedLayer.width : 0} y={selectedLayer.flipY ? selectedLayer.height : 0}
                            scaleX={selectedLayer.flipX ? -1 : 1} scaleY={selectedLayer.flipY ? -1 : 1}>
                            <Line points={flattenPoints(liveStroke.points.map((point) => ({
                              x: point.x * selectedLayer.width, y: point.y * selectedLayer.height,
                            })))} stroke="#ea67b4" opacity={0.65} strokeWidth={brushWidth} lineCap="round" lineJoin="round" />
                          </Group>
                        </Group>
                      )}
                      {crop && <Rect ref={cropRectRef} {...crop} fill="rgba(114,167,255,0.14)"
                        stroke="#72a7ff" strokeWidth={1 / viewScale} strokeScaleEnabled={false} draggable
                        onDragMove={({ target }) => target.position({
                          x: Math.max(0, Math.min(document.width - crop.width, target.x())),
                          y: Math.max(0, Math.min(document.height - crop.height, target.y())),
                        })}
                        onDragEnd={({ target }) => setCrop({ ...crop, x: target.x(), y: target.y() })}
                        onTransformEnd={({ target }) => {
                          setGuides({ x: null, y: null })
                          setCrop({ x: target.x(), y: target.y(), width: crop.width * target.scaleX(), height: crop.height * target.scaleY() })
                          target.scale({ x: 1, y: 1 })
                        }} />}
                      {groupTransformEnabled && (
                        <Rect
                          ref={selectionRectRef}
                          name="image-editor-selection-bounds"
                          listening={false}
                          onTransformStart={startGroupTransform}
                          onTransform={previewGroupTransform}
                          onTransformEnd={finishGroupTransform}
                        />
                      )}
                      <Transformer
                        ref={transformerRef}
                        rotateEnabled={crop === null}
                        keepRatio={groupTransformEnabled || (crop
                          ? document.aspectLocked !== false
                          : selectedLayer?.aspectLocked ?? selectedLayer?.type !== 'text')}
                        flipEnabled={false}
                        ignoreStroke
                        anchorSize={5}
                        anchorStroke={groupTransformEnabled ? '#b5b3ad' : '#72a7ff'}
                        anchorFill="#ffffff"
                        anchorStyleFunc={(anchor) => {
                          anchor.hitStrokeWidth(10)
                          if (anchor.hasName('rotater')) {
                            anchor.cornerRadius(anchor.width() / 2)
                          }
                        }}
                        borderStroke={groupTransformEnabled ? '#b5b3ad' : '#72a7ff'}
                        borderStrokeWidth={1}
                        enabledAnchors={[
                          'top-left',
                          'top-right',
                          'bottom-left',
                          'bottom-right',
                        ]}
                        anchorDragBoundFunc={(_oldPoint, point, event) => {
                          resizeModifiersRef.current = { alt: event.altKey === true, shift: event.shiftKey === true }
                          return point
                        }}
                        boundBoxFunc={(oldBox, newBox) => {
                          const min = crop ? 1 : MIN_LAYER_SIZE
                          const minSize = min * viewScale
                          if (newBox.width < minSize || newBox.height < minSize) {
                            setGuides({ x: null, y: null })
                            return oldBox
                          }
                          if (crop && (newBox.x < offsetX - 0.01 || newBox.y < offsetY - 0.01 ||
                            newBox.x + newBox.width > offsetX + displayWidth + 0.01 ||
                            newBox.y + newBox.height > offsetY + displayHeight + 0.01)) return oldBox
                          const transformer = transformerRef.current
                          const anchor = transformer?.getActiveAnchor()
                          if (crop || document.snapping === false || resizeModifiersRef.current.alt ||
                            !anchor || anchor.startsWith('rotater')) {
                            setGuides({ x: null, y: null })
                            return newBox
                          }
                          const { box, guides } = editorSnapResize({
                            ...newBox,
                            x: (newBox.x - offsetX) / viewScale,
                            y: (newBox.y - offsetY) / viewScale,
                            width: newBox.width / viewScale,
                            height: newBox.height / viewScale,
                          }, anchor, snapTargets(selectedLayerId ?? undefined), SNAP_DISTANCE / viewScale,
                          (transformer?.keepRatio() ?? false) || resizeModifiersRef.current.shift)
                          if (box.width < min || box.height < min) {
                            setGuides({ x: null, y: null })
                            return newBox
                          }
                          setGuides(guides)
                          return {
                            ...newBox,
                            x: offsetX + box.x * viewScale,
                            y: offsetY + box.y * viewScale,
                            width: box.width * viewScale,
                            height: box.height * viewScale,
                          }
                        }}
                      />
                    </Group>
                    </Group>
                  </Layer>
                </Stage>
                </div>
                {marquee !== null && (
                  <div
                    aria-hidden="true"
                    data-testid="image-editor-marquee"
                    className="image-editor-marquee pointer-events-none absolute z-20"
                    style={{
                      left: offsetX + marquee.x * viewScale,
                      top: offsetY + marquee.y * viewScale,
                      width: marquee.width * viewScale,
                      height: marquee.height * viewScale,
                    }}
                  />
                )}
                <span className="pointer-events-none absolute z-10 font-mono text-[10px] text-white/70"
                  style={{ left: offsetX, top: offsetY - 19 }}>{document.width} × {document.height}</span>
                {editingTextLayer !== null &&
                  editingTextLayer.hidden !== true && (
                    <textarea
                      ref={inlineTextRef}
                      data-testid="image-editor-inline-text"
                      aria-label={t('production.editor.textContent')}
                      value={editingTextLayer.text}
                      rows={1}
                      spellCheck={false}
                      placeholder={t('production.editor.textPlaceholder')}
                      className="absolute z-10 resize-none overflow-hidden rounded-sm border-0 p-0 whitespace-pre-wrap caret-white outline-1 outline-offset-2 outline-[#72a7ff] placeholder:text-white/75 [field-sizing:content]"
                      style={{
                        left: offsetX + editingTextLayer.x * viewScale,
                        top: offsetY + editingTextLayer.y * viewScale,
                        width: editingTextLayer.width * viewScale,
                        maxHeight: editingTextLayer.height === undefined ? undefined : editingTextLayer.height * viewScale,
                        background: editingTextLayer.background ?? (editingTextLayer.text ? 'transparent' : '#0008'),
                        color: editingTextLayer.color,
                        fontFamily: editingTextLayer.fontFamily ?? TEXT_FONT,
                        fontWeight: editingTextLayer.fontWeight ?? 'normal',
                        fontStyle: editingTextLayer.italic ? 'italic' : 'normal',
                        fontSize: editingTextLayer.fontSize * viewScale,
                        letterSpacing: (editingTextLayer.letterSpacing ?? 0) * viewScale,
                        lineHeight: editingTextLayer.lineHeight ?? 1,
                        textAlign: editingTextLayer.align ?? 'left',
                        transform: `rotate(${editingTextLayer.rotation}deg)`,
                        transformOrigin: 'left top',
                      }}
                      onChange={(event) =>
                        patchLayer(editingTextLayer.id, {
                          text: event.target.value,
                        })
                      }
                      onBlur={() => setEditingTextLayerId(null)}
                      onPointerDown={(event) => event.stopPropagation()}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Escape' &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault()
                          event.stopPropagation()
                          setEditingTextLayerId(null)
                        }
                      }}
                    />
                  )}
              </div>
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex flex-col items-center gap-2 text-white sm:bottom-4">
                {selectedVectorLayer !== null && tool === 'select' && (
                  <div
                    data-testid="image-editor-vector-edit-hint"
                    className="pointer-events-auto flex items-center gap-2 rounded-xl border border-white/10 bg-black/60 px-2.5 py-1.5 text-[11px] text-white/70 shadow-lg backdrop-blur-xl"
                  >
                    <Path className="size-3.5 text-white/80" />
                    <span>{t('production.editor.vectorEditHint')}</span>
                  </div>
                )}
                {tool === 'vector' && (
                  <div
                    data-testid="image-editor-vector-hint"
                    className="pointer-events-auto flex items-center gap-2 rounded-xl border border-white/10 bg-black/60 px-2.5 py-1.5 text-[11px] text-white/70 shadow-lg backdrop-blur-xl"
                  >
                    <Path className="size-3.5 text-white/80" />
                    <span>{t('production.editor.vectorHint')}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="size-6 rounded-lg text-white/75 hover:bg-white/10 hover:text-white"
                      aria-label={t('production.editor.finishPath')}
                      title={t('production.editor.finishPath')}
                      disabled={vectorDraft.length < 2}
                      onClick={() => finishVectorDraft()}
                    >
                      <Check className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="size-6 rounded-lg text-white/75 hover:bg-white/10 hover:text-white"
                      aria-label={t('production.editor.cancelPath')}
                      title={t('production.editor.cancelPath')}
                      onClick={cancelVectorTool}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>
                )}
                <div
                  data-testid="image-editor-toolbar"
                  className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-border/70 bg-background/95 p-1.5 shadow-lg"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={cn(
                      'size-8 rounded-xl',
                      tool === 'select' && imageTool === null
                        ? 'bg-muted! text-foreground! hover:bg-muted! hover:text-foreground!'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                    aria-label={t('production.editor.select')}
                    title={t('production.editor.select')}
                    aria-pressed={tool === 'select' && imageTool === null}
                    onClick={() => selectLayer(selectedLayerId)}
                  >
                    <Cursor className="size-4" />
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground"
                          aria-label={t('production.editor.addShape')}
                          title={t('production.editor.addShape')}
                          data-testid="image-editor-add-shape"
                        />
                      }
                    >
                      <Shapes className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="top" align="center" className="w-40">
                      <DropdownMenuItem onClick={() => addShapeLayer('rectangle')}>
                        <Square data-icon="inline-start" />
                        {t('production.editor.shapes.rectangle')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => addShapeLayer('ellipse')}>
                        <Circle data-icon="inline-start" />
                        {t('production.editor.shapes.ellipse')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => addShapeLayer('triangle')}>
                        <Triangle data-icon="inline-start" />
                        {t('production.editor.shapes.triangle')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={cn(
                      'size-8 rounded-xl',
                      tool === 'vector'
                        ? 'bg-muted! text-foreground! hover:bg-muted! hover:text-foreground!'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                    aria-label={t('production.editor.vector')}
                    title={t('production.editor.vector')}
                    aria-pressed={tool === 'vector'}
                    data-testid="image-editor-vector"
                    onClick={startVectorTool}
                  >
                    <Path className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={t('production.editor.addText')}
                    title={t('production.editor.addText')}
                    data-testid="image-editor-add-text"
                    onClick={addTextLayer}
                  >
                    <TextT className="size-4" />
                  </Button>
                  <Popover open={imagePickerOpen} onOpenChange={setImagePickerOpen}>
                    <PopoverTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground"
                          aria-label={t('production.editor.addImage')}
                          title={t('production.editor.addImage')}
                          data-testid="image-editor-add-image"
                          disabled={uploadingImage}
                        />
                      }
                    >
                      <Images className="size-4" />
                    </PopoverTrigger>
                    <PopoverContent side="top" align="center" sideOffset={8} className="w-72 p-1.5">
                      <button
                        type="button"
                        data-testid="image-editor-upload-image"
                        className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs font-medium hover:bg-muted"
                        onClick={() => {
                          setImagePickerOpen(false)
                          window.requestAnimationFrame(() => uploadInputRef.current?.click())
                        }}
                      >
                        <span className="flex size-8 items-center justify-center rounded-md border border-border/70 bg-muted/40">
                          <UploadSimple className="size-4" />
                        </span>
                        {t('production.editor.uploadImage')}
                      </button>
                      <div className="my-1 border-t border-border/70" />
                      <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                        {t('production.editor.projectImages')}
                      </div>
                      <div className="max-h-72 overflow-y-auto">
                        {imageOptions.map((option) => (
                          <button
                            key={option.assetId}
                            type="button"
                            className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs hover:bg-muted"
                            onClick={() => {
                              setImagePickerOpen(false)
                              void addImageLayer(option)
                            }}
                          >
                            <img
                              src={option.url}
                              alt=""
                              className="size-10 shrink-0 rounded-md border border-border/70 object-cover"
                            />
                            <span className="truncate">{option.label}</span>
                          </button>
                        ))}
                        {imageOptions.length === 0 && (
                          <p className="px-2 py-3 text-center text-[11px] text-muted-foreground">
                            {t('production.editor.noProjectImages')}
                          </p>
                        )}
                      </div>
                    </PopoverContent>
                  </Popover>
                  <input
                    ref={uploadInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    data-testid="image-editor-upload-image-input"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0]
                      event.currentTarget.value = ''
                      if (file) void uploadImageLayer(file)
                    }}
                  />
                </div>
              </div>
            </main>

            <aside
              aria-label={t('production.editor.properties')}
              className="relative z-20 max-h-full self-start overflow-y-auto"
            >
              {selectedLayerIds.length === 0 ? <ImageEditorFrameProperties
                document={document} crop={crop} setCrop={setCrop} patch={patchFrame}
                applyCrop={() => {
                  if (crop) updateDocument((current) => cropEditorFrame(current, crop))
                  setCrop(null)
                }}
                download={() => void download()}
              /> : selectedLayerIds.length > 1 ? <ImageEditorMultiSelectionProperties
                count={selectedLayerIds.length}
                align={alignLayer}
                remove={() => removeLayers([...selectedLayerIds])}
              /> : selectedLayer !== null ? <ImageEditorLayerProperties key={selectedLayer.id}
                layer={selectedLayer} label={layerLabel(selectedLayer)} bounds={layerBounds} size={intrinsicSize}
                frame={document} patch={(patch) => patchLayer(selectedLayer.id, patch)}
                align={alignLayer} toggleSnap={() => patchFrame({ snapping: document.snapping === false })}
                fit={() => {
                  if (selectedLayer.type === 'image') patchLayer(selectedLayer.id, fitEditorImageLayer(document, selectedLayer))
                }}
                brushColor={brushColor} brushWidth={brushWidth} setBrushColor={setBrushColor} setBrushWidth={setBrushWidth}
                editTool={imageTool} setEditTool={setImageTool} tolerance={pixelTolerance} setTolerance={setPixelTolerance}
              /> : null}
            </aside>
          </div>
        )}
      </div>,
      window.document.body,
  )
}
