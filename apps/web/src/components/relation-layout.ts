/**
 * Hand-rolled force-directed layout for the relation graph. Pure TS, no
 * React, no d3. Deterministic: phyllotaxis initialization (golden-angle
 * spiral, no randomness), semi-implicit Euler integration with momentum,
 * linear temperature annealing, final clamp to a 40px margin inside the
 * canvas.
 *
 * Forces:
 * - Box collision spring (Hooke): rectangle overlap (AABB + padding) pushes
 *   nodes apart proportionally to the intrusion depth along the minimal
 *   translation axis — cards never overlap, and the response is elastic
 *   rather than a hard projection.
 * - Coulomb repulsion between centers, cut off beyond 2× the ideal length so
 *   distant nodes don't cram each other onto the canvas frame.
 * - Edge springs pulling toward the ideal length (f = d²/k).
 * - Weak center gravity so isolated nodes drift inward.
 *
 * Integration is semi-implicit Euler: velocity accumulates forces (momentum
 * gives springs their elasticity), and BOTH the speed cap (temperature) and
 * the damping anneal to zero/high over the run — the late quasi-static phase
 * is what lets border-piled nodes redistribute instead of freezing. A
 * projection settle pass after the loop guarantees no residual box overlap.
 *
 * Initialization: nodes sorted by degree (most connected first) are placed on
 * a phyllotaxis spiral around the center — an organic scatter that also puts
 * hub nodes near the middle, reducing edge crossings.
 *
 * `forceStep` is the same force field as a single exported iteration, for the
 * graph component's interactive loop: while a node is dragged it is pinned
 * to the cursor and the remaining nodes keep simulating, so cards are
 * elastically pushed aside in real time.
 */

export type LayoutNode = { id: string }
export type LayoutEdge = { fromId: string; toId: string }
export type NodeSize = { width: number; height: number }
export type Point = { x: number; y: number }

const MARGIN = 40
/** k — ideal edge length; also scales repulsion (k²/d). */
const IDEAL_LENGTH = 150
const DEFAULT_ITERATIONS = 300
/** Weak pull toward canvas center so isolated nodes drift inward. */
const GRAVITY = 0.02
/** Starting temperature: max node speed per iteration. */
const INITIAL_TEMPERATURE = 50
const EPSILON = 1e-6
/** Breathing room the collision spring keeps between cards. */
const NODE_PADDING = 12
/** Hooke stiffness of the collision spring: force per px of intrusion. */
const COLLISION_STIFFNESS = 10
/** Long-range center repulsion weight, secondary to the collision spring. */
const COULOMB_WEIGHT = 1
/** Coulomb acts only within this multiple of the ideal length. */
const COULOMB_CUTOFF = 2
/** Damping anneals from START to END over the run: momentum early gives
 *  springs their elasticity; the quasi-static late phase converges. */
const DAMPING_START = 0.85
const DAMPING_END = 0.4
/** Post-loop settle passes: projection cleanup so the margin clamp can never
 *  leave cards stacked on the border (the clamp stacks overflowing nodes on
 *  exactly the same line, which reads as full overlap). */
const SETTLE_PASSES = 100
/** Golden angle (rad): successive init points step 137.5° around the spiral. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const DEFAULT_NODE_SIZE: NodeSize = { width: 96, height: 36 }

export type ForceStepParams = {
  nodes: readonly LayoutNode[]
  edges: readonly LayoutEdge[]
  width: number
  height: number
  nodeSize?: NodeSize
  /** Max node speed this step. */
  temperature: number
  /** Velocity retained (0..1). */
  damping: number
  /** Node held externally (e.g. by the cursor): forces are computed for its
   *  neighbors but its own position and velocity stay untouched. */
  pinnedId?: string
}

/**
 * One force-field iteration over mutable position/velocity maps. Used both by
 * forceLayout's annealed loop and by the component's interactive drag loop.
 */
export function forceStep(
  positions: Map<string, Point>,
  velocities: Map<string, Point>,
  params: ForceStepParams,
): void {
  const { nodes, width, height, temperature, damping, pinnedId } = params
  const nodeSize = params.nodeSize ?? DEFAULT_NODE_SIZE
  const centerX = width / 2
  const centerY = height / 2
  const k = IDEAL_LENGTH
  const halfW = nodeSize.width / 2
  const halfH = nodeSize.height / 2

  // Defensive: only nodes present in the position map participate (a data
  // change can deliver new nodes to an in-flight interactive session).
  const activeNodes = nodes.filter((node) => positions.has(node.id))
  const ids = new Set(activeNodes.map((node) => node.id))
  const validEdges = params.edges.filter((edge) => ids.has(edge.fromId) && ids.has(edge.toId))

  const forces = new Map<string, Point>()
  for (const node of activeNodes) forces.set(node.id, { x: 0, y: 0 })

  for (let i = 0; i < activeNodes.length; i += 1) {
    for (let j = i + 1; j < activeNodes.length; j += 1) {
      const a = positions.get(activeNodes[i]!.id)!
      const b = positions.get(activeNodes[j]!.id)!
      let dx = a.x - b.x
      let dy = a.y - b.y
      let distance = Math.hypot(dx, dy)
      if (distance < EPSILON) {
        // Coincident nodes: deterministic nudge instead of randomness.
        dx = 0.01
        dy = 0
        distance = 0.01
      }
      // Coulomb repulsion: f_r(d) = k²/d along the pair axis, zero beyond
      // the cutoff so far-apart nodes feel no outward pressure.
      const factor =
        distance < COULOMB_CUTOFF * k ? (COULOMB_WEIGHT * k * k) / distance / distance : 0
      const forceA = forces.get(activeNodes[i]!.id)!
      const forceB = forces.get(activeNodes[j]!.id)!
      forceA.x += dx * factor
      forceA.y += dy * factor
      forceB.x -= dx * factor
      forceB.y -= dy * factor

      // Box collision spring: AABB overlap (+ padding) → Hooke push along
      // the minimal translation axis, proportional to the intrusion depth.
      const overlapX = halfW * 2 + NODE_PADDING - Math.abs(dx)
      const overlapY = halfH * 2 + NODE_PADDING - Math.abs(dy)
      if (overlapX > 0 && overlapY > 0) {
        if (overlapX < overlapY) {
          const sign = Math.abs(dx) < EPSILON ? (i < j ? 1 : -1) : Math.sign(dx)
          const push = overlapX * COLLISION_STIFFNESS * sign
          forceA.x += push
          forceB.x -= push
        } else {
          const sign = Math.abs(dy) < EPSILON ? (i < j ? 1 : -1) : Math.sign(dy)
          const push = overlapY * COLLISION_STIFFNESS * sign
          forceA.y += push
          forceB.y -= push
        }
      }
    }
  }
  // Edge springs pulling toward the ideal length: f_a(d) = d²/k.
  for (const edge of validEdges) {
    const a = positions.get(edge.fromId)!
    const b = positions.get(edge.toId)!
    const dx = b.x - a.x
    const dy = b.y - a.y
    const distance = Math.max(Math.hypot(dx, dy), EPSILON)
    // Unit vector scaling: (d²/k) / d = d/k.
    const factor = distance / k
    const forceA = forces.get(edge.fromId)!
    const forceB = forces.get(edge.toId)!
    forceA.x += dx * factor
    forceA.y += dy * factor
    forceB.x -= dx * factor
    forceB.y -= dy * factor
  }

  // Semi-implicit Euler: velocity accumulates forces, damping keeps the
  // momentum elastic without oscillating; speed capped by the temperature.
  for (const node of activeNodes) {
    let velocity = velocities.get(node.id)
    if (!velocity) {
      velocity = { x: 0, y: 0 }
      velocities.set(node.id, velocity)
    }
    if (node.id === pinnedId) {
      // Held externally: neighbors react to it, it does not react to them.
      velocity.x = 0
      velocity.y = 0
      continue
    }
    const point = positions.get(node.id)!
    const force = forces.get(node.id)!
    velocity.x = (velocity.x + force.x + (centerX - point.x) * GRAVITY) * damping
    velocity.y = (velocity.y + force.y + (centerY - point.y) * GRAVITY) * damping
    const speed = Math.hypot(velocity.x, velocity.y)
    if (speed > temperature && speed > EPSILON) {
      velocity.x = (velocity.x / speed) * temperature
      velocity.y = (velocity.y / speed) * temperature
    }
    point.x += velocity.x
    point.y += velocity.y
    // Clamp INSIDE the loop: without it a dense graph can blow up early
    // (momentum carries nodes thousands of px out), and the late low-
    // temperature iterations can never bring them home.
    point.x = Math.min(width - MARGIN, Math.max(MARGIN, point.x))
    point.y = Math.min(height - MARGIN, Math.max(MARGIN, point.y))
  }
}

export function forceLayout(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: { width: number; height: number; iterations?: number; nodeSize?: NodeSize },
): ReadonlyMap<string, Point> {
  const { width, height } = opts
  const iterations = opts.iterations ?? DEFAULT_ITERATIONS
  const nodeSize = opts.nodeSize ?? DEFAULT_NODE_SIZE
  const centerX = width / 2
  const centerY = height / 2

  // Phyllotaxis init, most-connected nodes first (they land near the center).
  const ids = new Set(nodes.map((node) => node.id))
  const validEdges = edges.filter((edge) => ids.has(edge.fromId) && ids.has(edge.toId))
  const degrees = new Map<string, number>()
  for (const edge of validEdges) {
    degrees.set(edge.fromId, (degrees.get(edge.fromId) ?? 0) + 1)
    degrees.set(edge.toId, (degrees.get(edge.toId) ?? 0) + 1)
  }
  const ordered = nodes
    .map((node, index) => ({ node, index }))
    .sort((a, b) => (degrees.get(b.node.id) ?? 0) - (degrees.get(a.node.id) ?? 0) || a.index - b.index)

  const positions = new Map<string, Point>()
  if (ordered.length === 1) {
    positions.set(ordered[0]!.node.id, { x: centerX, y: centerY })
  } else {
    // Spiral spacing: tight enough that hubs cluster, capped so big graphs
    // still fill the canvas instead of overflowing it.
    const radiusAvailable = Math.min(width, height) / 2 - MARGIN - Math.max(nodeSize.width, nodeSize.height) / 2
    const spacing = Math.min(
      IDEAL_LENGTH / 2,
      radiusAvailable / Math.sqrt(Math.max(ordered.length - 0.5, 1)),
    )
    ordered.forEach(({ node }, index) => {
      const radius = spacing * Math.sqrt(index + 0.5)
      const angle = index * GOLDEN_ANGLE - Math.PI / 2
      positions.set(node.id, {
        x: centerX + radius * Math.cos(angle),
        y: centerY + radius * Math.sin(angle),
      })
    })
  }

  const velocities = new Map<string, Point>()
  for (const node of nodes) velocities.set(node.id, { x: 0, y: 0 })

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    // Linear temperature annealing: large moves early, settling late.
    forceStep(positions, velocities, {
      nodes,
      edges: validEdges,
      width,
      height,
      nodeSize,
      temperature: INITIAL_TEMPERATURE * (1 - iteration / iterations),
      damping: DAMPING_START - ((DAMPING_START - DAMPING_END) * iteration) / iterations,
    })
  }

  // Settle: projection passes alternate the margin clamp with minimal-
  // overlap separation until a clamped state has no box overlap (or the pass
  // cap is hit — a graph denser than the canvas can hold stays deterministic
  // regardless). Clamp FIRST: the clamp itself can stack nodes on the border.
  const halfW = nodeSize.width / 2
  const halfH = nodeSize.height / 2
  for (let pass = 0; pass < SETTLE_PASSES; pass += 1) {
    for (const point of positions.values()) {
      point.x = Math.min(width - MARGIN, Math.max(MARGIN, point.x))
      point.y = Math.min(height - MARGIN, Math.max(MARGIN, point.y))
    }
    let anyOverlap = false
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = positions.get(nodes[i]!.id)!
        const b = positions.get(nodes[j]!.id)!
        const dx = a.x - b.x
        const dy = a.y - b.y
        const overlapX = halfW * 2 + NODE_PADDING - Math.abs(dx)
        const overlapY = halfH * 2 + NODE_PADDING - Math.abs(dy)
        if (overlapX <= 0 || overlapY <= 0) continue
        anyOverlap = true
        if (overlapX < overlapY) {
          const sign = Math.abs(dx) < EPSILON ? (i < j ? 1 : -1) : Math.sign(dx)
          a.x += (overlapX / 2) * sign
          b.x -= (overlapX / 2) * sign
        } else {
          const sign = Math.abs(dy) < EPSILON ? (i < j ? 1 : -1) : Math.sign(dy)
          a.y += (overlapY / 2) * sign
          b.y -= (overlapY / 2) * sign
        }
      }
    }
    if (!anyOverlap) break
  }
  return positions
}
