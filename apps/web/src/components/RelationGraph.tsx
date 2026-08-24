import { useMemo } from 'react'
import { forceLayout } from './relation-layout.js'

export type RelationGraphProps = {
  nodes: { id: string; name: string; color?: string }[]
  edges: { id: string; fromId: string; toId: string; label: string }[]
  onNodeClick(id: string): void
}

const VIEW_WIDTH = 800
const VIEW_HEIGHT = 600
const NODE_WIDTH = 96
const NODE_HEIGHT = 36
/** Neutral node color when the entity carries no palette color (locations). */
const DEFAULT_NODE_COLOR = '#71717a' // zinc-500

/**
 * SVG relation graph over the hand-rolled force layout. Fixed viewBox +
 * preserveAspectRatio (no ResizeObserver); the container stretches to its tab
 * panel and the SVG scales to fit. Input is assumed clean — callers filter
 * edges whose endpoints are not in `nodes` (relations can be orphaned).
 */
export function RelationGraph({ nodes, edges, onNodeClick }: RelationGraphProps) {
  const positions = useMemo(
    () => forceLayout(nodes, edges, { width: VIEW_WIDTH, height: VIEW_HEIGHT }),
    [nodes, edges],
  )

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
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        preserveAspectRatio="xMidYMid meet"
        className="h-full w-full"
        role="img"
        aria-label="关系图谱"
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
              style={{ cursor: 'pointer' }}
              onClick={() => onNodeClick(node.id)}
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
