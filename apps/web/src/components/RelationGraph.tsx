import { useEffect, useMemo, useRef, useState } from 'react'
import { forceLayout, forceStep } from './relation-layout.js'
import { panViewBox, zoomViewBox } from './graph-viewport.js'
import type { Point, ViewBox } from './graph-viewport.js'

export type RelationGraphProps = {
  nodes: { id: string; name: string; color?: string }[]
  edges: { id: string; fromId: string; toId: string; label: string }[]
  onNodeClick(id: string): void
}

const VIEW_WIDTH = 800
const VIEW_HEIGHT = 600
const NODE_WIDTH = 96
const NODE_HEIGHT = 36
const NODE_SIZE = { width: NODE_WIDTH, height: NODE_HEIGHT }
/** Neutral node color when the entity carries no palette color (locations). */
const DEFAULT_NODE_COLOR = '#71717a' // zinc-500
/** Pixels of pointer travel before a press counts as a drag (not a click). */
const DRAG_THRESHOLD = 4
/** Interactive simulation: substeps per animation frame, max speed per
 *  substep, velocity retention. Lively but bounded so cards spring aside
 *  without overshooting into oscillation. */
const DRAG_SUBSTEPS = 3
const DRAG_TEMPERATURE = 12
const DRAG_DAMPING = 0.75

type DragState = {
  pointerId: number
  startClient: Point
  moved: boolean
} & (
  | { kind: 'node'; nodeId: string; cursorSvg: Point; grabOffset: Point }
  | { kind: 'pan'; startView: ViewBox; svgPerScreen: Point }
)

/** Interactive physics session: runs while a node is dragged. The dragged
 *  node is pinned to the cursor each frame; everyone else keeps simulating
 *  (collision spring, Coulomb, edge springs) and springs aside live. */
type DragPhysics = {
  positions: Map<string, Point>
  velocities: Map<string, Point>
  raf: number
}

/** Convert client coordinates to SVG viewBox coordinates. Returns null where
 *  the SVG geometry APIs are unavailable (jsdom) — interactions no-op there. */
function toSvgPoint(svg: SVGSVGElement, clientX: number, clientY: number): Point | null {
  if (typeof svg.getScreenCTM !== 'function') return null
  const ctm = svg.getScreenCTM()
  if (!ctm) return null
  const point = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
  return { x: point.x, y: point.y }
}

/**
 * SVG relation graph over the hand-rolled force layout. Interactions: wheel
 * zooms around the cursor, dragging the background pans, dragging a node
 * pins it to the cursor while the force simulation keeps running — other
 * cards are elastically pushed aside (an in-memory override on top of the
 * layout; the override resets when the underlying data changes). A press
 * that never moves past DRAG_THRESHOLD stays a click and reports onNodeClick.
 * Input is assumed clean — callers filter edges whose endpoints are not in
 * `nodes` (relations can be orphaned).
 */
export function RelationGraph({ nodes, edges, onNodeClick }: RelationGraphProps) {
  const layoutPositions = useMemo(
    () =>
      forceLayout(nodes, edges, {
        width: VIEW_WIDTH,
        height: VIEW_HEIGHT,
        nodeSize: NODE_SIZE,
      }),
    [nodes, edges],
  )
  const [overrides, setOverrides] = useState<ReadonlyMap<string, Point>>(new Map())
  const [view, setView] = useState<ViewBox>({ x: 0, y: 0, width: VIEW_WIDTH, height: VIEW_HEIGHT })
  const svgRef = useRef<SVGSVGElement | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const physicsRef = useRef<DragPhysics | null>(null)
  /** Set on pointer-up after a real drag: the click that follows is the
   *  drag's tail, not a selection. */
  const suppressClickRef = useRef(false)

  // Fresh data → fresh layout; dragged positions belong to the old data, and
  // any in-flight gesture/physics session ends with them.
  useEffect(() => {
    setOverrides(new Map())
    dragRef.current = null
    stopPhysics()
  }, [layoutPositions])

  const positions = useMemo(() => {
    if (overrides.size === 0) return layoutPositions
    const merged = new Map(layoutPositions)
    for (const [id, point] of overrides) merged.set(id, point)
    return merged
  }, [layoutPositions, overrides])

  // Latest merged positions for the event handlers (they live in a ref-world
  // effect and cannot close over per-render values).
  const positionsRef = useRef(positions)
  positionsRef.current = positions
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes
  const edgesRef = useRef(edges)
  edgesRef.current = edges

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

  const stopPhysics = () => {
    if (physicsRef.current) {
      cancelAnimationFrame(physicsRef.current.raf)
      physicsRef.current = null
    }
  }

  // Drag tracking uses window listeners instead of setPointerCapture: while
  // capture is held, Chrome retargets the gesture's trailing compatibility
  // click to the capture element, and node clicks would never reach the
  // node's onClick — breaking plain selection even without any movement.
  useEffect(() => {
    const startPhysics = () => {
      const physics: DragPhysics = {
        positions: new Map(positionsRef.current),
        velocities: new Map(),
        raf: 0,
      }
      for (const [id] of physics.positions) physics.velocities.set(id, { x: 0, y: 0 })
      const tick = () => {
        const drag = dragRef.current
        if (!drag || drag.kind !== 'node') return
        // Pin the dragged node to the cursor (kept out of the integration by
        // forceStep's pinnedId) and let everyone else react.
        physics.positions.set(drag.nodeId, {
          x: drag.cursorSvg.x + drag.grabOffset.x,
          y: drag.cursorSvg.y + drag.grabOffset.y,
        })
        for (let substep = 0; substep < DRAG_SUBSTEPS; substep += 1) {
          forceStep(physics.positions, physics.velocities, {
            nodes: nodesRef.current,
            edges: edgesRef.current,
            width: VIEW_WIDTH,
            height: VIEW_HEIGHT,
            nodeSize: NODE_SIZE,
            temperature: DRAG_TEMPERATURE,
            damping: DRAG_DAMPING,
            pinnedId: drag.nodeId,
          })
        }
        setOverrides(new Map(physics.positions))
        physics.raf = requestAnimationFrame(tick)
      }
      physics.raf = requestAnimationFrame(tick)
      physicsRef.current = physics
    }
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
        // Physics starts only once the press proves to be a drag — plain
        // clicks never disturb the graph.
        if (!wasMoved) startPhysics()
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
      // Only a NODE drag can end over its own node and leak a click into the
      // selection handler; a pan's click targets the common ancestor.
      suppressClickRef.current = drag.kind === 'node' && drag.moved
      dragRef.current = null
      stopPhysics()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      stopPhysics()
    }
    // nodes/edges/positions reach the drag loop through refs; a data change
    // mid-drag ends the gesture via the overrides reset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        backgroundImage: 'radial-gradient(circle, #d4d4d8 1px, transparent 1px)',
        backgroundSize: '24px 24px',
      }}
    >
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
        preserveAspectRatio="xMidYMid meet"
        className="h-full w-full"
        role="img"
        aria-label="关系图谱"
        style={{ touchAction: 'none' }}
        onPointerDown={onBackgroundPointerDown}
      >
        {edges.map((edge) => {
          const from = positions.get(edge.fromId)
          const to = positions.get(edge.toId)
          if (!from || !to) return null
          return (
            <g key={edge.id}>
              <line
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke="#a1a1aa"
                strokeWidth={1.5}
              />
              <text
                x={(from.x + to.x) / 2}
                y={(from.y + to.y) / 2 - 6}
                textAnchor="middle"
                fontSize={12}
                fill="#52525b"
                stroke="#ffffff"
                strokeWidth={3}
                paintOrder="stroke"
              >
                {edge.label}
              </text>
            </g>
          )
        })}
        {nodes.map((node) => {
          const point = positions.get(node.id)
          if (!point) return null
          return (
            <g
              key={node.id}
              data-testid={`relation-node-${node.id}`}
              style={{ cursor: 'grab' }}
              onPointerDown={(event) => onNodePointerDown(event, node.id)}
              onClick={() => onNodeClickGuard(node.id)}
            >
              <rect
                x={point.x - NODE_WIDTH / 2}
                y={point.y - NODE_HEIGHT / 2}
                width={NODE_WIDTH}
                height={NODE_HEIGHT}
                rx={8}
                fill={node.color ?? DEFAULT_NODE_COLOR}
              />
              <text
                x={point.x}
                y={point.y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={13}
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
