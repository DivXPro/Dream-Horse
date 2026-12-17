import { expect, test } from 'vitest'
import { cameraAgentInputs, parseCameraAgentResult } from '../src/camera-agent.js'

test('observations are bounded single-frame requests, exclusive of manual cameras', () => {
  const parse = (observe: string, extra = {}) =>
    cameraAgentInputs.previewFrames.safeParse({ sceneId: 'stage-1', observe, ...extra }).success
  for (const command of ['scene', 'interior', 'structure', 'floorplan', 'elevations',
    'object model:Models / Sofa', 'focus model:A', 'angle -135 25 model:A']) expect(parse(command)).toBe(true)
  for (const command of ['object', 'focus camera:A', 'angle 10 91 model:A', 'scene\nedit']) expect(parse(command)).toBe(false)
  expect(parse('scene', { cameraId: 'camera:A' })).toBe(false)
  expect(parse('scene', { timesMs: [0, 1] })).toBe(false)
})

test('only observations allow larger PNGs and only within the requested quality', () => {
  const request = { type: 'previewFrames', sceneId: 'stage-1', observe: 'structure' } as const
  const data = new ArrayBuffer(1_600_000)
  const header = new DataView(data)
  header.setUint32(0, 0x89504e47)
  header.setUint32(4, 0x0d0a1a0a)
  header.setUint32(12, 0x49484452)
  header.setUint32(16, 3072)
  header.setUint32(20, 1536)
  const result = { type: request.type, sceneId: request.sceneId, cameraId: null, frames: [{ timeMs: 0, data }] }
  expect(() => parseCameraAgentResult(result, { ...request, quality: 'high' })).not.toThrow()
  expect(() => parseCameraAgentResult(result, request)).toThrow()
  expect(() => parseCameraAgentResult(result)).toThrow()
  expect(cameraAgentInputs.previewFrames.safeParse({ sceneId: request.sceneId, quality: 'draft' }).success).toBe(false)
  expect(cameraAgentInputs.previewFrames.safeParse({ sceneId: request.sceneId, observe: 'scene', quality: 'max' }).success).toBe(false)
})
