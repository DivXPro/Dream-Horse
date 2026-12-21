import type {
  ProductionFieldColor,
  ProductionFieldNode,
  ProductionFieldNodeId,
  ProductionRoll,
} from '@dreamloom/script-core'
import { productionFieldMinSize, type CanvasBox, type CanvasPoint } from './card-placement.js'
import type { FlowNodeKind } from './flow-model.js'

export const productionFieldColors = [
  'neutral',
  'cyan',
  'lime',
  'purple',
  'orange',
  'red',
  'green',
  'pink',
  'teal',
] as const satisfies readonly ProductionFieldColor[]

export const productionFieldColorSwatches: Record<ProductionFieldColor, string> = {
  neutral: '#a8a29e',
  cyan: '#22d3ee',
  lime: '#a3e635',
  purple: '#a78bfa',
  orange: '#fb923c',
  red: '#f87171',
  green: '#4ade80',
  pink: '#f472b6',
  teal: '#2dd4bf',
}

export function fieldFlowNodeId(fieldId: ProductionFieldNodeId | string): string {
  return `field:${fieldId}`
}

export function isProductionFieldMemberKind(kind: FlowNodeKind): boolean {
  return kind !== 'field' && kind !== 'roll' && kind !== 'shoot'
}

export function productionFieldDisplayName(
  field: ProductionFieldNode,
  fallback: string,
): string {
  return field.name?.trim() || fallback
}

export type PositionedProductionField = {
  field: ProductionFieldNode
  x: number
  y: number
}

export function positionedProductionFields(
  roll: Pick<ProductionRoll, 'fieldNodes' | 'nodePositions'>,
  fallbackPositions?: Readonly<Record<string, CanvasPoint>>,
): PositionedProductionField[] {
  return (roll.fieldNodes ?? []).map((field, index) => {
    const id = fieldFlowNodeId(field.id)
    const position = roll.nodePositions?.[id] ?? fallbackPositions?.[id] ?? {
      x: index * 32,
      y: index * 32,
    }
    return { field, x: position.x, y: position.y }
  })
}

export function fieldContainingBox(
  fields: readonly PositionedProductionField[],
  box: CanvasBox,
  excludeFieldId?: string,
): PositionedProductionField | undefined {
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  let match: PositionedProductionField | undefined
  let matchArea = Infinity
  for (const candidate of fields) {
    if (candidate.field.id === excludeFieldId) continue
    const inside = centerX >= candidate.x &&
      centerX <= candidate.x + candidate.field.width &&
      centerY >= candidate.y &&
      centerY <= candidate.y + candidate.field.height
    if (!inside) continue
    const area = candidate.field.width * candidate.field.height
    if (area < matchArea) {
      match = candidate
      matchArea = area
    }
  }
  return match
}

export function detachNodeFromFields(roll: ProductionRoll, nodeId: string): ProductionRoll {
  const fields = roll.fieldNodes
  if (!fields?.some((field) => field.nodeIds?.includes(nodeId))) return roll
  return {
    ...roll,
    fieldNodes: fields.map((field) => {
      if (!field.nodeIds?.includes(nodeId)) return field
      const nodeIds = field.nodeIds.filter((id) => id !== nodeId)
      const { nodeIds: _nodeIds, ...rest } = field
      return nodeIds.length > 0 ? { ...rest, nodeIds } : rest
    }),
  }
}

export function assignNodeToField(
  roll: ProductionRoll,
  nodeId: string,
  fieldId: string | null,
  now = Date.now(),
): ProductionRoll {
  const currentField = roll.fieldNodes?.find((field) => field.nodeIds?.includes(nodeId))
  if ((currentField?.id ?? null) === fieldId) return roll
  const detached = detachNodeFromFields(roll, nodeId)
  if (fieldId === null) return detached
  const fields = detached.fieldNodes ?? []
  if (!fields.some((field) => field.id === fieldId)) return detached
  return {
    ...detached,
    fieldNodes: fields.map((field) =>
      field.id === fieldId
        ? { ...field, nodeIds: [...(field.nodeIds ?? []), nodeId], updatedAt: now }
        : field,
    ),
  }
}

export function patchProductionFieldNode(
  roll: ProductionRoll,
  fieldId: string,
  patch: {
    name?: string
    color?: ProductionFieldColor
    width?: number
    height?: number
    nodeIds?: string[]
  },
  now = Date.now(),
): ProductionRoll | null {
  const fields = roll.fieldNodes
  if (!fields?.some((field) => field.id === fieldId)) return null
  return {
    ...roll,
    fieldNodes: fields.map((field) => {
      if (field.id !== fieldId) return field
      const next: ProductionFieldNode = { ...field, updatedAt: now }
      if (patch.name !== undefined) {
        const name = patch.name.trim()
        if (name) next.name = name
        else delete next.name
      }
      if (patch.color !== undefined) next.color = patch.color
      if (patch.width !== undefined) {
        next.width = Math.max(patch.width, productionFieldMinSize.width)
      }
      if (patch.height !== undefined) {
        next.height = Math.max(patch.height, productionFieldMinSize.height)
      }
      if (patch.nodeIds !== undefined) {
        const nodeIds = [...new Set(patch.nodeIds)]
        if (nodeIds.length > 0) next.nodeIds = nodeIds
        else delete next.nodeIds
      }
      return next
    }),
  }
}

export function boundsForFieldMembers(
  boxes: readonly CanvasBox[],
  padding = { x: 56, top: 72, bottom: 56 },
): { x: number; y: number; width: number; height: number } | null {
  if (boxes.length === 0) return null
  const minX = Math.min(...boxes.map((box) => box.x))
  const minY = Math.min(...boxes.map((box) => box.y))
  const maxX = Math.max(...boxes.map((box) => box.x + box.width))
  const maxY = Math.max(...boxes.map((box) => box.y + box.height))
  return {
    x: minX - padding.x,
    y: minY - padding.top,
    width: Math.max(productionFieldMinSize.width, maxX - minX + padding.x * 2),
    height: Math.max(
      productionFieldMinSize.height,
      maxY - minY + padding.top + padding.bottom,
    ),
  }
}

export function shiftFieldMemberPositions(
  nodePositions: Readonly<Record<string, CanvasPoint>>,
  field: ProductionFieldNode,
  delta: CanvasPoint,
): Record<string, CanvasPoint> {
  const next = { ...nodePositions }
  if (delta.x === 0 && delta.y === 0) return next
  for (const nodeId of field.nodeIds ?? []) {
    const position = next[nodeId]
    if (position) next[nodeId] = { x: position.x + delta.x, y: position.y + delta.y }
  }
  return next
}

