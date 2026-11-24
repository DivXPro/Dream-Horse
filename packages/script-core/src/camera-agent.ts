import { z } from 'zod'

const sceneId = z.string().regex(/^[\w-]{1,128}$/)
const cameraId = z.string().regex(/^camera:[^\u0000-\u001f\u007f]{1,248}$/)
  .transform((id) => id as `camera:${string}`)
const revision = z.number().int().nonnegative().safe()
const milliseconds = z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER)
const vector = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict()
const output = z.object({
  width: z.number().int().min(1).max(16_384),
  height: z.number().int().min(1).max(16_384),
}).strict()

export const cameraAgentInputs = {
  inspect: z.object({ sceneId: sceneId.optional() }).strict(),
  createCamera: z.object({
    sceneId,
    transform: z.object({ position: vector, rotation: vector }).strict().optional(),
  }).strict(),
  updateCamera: z.object({
    sceneId, objectId: cameraId,
    position: vector.optional(),
    rotation: vector.optional(),
    expectedRevision: revision.optional(),
  }).strict(),
  activateCamera: z.object({ sceneId, objectId: cameraId }).strict(),
  exportStill: z.object({
    sceneId, cameraId: cameraId.optional(), output: output.optional(), timeMs: milliseconds.optional(),
  }).strict(),
  exportVideo: z.object({
    sceneId, cameraId: cameraId.optional(), output: output.optional(),
    range: z.object({ startMs: milliseconds, endMs: milliseconds }).strict()
      .refine(({ startMs, endMs }) => endMs > startMs, { message: 'endMs must exceed startMs' }).optional(),
    fps: z.number().int().min(1).max(60).optional(),
  }).strict(),
} as const

const command = z.discriminatedUnion('type', [
  cameraAgentInputs.inspect.extend({ type: z.literal('inspect') }),
  cameraAgentInputs.createCamera.extend({ type: z.literal('createCamera') }),
  cameraAgentInputs.updateCamera.extend({ type: z.literal('updateCamera') }),
  cameraAgentInputs.activateCamera.extend({ type: z.literal('activateCamera') }),
  cameraAgentInputs.exportStill.extend({ type: z.literal('exportStill') }),
  cameraAgentInputs.exportVideo.extend({ type: z.literal('exportVideo') }),
]).refine((value) => value.type !== 'updateCamera' || value.position !== undefined || value.rotation !== undefined, {
  message: 'Provide position, rotation, or both',
})

export type CameraAgentCommand = z.infer<typeof command>

export function parseCameraAgentCommand(value: unknown): CameraAgentCommand {
  return command.parse(value)
}

const fileName = z.string().min(1).max(255)
  .regex(/^[^/\\\u0000-\u001f\u007f]+$/).refine((name) => name !== '.' && name !== '..')

const result = z.union([
  z.object({
    type: z.literal('inspect'), sceneId, name: z.string().min(1).max(120),
    revision, activeCameraId: cameraId.nullable(),
    cameras: z.array(z.object({
      objectId: cameraId, label: z.string().max(255),
      position: vector.optional(), rotation: vector.optional(),
    }).strict()),
  }).strict(),
  z.object({
    type: z.enum(['createCamera', 'updateCamera']), sceneId, objectId: cameraId, revision,
  }).strict(),
  z.object({ type: z.literal('activateCamera'), sceneId, objectId: cameraId }).strict(),
  z.object({
    type: z.enum(['exportStill', 'exportVideo']), sceneId, status: z.literal('canceled'),
  }).strict(),
  z.object({
    type: z.enum(['exportStill', 'exportVideo']), sceneId, status: z.literal('saved'), fileName: fileName.optional(),
  }).strict(),
])

export type CameraAgentResult = z.infer<typeof result>

export function parseCameraAgentResult(value: unknown): CameraAgentResult {
  return result.parse(value)
}

export const cameraAgentErrorCodes = [
  'SCENE_NOT_OPEN', 'SCENE_MISMATCH', 'EDITOR_UNAVAILABLE', 'COMMAND_FAILED', 'REVISION_CONFLICT', 'ABORTED',
] as const
export type CameraAgentErrorCode = (typeof cameraAgentErrorCodes)[number]

export class CameraAgentError extends Error {
  constructor(readonly code: CameraAgentErrorCode) {
    super(code)
    this.name = 'CameraAgentError'
  }
}

export type CameraAgentScope = { dramaId: string; userId: string; sessionId: string }
export type CameraAgentExecutor = (command: CameraAgentCommand, signal?: AbortSignal) => Promise<CameraAgentResult>
/** Capture the current editor for this authorized chat turn before the model runs. */
export type CameraAgentCapability = (scope: CameraAgentScope) => CameraAgentExecutor
