import { createId } from '@dreamloom/script-core'
import type { ProductionImageNode, ProductionRoll } from '@dreamloom/script-core'

export type ProductionImageNodeKind = NonNullable<ProductionImageNode['kind']>

const PRODUCTION_IMAGE_DEFAULT_NAME_KEYS: Record<ProductionImageNodeKind, string> = {
  generate: 'production.nodes.generateImageName',
  upload: 'production.nodes.uploadImageName',
  composite: 'production.nodes.compositeImageName',
}

export function productionImageNodeKind(node: ProductionImageNode): ProductionImageNodeKind {
  return node.kind ?? 'generate'
}

function compareProductionImageNodes(a: ProductionImageNode, b: ProductionImageNode): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id)
}

/** Default label for a node, numbered within its own kind (generate/upload/edit). */
export function productionImageDefaultName(
  nodes: readonly ProductionImageNode[],
  nodeId: ProductionImageNode['id'],
): { key: string; params: { index: number } } | null {
  const ordered = [...nodes].sort(compareProductionImageNodes)
  const targetIndex = ordered.findIndex((node) => node.id === nodeId)
  if (targetIndex < 0) return null
  const target = ordered[targetIndex]!
  const kind = productionImageNodeKind(target)
  const index = ordered
    .slice(0, targetIndex + 1)
    .filter((node) => productionImageNodeKind(node) === kind).length
  return {
    key: PRODUCTION_IMAGE_DEFAULT_NAME_KEYS[kind],
    params: { index },
  }
}

/** Default label for a node that is about to be added to the roll. */
export function productionImageNextDefaultName(
  nodes: readonly ProductionImageNode[],
  kind: ProductionImageNodeKind,
): { key: string; params: { index: number } } {
  return {
    key: PRODUCTION_IMAGE_DEFAULT_NAME_KEYS[kind],
    params: {
      index: nodes.filter((node) => productionImageNodeKind(node) === kind).length + 1,
    },
  }
}

export type ProductionImageNodePatch = Partial<
  Pick<
    ProductionImageNode,
    | 'name'
    | 'kind'
    | 'prompt'
    | 'aspectRatio'
    | 'modelSelection'
    | 'imageAssetId'
    | 'referenceAssetIds'
    | 'referenceNodeIds'
    | 'editor'
  >
>

/** All known versions in display order, including the current asset. */
export function productionImageVersions(node: ProductionImageNode): string[] {
  if (node.kind === 'composite') return node.imageAssetId ? [node.imageAssetId] : []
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
    (patch.kind ?? previous.kind) !== 'composite' &&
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
  const nodes = roll.imageNodes ?? []
  return [...nodes]
    .sort(compareProductionImageNodes)
    .flatMap((node) => {
      if (allowed !== null && !allowed.has(`image:${node.id}`)) return []
      if (!node.imageAssetId) return []
      const name = node.name?.trim()
      const defaultName = productionImageDefaultName(nodes, node.id)
      if (defaultName === null) return []
      return [
        name
          ? { assetId: node.imageAssetId, label: { key: 'production.imageName', params: { name } } }
          : { assetId: node.imageAssetId, label: defaultName },
      ]
    })
}
