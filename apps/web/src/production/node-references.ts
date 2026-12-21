import type {
  CharacterId, EntityDictionary, ProductionImageNode, ProductionTextNode, PropId, SetId,
} from '@dreamloom/script-core'
import type { TFunction } from 'i18next'
import { characterLookAssetId } from '../entities/character-look.js'
import { flowInputKindForNodeId, type FlowInputKind } from './flow-model.js'
import { productionImageDefaultName } from './image-nodes.js'

export function imageNodeDisplayName(nodes: readonly ProductionImageNode[], node: ProductionImageNode, t: TFunction) {
  const name = node.name?.trim()
  if (name) return name
  const fallback = productionImageDefaultName(nodes, node.id)
  return fallback ? t(fallback.key, fallback.params) : ''
}

type NodeReference = {
  sourceId: string
  kind: FlowInputKind
  name: string
  /** Text cards preview the primary image. Generation also accepts derived views. */
  primaryAssetId?: string | undefined
  assetIds: string[]
  text?: string
}

export function resolveNodeReferences(
  sourceIds: readonly string[],
  imageNodes: readonly ProductionImageNode[],
  textNodes: readonly ProductionTextNode[],
  entities: EntityDictionary,
  t: TFunction,
): NodeReference[] {
  const references: NodeReference[] = []
  for (const sourceId of sourceIds) {
    const kind = flowInputKindForNodeId(sourceId)
    if (!kind) continue
    const id = sourceId.slice(kind.length + 1)
    switch (kind) {
      case 'text': {
        const index = textNodes.findIndex((node) => node.id === id)
        const node = textNodes[index]
        if (!node) continue
        references.push({
          sourceId, kind,
          name: node.name?.trim() || t('production.textDefaultName', { index: index + 1 }),
          text: node.text,
          assetIds: [],
        })
        break
      }
      case 'image': {
        const node = imageNodes.find((candidate) => candidate.id === id)
        if (!node) continue
        references.push({
          sourceId, kind,
          name: imageNodeDisplayName(imageNodes, node, t),
          primaryAssetId: node.imageAssetId,
          assetIds: node.imageAssetId ? [node.imageAssetId] : [],
        })
        break
      }
      case 'character': {
        const character = entities.getCharacter(id as CharacterId)
        if (!character) continue
        references.push({
          sourceId, kind,
          name: character.name,
          primaryAssetId: character.avatarAssetId,
          assetIds: [character.avatarAssetId, characterLookAssetId(character, 'reference')]
            .filter((asset) => asset !== undefined),
        })
        break
      }
      case 'set': {
        const set = entities.getSet(id as SetId)
        if (!set) continue
        references.push({
          sourceId, kind,
          name: set.name,
          primaryAssetId: set.imageAssetId,
          assetIds: [set.imageAssetId, set.multiViewAssetId, set.topViewAssetId]
            .filter((asset) => asset !== undefined),
        })
        break
      }
      case 'prop': {
        const prop = entities.getProp(id as PropId)
        if (!prop) continue
        references.push({
          sourceId, kind,
          name: prop.name,
          primaryAssetId: prop.imageAssetId,
          assetIds: prop.imageAssetId ? [prop.imageAssetId] : [],
        })
        break
      }
    }
  }
  return references
}
