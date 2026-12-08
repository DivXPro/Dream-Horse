import type { XYPosition } from '@xyflow/react'

export type InteractiveEdgeStyle = 'curve' | 'rounded'

type RouteOptions = {
  lane?: number
  parallelIndex?: number
  selfLoop?: boolean
  style?: InteractiveEdgeStyle
}

export const interactiveEdgeCornerRadius = 10

function roundedPolyline(points: readonly XYPosition[]) {
  const distinct = points.filter((point, index) => {
    const previous = points[index - 1]
    return !previous || point.x !== previous.x || point.y !== previous.y
  })
  const first = distinct[0]!
  let path = `M ${first.x} ${first.y}`
  for (let index = 1; index < distinct.length - 1; index++) {
    const previous = distinct[index - 1]!
    const corner = distinct[index]!
    const next = distinct[index + 1]!
    if ((previous.x === corner.x && corner.x === next.x) || (previous.y === corner.y && corner.y === next.y)) continue
    const incoming = Math.abs(corner.x - previous.x) + Math.abs(corner.y - previous.y)
    const outgoing = Math.abs(next.x - corner.x) + Math.abs(next.y - corner.y)
    const radius = Math.min(interactiveEdgeCornerRadius, incoming / 2, outgoing / 2)
    const entryX = corner.x + Math.sign(previous.x - corner.x) * radius
    const entryY = corner.y + Math.sign(previous.y - corner.y) * radius
    const exitX = corner.x + Math.sign(next.x - corner.x) * radius
    const exitY = corner.y + Math.sign(next.y - corner.y) * radius
    path += ` L ${entryX} ${entryY} Q ${corner.x} ${corner.y} ${exitX} ${exitY}`
  }
  const last = distinct.at(-1)!
  return `${path} L ${last.x} ${last.y}`
}

export function getInteractiveRoutePath(
  { x: sourceX, y: sourceY }: XYPosition,
  { x: targetX, y: targetY }: XYPosition,
  { lane = 0, parallelIndex = 0, selfLoop = false, style = 'curve' }: RouteOptions = {},
) {
  const gap = targetX - sourceX
  const middleX = (sourceX + targetX) / 2
  const middleY = (sourceY + targetY) / 2
  const start = `M ${sourceX} ${sourceY}`
  if (gap > 0 && !selfLoop) {
    const reach = gap * 0.22
    const branchY = middleY + lane
    if (style === 'rounded') {
      const shift = gap * 0.12 * lane / (Math.abs(lane) + 17)
      const firstTurn = sourceX + reach + shift
      const lastTurn = targetX - reach + shift
      const turns = lane === 0
        ? [{ x: middleX, y: sourceY }, { x: middleX, y: targetY }]
        : [
            { x: firstTurn, y: sourceY }, { x: firstTurn, y: branchY },
            { x: lastTurn, y: branchY }, { x: lastTurn, y: targetY },
          ]
      const path = roundedPolyline([{ x: sourceX, y: sourceY }, ...turns, { x: targetX, y: targetY }])
      return [path, middleX, branchY] as const
    }
    const riseBefore = branchY - sourceY
    const riseAfter = targetY - branchY
    const rise = riseBefore * riseAfter > 0 ? Math.sign(riseBefore) * Math.min(Math.abs(riseBefore), Math.abs(riseAfter)) * 0.6 : 0
    const path = `${start} C ${sourceX + reach} ${sourceY}, ${middleX - reach} ${branchY - rise}, ${middleX} ${branchY}
      S ${targetX - reach} ${targetY}, ${targetX} ${targetY}`
    return [path, middleX, branchY] as const
  }

  const reach = 56 + parallelIndex * 10
  const clearance = 116 + parallelIndex * 34
  const betweenRows = Math.abs(targetY - sourceY) / 2 >= 116 + Math.abs(lane)
  const detourY = selfLoop ? sourceY + clearance
    : betweenRows ? middleY + lane
      : Math.min(sourceY, targetY) - clearance
  if (style === 'rounded') {
    return [roundedPolyline([
      { x: sourceX, y: sourceY },
      { x: sourceX + reach, y: sourceY },
      { x: sourceX + reach, y: detourY },
      { x: targetX - reach, y: detourY },
      { x: targetX - reach, y: targetY },
      { x: targetX, y: targetY },
    ]), middleX, detourY] as const
  }
  const path = `${start} C ${sourceX + reach} ${sourceY}, ${sourceX + reach} ${detourY}, ${sourceX} ${detourY}
    H ${targetX}
    C ${targetX - reach} ${detourY}, ${targetX - reach} ${targetY}, ${targetX} ${targetY}`
  return [path, middleX, detourY] as const
}
