import type { ProductionRoll, ProductionTextNode } from '@dreamloom/script-core'

export type ProductionTextNodePatch = Partial<
  Pick<ProductionTextNode, 'name' | 'text' | 'format' | 'referenceNodeIds'>
>

/** Patch one text node immutably while keeping updatedAt monotonic. */
export function patchProductionTextNode(
  roll: ProductionRoll,
  nodeId: ProductionTextNode['id'],
  patch: ProductionTextNodePatch,
): ProductionRoll | null {
  const nodes = roll.textNodes ?? []
  const index = nodes.findIndex((node) => node.id === nodeId)
  const previous = nodes[index]
  if (!previous) return null
  const nextNode = {
    ...previous,
    ...patch,
    updatedAt: Math.max(Date.now(), previous.updatedAt + 1),
  }
  const nextNodes = [...nodes]
  nextNodes[index] = nextNode
  return { ...roll, textNodes: nextNodes }
}

/** Add or remove a canvas connection without duplicating an existing source. */
export function setProductionTextReferenceNode(
  roll: ProductionRoll,
  targetId: ProductionTextNode['id'],
  sourceId: string,
  connected: boolean,
): ProductionRoll | null {
  const target = roll.textNodes?.find((node) => node.id === targetId)
  if (!target) return null
  const current = target.referenceNodeIds ?? []
  const exists = current.includes(sourceId)
  if (exists === connected) return roll
  const referenceNodeIds = connected
    ? [...current, sourceId]
    : current.filter((id) => id !== sourceId)
  return patchProductionTextNode(roll, targetId, { referenceNodeIds })
}
