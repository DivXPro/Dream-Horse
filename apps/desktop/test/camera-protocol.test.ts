import { describe, expect, it } from 'vitest'
import { parseCameraCommand, parseCameraExport, parseCameraSave, parseSceneAddress } from '../src/camera-protocol.js'

describe('Camera Studio IPC validation', () => {
  it('accepts a registered command with bounded video parameters', () => {
    const command = {
      type: 'startVideo',
      args: { output: { width: 640, height: 360 }, range: { startMs: 0, endMs: 500 }, fps: 12 },
    }
    expect(parseCameraCommand(command)).toEqual(command)
  })

  it.each([
    { type: 'objects.delete', args: { id: 'camera:main' } },
    { type: 'close', args: { force: true } },
    { type: 'setLocale', locale: 'unknown' },
    { type: 'captureStill', args: { output: { width: Infinity, height: 10 } } },
    { type: 'startVideo', args: { range: { startMs: 25, endMs: 0 } } },
    { type: 'startVideo', args: { fps: 100 } },
  ])('rejects unregistered or malformed requests %j', (request) => {
    expect(() => parseCameraCommand(request)).toThrow()
  })

  it('requires a JSON snapshot with the Theatre state shape', () => {
    const projectId = 'stage:stage_1'
    const state = { sheetsById: {}, definitionVersion: '0.7.0', revisionHistory: [] }
    expect(parseCameraSave({ projectId, state })).toEqual({ projectId, state })
    expect(() => parseCameraSave({ projectId, state: new Map() })).toThrow()
    expect(() => parseCameraSave({ projectId, state: { ...state, revisionHistory: [1] } })).toThrow()
  })

  it('validates scene identifiers and native export bytes', () => {
    expect(parseSceneAddress({ dramaId: 'drama_1', projectId: 'stage:stage_1' }))
      .toEqual({ dramaId: 'drama_1', projectId: 'stage:stage_1' })
    expect(() => parseSceneAddress({ dramaId: '../bad', projectId: 'stage:stage_1' })).toThrow()
    const output = {
      projectId: 'stage:stage_1', fileName: 'cut.webm', kind: 'video',
      mimeType: 'video/webm;codecs=vp9', data: new ArrayBuffer(4),
    }
    expect(parseCameraExport(output)).toMatchObject({ extension: 'webm' })
    expect(() => parseCameraExport({ ...output, fileName: '../cut.webm' })).toThrow()
    expect(() => parseCameraExport({ ...output, kind: 'image' })).toThrow()
    expect(() => parseCameraExport({ ...output, data: new Uint8Array(4) })).toThrow()
  })
})
