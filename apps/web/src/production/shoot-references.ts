import type { ProductionRoll } from '@dreamloom/script-core'

/** Add or remove an explicit source node on the shoot node. */
export function setProductionShootReferenceNode(
  roll: ProductionRoll,
  sourceId: string,
  connected: boolean,
): ProductionRoll {
  const current = roll.shootReferenceNodeIds ?? []
  const exists = current.includes(sourceId)
  if (exists === connected) return roll
  const shootReferenceNodeIds = connected
    ? [...current, sourceId]
    : current.filter((id) => id !== sourceId)
  return { ...roll, shootReferenceNodeIds }
}

/** Exclude or restore an automatically connected material node on the shoot node. */
export function setProductionShootExcludedNode(
  roll: ProductionRoll,
  sourceId: string,
  excluded: boolean,
): ProductionRoll {
  const current = roll.shootExcludedNodeIds ?? []
  const exists = current.includes(sourceId)
  if (exists === excluded) return roll
  const shootExcludedNodeIds = excluded
    ? [...current, sourceId]
    : current.filter((id) => id !== sourceId)
  return { ...roll, shootExcludedNodeIds }
}

/** Explicit text inputs in connection order, used as extra video prompt instructions. */
export function productionShootPromptText(roll: ProductionRoll): string {
  const textById = new Map((roll.textNodes ?? []).map((node) => [`text:${node.id}`, node]))
  return (roll.shootReferenceNodeIds ?? [])
    .flatMap((sourceId) => {
      if (!sourceId.startsWith('text:')) return []
      const text = textById.get(sourceId)?.text.trim()
      return text ? [text] : []
    })
    .join('\n\n')
}
