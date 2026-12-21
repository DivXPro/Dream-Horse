// @vitest-environment node
import { expect, test } from 'vitest'
import { parseCameraAgentCommand } from '@dreamloom/script-core'
import { validateCaptureFrameArgs } from '@camera-sdk/videoExport/previsTypes'

test('DreamLoom and the installed Workbench agree on observation commands', () => {
  for (const observe of ['scene', 'structure', 'floorplan', 'interior', 'elevations',
    'object model:Desk', 'focus model:Desk', 'angle -135 25 model:Models / Desk']) {
    const command = parseCameraAgentCommand({ type: 'previewFrames', sceneId: 'stage1', observe })
    expect(command).toMatchObject({ observe })
    const camera = { observe }
    expect(validateCaptureFrameArgs({ camera, timeMs: 0 }).camera).toEqual(camera)
  }
})
