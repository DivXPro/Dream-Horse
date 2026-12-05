import { useEffect, useMemo, useRef, useState } from 'react'
import type { Simulation } from 'd3-force'
import { useTranslation } from '@/i18n/index.js'
import { createForceSimulation, forceLayout } from './relation-layout.js'
import type { SimEdge, SimNode } from './relation-layout.js'
import {
  layoutRelationLabels,
  RELATION_LABEL_FONT_SIZE,
  RELATION_LABEL_LINE_HEIGHT,
  RELATION_LABEL_PADDING_Y,
} from './relation-label-layout.js'
import { panViewBox, zoomViewBox } from './graph-viewport.js'
import type { Point, ViewBox } from './graph-viewport.js'

export type RelationGraphProps = {
  nodes: { id: string; name: string; color?: string; imageUrl?: string }[]
  edges: { id: string; fromId: string; toId: string; label: string }[]
  onNodeClick(id: string): void
}

const VIEW_WIDTH = 800
const VIEW_HEIGHT = 600
// 竖版小卡片(高:宽 = 4:3):有形象图铺图,无图铺角色色;底部渐变遮罩上压人名。
const NODE_WIDTH = 72
const NODE_HEIGHT = 96
const NODE_SIZE = { width: NODE_WIDTH, height: NODE_HEIGHT }
/** 人名基线距卡片下沿的距离(svg units)。 */
const NAME_BOTTOM_PAD = 7

/**
 * iOS 图标的「圆角」是 n≈4.552 的超椭圆(squircle):整条轮廓连续弯曲,
 * 没有真正的直边,角比对角圆弧更饱满——SVG 的 rx 只能给圆弧,做不到。
 * 这里用 4 段三次贝塞尔拟合整圈超椭圆(每象限一段),控制系数 k≈0.9568
 * 时曲线在 45° 处恰好过超椭圆对角点 0.8588(圆弧只有 0.7071)。
 * 返回整圈闭合 path(绝对坐标,2 位小数)。
 */
const SQUIRCLE_K = 0.9568
export function squirclePath(x: number, y: number, width: number, height: number): string {
  const a = width / 2
  const b = height / 2
  const cx = x + a
  const cy = y + b
  const ka = a * SQUIRCLE_K
  const kb = b * SQUIRCLE_K
  const n = (v: number) => Math.round(v * 100) / 100
  return [
    `M ${n(cx)} ${n(cy - b)}`,
    `C ${n(cx + ka)} ${n(cy - b)} ${n(cx + a)} ${n(cy - kb)} ${n(cx + a)} ${n(cy)}`,
    `C ${n(cx + a)} ${n(cy + kb)} ${n(cx + ka)} ${n(cy + b)} ${n(cx)} ${n(cy + b)}`,
    `C ${n(cx - ka)} ${n(cy + b)} ${n(cx - a)} ${n(cy + kb)} ${n(cx - a)} ${n(cy)}`,
    `C ${n(cx - a)} ${n(cy - kb)} ${n(cx - ka)} ${n(cy - b)} ${n(cx)} ${n(cy - b)}`,
    'Z',
  ].join(' ')
}
/** Size of the directed-edge arrow marker (svg units). */
const ARROW_SIZE = 8
/** Neutral node color when the entity carries no palette color (sets). */
const DEFAULT_NODE_COLOR = '#71717a' // zinc-500
/** Pixels of pointer travel before a press counts as a drag (not a click). */
const DRAG_THRESHOLD = 4
/** Alpha target while dragging (d3's canonical reheat value): the sim runs
 *  hot enough that cards spring aside elastically. */
const DRAG_ALPHA_TARGET = 0.3

type DragState = {
  pointerId: number
  startClient: Point
  moved: boolean
} & (
  | { kind: 'node'; nodeId: string; cursorSvg: Point; grabOffset: Point }
  | { kind: 'pan'; startView: ViewBox; svgPerScreen: Point }
)

/** Convert client coordinates to SVG viewBox coordinates. Returns null where
 *  the SVG geometry APIs are unavailable (jsdom) — interactions no-op there. */
function toSvgPoint(svg: SVGSVGElement, clientX: number, clientY: number): Point | null {
  if (typeof svg.getScreenCTM !== 'function') return null
  const ctm = svg.getScreenCTM()
  if (!ctm) return null
  const point = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
  return { x: point.x, y: point.y }
}

function snapshotPositions(simulation: Simulation<SimNode, SimEdge>): Map<string, Point> {
  return new Map(
    simulation.nodes().map((node) => [node.id, { x: node.x ?? 0, y: node.y ?? 0 }]),
  )
}

/**
 * SVG relation graph over a d3-force simulation. The initial arrangement is
 * converged synchronously (static, deterministic); the simulation then rests
 * at alpha 0 until interaction reheats it: dragging a node pins it to the
 * cursor via fx/fy and raises the alpha target, so other cards spring aside
 * live, and on release the target returns to 0 and the graph settles with
 * residual warmth instead of freezing. Wheel zooms around the cursor,
 * dragging the background pans. A press that never moves past DRAG_THRESHOLD
 * stays a click and reports onNodeClick. Input is assumed clean — callers
 * filter edges whose endpoints are not in `nodes` (relations can be
 * orphaned).
 */
export function RelationGraph({ nodes, edges, onNodeClick }: RelationGraphProps) {
  const { t } = useTranslation()
  // Static first paint (identical math to the live sim's pre-run below, so
  // the swap is invisible); the live simulation takes over after mount.
  const staticPositions = useMemo(
    () =>
      forceLayout(nodes, edges, {
        width: VIEW_WIDTH,
        height: VIEW_HEIGHT,
        nodeSize: NODE_SIZE,
      }),
    [nodes, edges],
  )
  const [livePositions, setLivePositions] = useState<ReadonlyMap<string, Point> | null>(null)
  const positions = livePositions ?? staticPositions
  const edgeById = useMemo(() => new Map(edges.map((edge) => [edge.id, edge])), [edges])
  const labelPlacements = useMemo(
    () =>
      layoutRelationLabels(
        nodes.map((node) => node.id),
        edges,
        positions,
        NODE_SIZE,
        { width: VIEW_WIDTH, height: VIEW_HEIGHT },
      ),
    [nodes, edges, positions],
  )

  const [view, setView] = useState<ViewBox>({ x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT })
  const svgRef = useRef<SVGSVGElement | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const simRef = useRef<Simulation<SimNode, SimEdge> | null>(null)
  const simNodesRef = useRef<Map<string, SimNode>>(new Map())
  /** Set on pointer-up after a real drag: the click that follows is the
   *  drag's tail, not a selection. */
  const suppressClickRef = useRef(false)

  // The persistent simulation. Rebuilt when the underlying data changes (the
  // parents memoize their node/edge arrays, so identity changes only then);
  // dragged positions belong to the old data and reset with it.
  useEffect(() => {
    const simulation = createForceSimulation(nodes, edges, {
      width: VIEW_WIDTH,
      height: VIEW_HEIGHT,
      nodeSize: NODE_SIZE,
    })
    // Converge synchronously to the static layout, THEN attach the tick
    // listener — the graph opens still, physics only wakes on interaction.
    simulation.stop()
    simulation.tick(300)
    simulation.on('tick', () => setLivePositions(snapshotPositions(simulation)))
    simRef.current = simulation
    simNodesRef.current = new Map(simulation.nodes().map((node) => [node.id, node]))
    setLivePositions(snapshotPositions(simulation))
    return () => {
      simulation.stop()
      simRef.current = null
      simNodesRef.current = new Map()
      dragRef.current = null
    }
  }, [nodes, edges])

  // React's root wheel listener is passive, so preventDefault must come from
  // a native listener — otherwise the page scrolls while zooming the graph.
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const center = toSvgPoint(svg, event.clientX, event.clientY)
      if (!center) return
      const factor = Math.exp(event.deltaY * 0.0015)
      setView((current) => zoomViewBox(current, center, factor))
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [])

  // Drag tracking uses window listeners instead of setPointerCapture: while
  // capture is held, Chrome retargets the gesture's trailing compatibility
  // click to the capture element, and node clicks would never reach the
  // node's onClick — breaking plain selection even without any movement.
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const svg = svgRef.current
      const drag = dragRef.current
      if (!svg || !drag || drag.pointerId !== event.pointerId) return
      const wasMoved = drag.moved
      if (
        !wasMoved &&
        Math.hypot(event.clientX - drag.startClient.x, event.clientY - drag.startClient.y) <=
          DRAG_THRESHOLD
      )
        return
      drag.moved = true
      if (drag.kind === 'node') {
        // Node drags never change the viewBox, so the CTM is stable and SVG
        // coordinates of press/cursor stay comparable.
        const current = toSvgPoint(svg, event.clientX, event.clientY)
        if (!current) return
        drag.cursorSvg = current
        const simNode = simNodesRef.current.get(drag.nodeId)
        if (!simNode) return
        simNode.fx = current.x + drag.grabOffset.x
        simNode.fy = current.y + drag.grabOffset.y
        // Reheat only once the press proves to be a drag — plain clicks
        // never disturb the graph.
        if (!wasMoved) simRef.current?.alphaTarget(DRAG_ALPHA_TARGET).restart()
      } else {
        // Screen-space delta × the gesture-start scale. Converting the cursor
        // to SVG coords here instead would mix coordinate systems: each pan
        // step changes the CTM, so the same screen point maps to a different
        // SVG point — a feedback loop that reads as jitter.
        setView(
          panViewBox(
            drag.startView,
            (event.clientX - drag.startClient.x) * drag.svgPerScreen.x,
            (event.clientY - drag.startClient.y) * drag.svgPerScreen.y,
          ),
        )
      }
    }
    const onUp = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      if (drag.kind === 'node' && drag.moved) {
        // Release: unpin and let the sim cool from its current alpha — the
        // graph settles with residual warmth rather than freezing.
        const simNode = simNodesRef.current.get(drag.nodeId)
        if (simNode) {
          simNode.fx = null
          simNode.fy = null
        }
        simRef.current?.alphaTarget(0)
      }
      // Only a NODE drag can end over its own node and leak a click into the
      // selection handler; a pan's click targets the common ancestor.
      suppressClickRef.current = drag.kind === 'node' && drag.moved
      dragRef.current = null
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  const onNodePointerDown = (event: React.PointerEvent, nodeId: string) => {
    const svg = svgRef.current
    if (!svg || event.button !== 0) return
    const start = toSvgPoint(svg, event.clientX, event.clientY)
    const startPos = positions.get(nodeId)
    if (!start || !startPos) return
    // A fresh press supersedes any stale suppression: a drag's trailing click
    // may target the svg (common ancestor of press node and release point)
    // instead of the node, never reaching the guard that would consume it.
    suppressClickRef.current = false
    event.stopPropagation() // keep the background pan out of this gesture
    dragRef.current = {
      kind: 'node',
      pointerId: event.pointerId,
      startClient: { x: event.clientX, y: event.clientY },
      cursorSvg: start,
      // Where on the card the grab landed, so the card doesn't jump to
      // center itself on the cursor when the drag starts.
      grabOffset: { x: startPos.x - start.x, y: startPos.y - start.y },
      nodeId,
      moved: false,
    }
  }

  const onBackgroundPointerDown = (event: React.PointerEvent) => {
    const svg = svgRef.current
    if (!svg || event.button !== 0 || typeof svg.getScreenCTM !== 'function') return
    const ctm = svg.getScreenCTM()
    if (!ctm) return
    dragRef.current = {
      kind: 'pan',
      pointerId: event.pointerId,
      startClient: { x: event.clientX, y: event.clientY },
      // SVG units per screen pixel, fixed for the whole gesture (the CTM's
      // scale is zoom-dependent but origin-independent, so panning does not
      // change it). a/d also absorb preserveAspectRatio letterboxing.
      svgPerScreen: { x: 1 / ctm.a, y: 1 / ctm.d },
      startView: view,
      moved: false,
    }
  }

  const onNodeClickGuard = (nodeId: string) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    onNodeClick(nodeId)
  }

  return (
    <div
      data-testid="relation-graph"
      className="h-full w-full"
      style={{
        // laper-style dotted backdrop.
        backgroundImage:
          'radial-gradient(circle, var(--canvas-grid-dot, #d4d4d8) 1px, transparent 1px)',
        backgroundSize: '24px 24px',
      }}
    >
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
        preserveAspectRatio="xMidYMid meet"
        className="h-full w-full"
        role="img"
        aria-label={t('entity.relationGraph')}
        style={{ touchAction: 'none' }}
        onPointerDown={onBackgroundPointerDown}
      >
        {edges.map((edge) => {
          const from = positions.get(edge.fromId)
          const to = positions.get(edge.toId)
          if (!from || !to) return null
          const dx = to.x - from.x
          const dy = to.y - from.y
          const angle = Math.atan2(dy, dx)
          // 箭头终点缩进一点，避免被节点矩形盖住。
          const targetX = to.x - (NODE_WIDTH / 2 + 2) * Math.cos(angle)
          const targetY = to.y - (NODE_HEIGHT / 2 + 2) * Math.sin(angle)
          return (
            <g key={edge.id}>
              <line
                x1={from.x}
                y1={from.y}
                x2={targetX}
                y2={targetY}
                stroke="var(--canvas-edge, #a1a1aa)"
                strokeWidth={1.5}
                markerEnd="url(#relation-arrow)"
              />
            </g>
          )
        })}
        {Array.from(labelPlacements.values()).map((placement) => {
          const edge = edgeById.get(placement.id)
          if (!edge) return null
          const { rect } = placement
          return (
            <g
              key={`label-${placement.id}`}
              data-testid={`relation-edge-label-${placement.id}`}
            >
              <title>{edge.label}</title>
              {placement.leader !== null && (
                <line
                  x1={placement.leader.from.x}
                  y1={placement.leader.from.y}
                  x2={placement.leader.to.x}
                  y2={placement.leader.to.y}
                  stroke="var(--canvas-edge, #a1a1aa)"
                  strokeWidth={1}
                  strokeDasharray="2 3"
                  opacity={0.65}
                  style={{ pointerEvents: 'none' }}
                />
              )}
              <rect
                x={rect.x}
                y={rect.y}
                width={rect.width}
                height={rect.height}
                rx={6}
                fill="var(--popover)"
                stroke="var(--border)"
                strokeWidth={0.8}
              />
              <text
                x={rect.x + rect.width / 2}
                textAnchor="middle"
                fontSize={RELATION_LABEL_FONT_SIZE}
                fontWeight={500}
                fill="var(--popover-foreground)"
                style={{ userSelect: 'none' }}
              >
                {placement.lines.map((line, index) => (
                  <tspan
                    key={`${placement.id}-line-${index}`}
                    x={rect.x + rect.width / 2}
                    y={
                      rect.y +
                      RELATION_LABEL_PADDING_Y +
                      RELATION_LABEL_FONT_SIZE * 0.82 +
                      index * RELATION_LABEL_LINE_HEIGHT
                    }
                  >
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          )
        })}
        <defs>
          <marker
            id="relation-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth={ARROW_SIZE}
            markerHeight={ARROW_SIZE}
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--canvas-edge, #a1a1aa)" />
          </marker>
          {/* 卡片底部的加黑渐变:上半透明,落端 60% 黑,压出人名对比度。 */}
          <linearGradient id="relation-node-shade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#000000" stopOpacity={0} />
            <stop offset="45%" stopColor="#000000" stopOpacity={0} />
            <stop offset="100%" stopColor="#000000" stopOpacity={0.6} />
          </linearGradient>
        </defs>
        {nodes.map((node) => {
          const point = positions.get(node.id)
          if (!point) return null
          const cardX = point.x - NODE_WIDTH / 2
          const cardY = point.y - NODE_HEIGHT / 2
          // 底色/渐变遮罩/形象图裁剪共用同一条超椭圆轮廓。
          const cardPath = squirclePath(cardX, cardY, NODE_WIDTH, NODE_HEIGHT)
          return (
            <g
              key={node.id}
              data-testid={`relation-node-${node.id}`}
              style={{ cursor: 'grab' }}
              onPointerDown={(event) => onNodePointerDown(event, node.id)}
              onClick={() => onNodeClickGuard(node.id)}
            >
              {/* 底色:角色色;有形象图时也作为图片加载前的垫底。 */}
              <path d={cardPath} fill={node.color ?? DEFAULT_NODE_COLOR} />
              {node.imageUrl !== undefined && (
                <>
                  <clipPath id={`relation-clip-${node.id}`}>
                    <path d={cardPath} />
                  </clipPath>
                  <image
                    href={node.imageUrl}
                    x={cardX}
                    y={cardY}
                    width={NODE_WIDTH}
                    height={NODE_HEIGHT}
                    preserveAspectRatio="xMidYMid slice"
                    clipPath={`url(#relation-clip-${node.id})`}
                  />
                </>
              )}
              <path
                d={cardPath}
                fill="url(#relation-node-shade)"
                style={{ pointerEvents: 'none' }}
              />
              <text
                x={point.x}
                y={point.y + NODE_HEIGHT / 2 - NAME_BOTTOM_PAD}
                textAnchor="middle"
                fontSize={12}
                fontWeight={500}
                fill="#ffffff"
                style={{ pointerEvents: 'none', userSelect: 'none' }}
              >
                {node.name}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}
