import type { ProductionLabelNodeId, ProductionRoll } from '@dreamloom/script-core'

export function labelFlowNodeId(labelId: ProductionLabelNodeId | string): string {
  return `label:${labelId}`
}

export function patchProductionLabelNode(
  roll: ProductionRoll,
  labelId: ProductionLabelNodeId | string,
  patch: { text: string },
  now = Date.now(),
): ProductionRoll | null {
  const labels = roll.labelNodes
  if (!labels?.some((label) => label.id === labelId)) return null
  return {
    ...roll,
    labelNodes: labels.map((label) =>
      label.id === labelId ? { ...label, text: patch.text, updatedAt: now } : label,
    ),
  }
}
