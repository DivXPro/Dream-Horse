import type { ToolPart } from '../tool-presentation.js'
import { OperationWriteToolGroup } from './OperationWriteToolGroup.js'

export function CameraStudioWriteToolGroup({ parts }: { parts: ToolPart[] }) {
  return <OperationWriteToolGroup parts={parts} translationKey="agent.cameraStudioWriteGroup" />
}
