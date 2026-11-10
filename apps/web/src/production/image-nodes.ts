import { createId } from '@dreamloom/script-core'
import type { ProductionImageNode, ProductionRoll } from '@dreamloom/script-core'

/** Patch one image node immutably, optionally guarded by its unique operation token. */
export function patchProductionImageNode(
  roll: ProductionRoll,
  nodeId: ProductionImageNode['id'],
  patch: Partial<Pick<ProductionImageNode, 'name' | 'prompt' | 'imageAssetId'>>,
  expectedOperationId?: string,
): ProductionRoll | null {
  const nodes = roll.imageNodes ?? []
  const index = nodes.findIndex((node) => node.id === nodeId)
  const previous = nodes[index]
  if (!previous || (expectedOperationId !== undefined && previous.operationId !== expectedOperationId)) {
    return null
  }
  const nextNode = {
    ...previous,
    ...patch,
    operationId: createId('pimageop'),
    updatedAt: Math.max(Date.now(), previous.updatedAt + 1),
  }
  const nextNodes = [...nodes]
  nextNodes[index] = nextNode
  return { ...roll, imageNodes: nextNodes }
}

/** Current-roll image references in stable creation order, with stable display labels. */
export function productionImageReferences(
  roll: ProductionRoll,
): { assetId: string; label: string }[] {
  return [...(roll.imageNodes ?? [])]
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .flatMap((node, index) => {
      if (!node.imageAssetId) return []
      const name = node.name?.trim()
      return [{ assetId: node.imageAssetId, label: name ? `图片「${name}」` : `图片 ${index + 1}` }]
    })
}
