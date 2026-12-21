import type { WorkbenchObjectContextMenu } from '@dreamerbird/workbench'
import { parseDramaResourceRefPart } from '@dreamloom/script-core'
import { openAgentPanel } from '../agent/prompt-request.js'

export function stageObjectMenuItems(
  dramaId: string,
  sceneId: string,
  menuLabel: string,
  { objectId, label }: Parameters<WorkbenchObjectContextMenu>[0],
): NonNullable<ReturnType<WorkbenchObjectContextMenu>> {
  const part = parseDramaResourceRefPart({
    type: 'data-resource-ref',
    data: {
      role: 'context',
      groupId: 'stage-objects',
      ref: {
        v: 1,
        kind: 'stage-object',
        id: objectId,
        sceneId,
        dramaId,
        snapshot: { label: (label.trim() || objectId).slice(0, 300) },
      },
    },
  })
  if (!part) return []
  return [{ type: 'normal', label: menuLabel, onSelect: () => openAgentPanel(part) }]
}
