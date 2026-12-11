import type { CameraStudioObjectContextMenu } from '@dreamerbird/camera-studio'
import { parseDramaResourceRefPart } from '@dreamloom/script-core'
import { openAgentPanel } from '../agent/prompt-request.js'

export function stageObjectMenuItems(
  dramaId: string,
  sceneId: string,
  menuLabel: string,
  { objectId, label }: Parameters<CameraStudioObjectContextMenu>[0],
): NonNullable<ReturnType<CameraStudioObjectContextMenu>> {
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
