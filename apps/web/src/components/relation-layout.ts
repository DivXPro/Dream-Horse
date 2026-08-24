/**
 * Hand-rolled Fruchterman–Reingold force-directed layout for the relation
 * graph. Pure TS, no React, no d3. Deterministic: circular initialization,
 * no randomness, linear temperature annealing, final clamp to a 40px margin
 * inside the canvas.
 */

export type LayoutNode = { id: string }
export type LayoutEdge = { fromId: string; toId: string }

const MARGIN = 40
/** k — ideal edge length; also scales repulsion (k²/d). */
const IDEAL_LENGTH = 150
const DEFAULT_ITERATIONS = 300
/** Weak pull toward canvas center so isolated nodes drift inward. */
const GRAVITY = 0.02
/** Starting temperature: max displacement per node per iteration. */
const INITIAL_TEMPERATURE = 50
const EPSILON = 1e-6

type Point = { x: number; y: number }

export function forceLayout(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: { width: number; height: number; iterations?: number },
): ReadonlyMap<string, Point> {
  const { width, height } = opts
  const iterations = opts.iterations ?? DEFAULT_ITERATIONS
  const centerX = width / 2
  const centerY = height / 2

  // Circular initialization: nodes evenly spaced on a ring around the center
  // (a single node sits at the center itself).
  const positions = new Map<string, Point>()
  const radius = Math.min(width, height) / 3
  nodes.forEach((node, index) => {
    if (nodes.length === 1) {
      positions.set(node.id, { x: centerX, y: centerY })
      return
    }
    const angle = (2 * Math.PI * index) / nodes.length - Math.PI / 2
    positions.set(node.id, {
      x: centerX + radius * Math.cos(angle),
      y: centerY + radius * Math.sin(angle),
    })
  })

  // Defensive: silently drop edges whose endpoints are not laid out.
  const validEdges = edges.filter((edge) => positions.has(edge.fromId) && positions.has(edge.toId))
  const ids = nodes.map((node) => node.id)
  const k = IDEAL_LENGTH

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    // Linear temperature annealing: large moves early, settling late.
    const temperature = INITIAL_TEMPERATURE * (1 - iteration / iterations)
    const displacements = new Map<string, Point>()
    for (const id of ids) displacements.set(id, { x: 0, y: 0 })

    // Coulomb repulsion between every pair: f_r(d) = k²/d along the pair axis.
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const a = positions.get(ids[i]!)!
        const b = positions.get(ids[j]!)!
        let dx = a.x - b.x
        let dy = a.y - b.y
        let distance = Math.hypot(dx, dy)
        if (distance < EPSILON) {
          // Coincident nodes: deterministic nudge instead of randomness.
          dx = 0.01
          dy = 0
          distance = 0.01
        }
        // Unit vector scaling: (k²/d) / d.
        const factor = (k * k) / distance / distance
        const dispA = displacements.get(ids[i]!)!
        const dispB = displacements.get(ids[j]!)!
        dispA.x += dx * factor
        dispA.y += dy * factor
        dispB.x -= dx * factor
        dispB.y -= dy * factor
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
      const dispA = displacements.get(edge.fromId)!
      const dispB = displacements.get(edge.toId)!
      dispA.x += dx * factor
      dispA.y += dy * factor
      dispB.x -= dx * factor
      dispB.y -= dy * factor
    }

    // Apply displacement + weak center gravity, capped by the temperature.
    for (const id of ids) {
      const point = positions.get(id)!
      const disp = displacements.get(id)!
      let moveX = disp.x + (centerX - point.x) * GRAVITY
      let moveY = disp.y + (centerY - point.y) * GRAVITY
      const moveLength = Math.hypot(moveX, moveY)
      if (moveLength > temperature && moveLength > EPSILON) {
        moveX = (moveX / moveLength) * temperature
        moveY = (moveY / moveLength) * temperature
      }
      point.x += moveX
      point.y += moveY
    }
  }

  // Final clamp inside the canvas with a 40px margin.
  for (const point of positions.values()) {
    point.x = Math.min(width - MARGIN, Math.max(MARGIN, point.x))
    point.y = Math.min(height - MARGIN, Math.max(MARGIN, point.y))
  }
  return positions
}
