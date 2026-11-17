import { createId } from '@dreamloom/script-core'
import type { ProductionImageNode, ProductionRoll } from '@dreamloom/script-core'

export type ProductionImageNodePatch = Partial<
  Pick<
    ProductionImageNode,
    | 'name'
    | 'prompt'
    | 'aspectRatio'
    | 'imageAssetId'
    | 'referenceAssetIds'
    | 'referenceNodeIds'
  >
>

/** All known versions in display order, including the current asset. */
export function productionImageVersions(node: ProductionImageNode): string[] {
  const versions = [...(node.imageVersionAssetIds ?? [])]
  if (node.imageAssetId && !versions.includes(node.imageAssetId)) versions.push(node.imageAssetId)
  return [...new Set(versions)]
}

/** Patch one image node immutably, optionally guarded by its unique operation token. */
export function patchProductionImageNode(
  roll: ProductionRoll,
  nodeId: ProductionImageNode['id'],
  patch: ProductionImageNodePatch,
  expectedOperationId?: string,
): ProductionRoll | null {
  const nodes = roll.imageNodes ?? []
  const index = nodes.findIndex((node) => node.id === nodeId)
  const previous = nodes[index]
  if (!previous || (expectedOperationId !== undefined && previous.operationId !== expectedOperationId)) {
    return null
  }
  const imageChanged =
    patch.imageAssetId !== undefined && patch.imageAssetId !== previous.imageAssetId
  const nextVersions = imageChanged
    ? [...new Set([...productionImageVersions(previous), patch.imageAssetId!])]
    : previous.imageVersionAssetIds
  const nextNode = {
    ...previous,
    ...patch,
    ...(nextVersions !== undefined ? { imageVersionAssetIds: nextVersions } : {}),
    operationId: createId('pimageop'),
    updatedAt: Math.max(Date.now(), previous.updatedAt + 1),
  }
  const nextNodes = [...nodes]
  nextNodes[index] = nextNode
  return { ...roll, imageNodes: nextNodes }
}

/** Add or remove a canvas connection without duplicating an existing source. */
export function setProductionImageReferenceNode(
  roll: ProductionRoll,
  targetId: ProductionImageNode['id'],
  sourceId: string,
  connected: boolean,
): ProductionRoll | null {
  const target = roll.imageNodes?.find((node) => node.id === targetId)
  if (!target) return null
  const current = target.referenceNodeIds ?? []
  const exists = current.includes(sourceId)
  if (exists === connected) return roll
  const referenceNodeIds = connected
    ? [...current, sourceId]
    : current.filter((id) => id !== sourceId)
  return patchProductionImageNode(roll, targetId, { referenceNodeIds })
}

/**
 * Current-roll image references in stable creation order, with stable display
 * labels. 不返回预翻译文本(转换规则 4):label 返回 key+params,渲染侧
 * (nodes.tsx)用 t() 展开(zh '图片「{{name}}」' / en 'Image "{{name}}"').
 */
export function productionImageReferences(
  roll: ProductionRoll,
  options?: { nodeIds?: readonly string[] },
): { assetId: string; label: { key: string; params?: Record<string, unknown> } }[] {
  const allowed = options?.nodeIds === undefined ? null : new Set(options.nodeIds)
  return [...(roll.imageNodes ?? [])]
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .flatMap((node, index) => {
      if (allowed !== null && !allowed.has(`image:${node.id}`)) return []
      if (!node.imageAssetId) return []
      const name = node.name?.trim()
      return [
        name
          ? { assetId: node.imageAssetId, label: { key: 'production.imageName', params: { name } } }
          : { assetId: node.imageAssetId, label: { key: 'production.imageDefaultName', params: { index: index + 1 } } },
      ]
    })
}
