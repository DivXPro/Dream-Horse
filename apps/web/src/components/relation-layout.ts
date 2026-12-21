/**
 * d3-force backed layout for the relation graph. The hand-rolled force field
 * was replaced by d3's simulation (velocity Verlet + alpha temperature) after
 * its drag-reheat interaction model proved to be the feel we want; rendering
 * and interaction wiring stay ours (SVG, pan/zoom, click suppression).
 *
 * Forces:
 * - link: edge springs, ideal length 150 (d3 default strength).
 * - charge: many-body repulsion, cut off at ~2.7× the ideal length so
 *   distant nodes don't cram each other onto the canvas frame.
 * - collide: CUSTOM rectangular collision (d3's forceCollide is circles):
 *   AABB overlap (+ padding) projects pairs apart along the minimal
 *   translation axis, full strength like d3's collide (not alpha-scaled).
 * - x/y: weak pull toward the canvas center.
 * - boundary: hard clamp to a 40px margin (velocity into the wall zeroed).
 *
 * Determinism: initialization is a degree-sorted phyllotaxis spiral (hubs
 * near the center), d3-force's internal randomness is a seeded LCG, and the
 * pairwise collision pass iterates in index order — same input, same layout.
 */

import { forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force'
import type { Force, Simulation, SimulationLinkDatum, SimulationNodeDatum } from 'd3-force'

export type LayoutNode = { id: string }
export type LayoutEdge = { fromId: string; toId: string }
export type NodeSize = { width: number; height: number }
export type Point = { x: number; y: number }

export type SimNode = SimulationNodeDatum & { id: string }
export type SimEdge = SimulationLinkDatum<SimNode>

const MARGIN = 40
/** Ideal edge length (d3 link distance). */
const IDEAL_LENGTH = 150
/** Breathing room the collision force keeps between cards. */
const NODE_PADDING = 12
const DEFAULT_NODE_SIZE: NodeSize = { width: 96, height: 36 }
/** Ticks run synchronously for the static initial layout. */
const STATIC_TICKS = 300
/** Golden angle (rad): successive init points step 137.5° around the spiral. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
/** Many-body charge; negative repels. Sized against the 150px link distance
 *  (d3's -30 default suits ~30px graphs) so isolated nodes spread out. */
const CHARGE = -400
/** Charge cutoff — no repulsion beyond this range. */
const CHARGE_DISTANCE_MAX = 2.7 * IDEAL_LENGTH
/** Weak per-axis pull toward the canvas center. */
const CENTER_PULL = 0.03

/** Rectangular collision force: AABB overlap → projection along the minimal
 *  translation axis. Like d3's forceCollide this ignores alpha — a cool sim
 *  must still resolve overlaps, and projection (not force) is what
 *  guarantees separation; two passes per tick settle chains of contacts. */
function forceRectCollide(size: NodeSize, padding: number): Force<SimNode, SimEdge> {
  let nodes: SimNode[] = []
  const halfW = size.width / 2
  const halfH = size.height / 2
  const force = () => {
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i]!
          const b = nodes[j]!
          const dx = (a.x ?? 0) - (b.x ?? 0)
          const dy = (a.y ?? 0) - (b.y ?? 0)
          const overlapX = halfW * 2 + padding - Math.abs(dx)
          const overlapY = halfH * 2 + padding - Math.abs(dy)
          if (overlapX <= 0 || overlapY <= 0) continue
          if (overlapX < overlapY) {
            const sign = dx === 0 ? (i < j ? 1 : -1) : Math.sign(dx)
            const push = (overlapX / 2) * sign
            a.x = (a.x ?? 0) + push
            b.x = (b.x ?? 0) - push
          } else {
            const sign = dy === 0 ? (i < j ? 1 : -1) : Math.sign(dy)
            const push = (overlapY / 2) * sign
            a.y = (a.y ?? 0) + push
            b.y = (b.y ?? 0) - push
          }
        }
      }
    }
  }
  force.initialize = (initialized: SimNode[]) => {
    nodes = initialized
  }
  return force
}

/** Hard boundary: clamp to the margin and zero the velocity into the wall. */
function forceBoundary(width: number, height: number, margin: number): Force<SimNode, SimEdge> {
  let nodes: SimNode[] = []
  const force = () => {
    for (const node of nodes) {
      if ((node.x ?? 0) < margin) {
        node.x = margin
        node.vx = 0
      } else if ((node.x ?? 0) > width - margin) {
        node.x = width - margin
        node.vx = 0
      }
      if ((node.y ?? 0) < margin) {
        node.y = margin
        node.vy = 0
      } else if ((node.y ?? 0) > height - margin) {
        node.y = height - margin
        node.vy = 0
      }
    }
  }
  force.initialize = (initialized: SimNode[]) => {
    nodes = initialized
  }
  return force
}

/** Degree-sorted phyllotaxis: most-connected nodes first (near the center). */
function initialPositions(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  width: number,
  height: number,
  nodeSize: NodeSize,
): SimNode[] {
  const ids = new Set(nodes.map((node) => node.id))
  const degrees = new Map<string, number>()
  for (const edge of edges) {
    if (!ids.has(edge.fromId) || !ids.has(edge.toId)) continue
    degrees.set(edge.fromId, (degrees.get(edge.fromId) ?? 0) + 1)
    degrees.set(edge.toId, (degrees.get(edge.toId) ?? 0) + 1)
  }
  const ordered = nodes
    .map((node, index) => ({ node, index }))
    .sort((a, b) => (degrees.get(b.node.id) ?? 0) - (degrees.get(a.node.id) ?? 0) || a.index - b.index)
  const centerX = width / 2
  const centerY = height / 2
  if (ordered.length === 1) return [{ id: ordered[0]!.node.id, x: centerX, y: centerY }]
  // Spiral spacing: tight enough that hubs cluster, capped so big graphs
  // still fill the canvas instead of overflowing it.
  const radiusAvailable =
    Math.min(width, height) / 2 - MARGIN - Math.max(nodeSize.width, nodeSize.height) / 2
  const spacing = Math.min(
    IDEAL_LENGTH / 2,
    radiusAvailable / Math.sqrt(Math.max(ordered.length - 0.5, 1)),
  )
  return ordered.map(({ node }, index) => {
    const radius = spacing * Math.sqrt(index + 0.5)
    const angle = index * GOLDEN_ANGLE - Math.PI / 2
    return {
      id: node.id,
      x: centerX + radius * Math.cos(angle),
      y: centerY + radius * Math.sin(angle),
    }
  })
}

export type ForceSimulationOptions = {
  width: number
  height: number
  nodeSize?: NodeSize
}

/**
 * A configured d3 simulation (NOT started). The component keeps it alive at
 * low alpha for drag-reheat interactions; forceLayout runs it synchronously
 * for the static initial arrangement.
 */
export function createForceSimulation(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: ForceSimulationOptions,
): Simulation<SimNode, SimEdge> {
  const nodeSize = opts.nodeSize ?? DEFAULT_NODE_SIZE
  const ids = new Set(nodes.map((node) => node.id))
  const simNodes = initialPositions(nodes, edges, opts.width, opts.height, nodeSize)
  const simLinks: SimEdge[] = edges
    .filter((edge) => ids.has(edge.fromId) && ids.has(edge.toId))
    .map((edge) => ({ source: edge.fromId, target: edge.toId }))
  return forceSimulation<SimNode>(simNodes)
    .force(
      'link',
      forceLink<SimNode, SimEdge>(simLinks)
        .id((node) => node.id)
        .distance(IDEAL_LENGTH),
    )
    .force('charge', forceManyBody().strength(CHARGE).distanceMax(CHARGE_DISTANCE_MAX))
    .force('collide', forceRectCollide(nodeSize, NODE_PADDING))
    .force('x', forceX<SimNode>(opts.width / 2).strength(CENTER_PULL))
    .force('y', forceY<SimNode>(opts.height / 2).strength(CENTER_PULL))
    .force('boundary', forceBoundary(opts.width, opts.height, MARGIN))
}

/** Static layout: the same simulation, converged synchronously. */
export function forceLayout(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: ForceSimulationOptions,
): ReadonlyMap<string, Point> {
  const simulation = createForceSimulation(nodes, edges, opts)
  simulation.stop()
  simulation.tick(STATIC_TICKS)
  return new Map(simulation.nodes().map((node) => [node.id, { x: node.x ?? 0, y: node.y ?? 0 }]))
}
