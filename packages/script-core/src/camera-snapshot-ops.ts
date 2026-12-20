import { z } from 'zod'

type SnapshotObjectId = `${'model' | 'camera' | 'path' | 'anchor' | 'property'}:${string}`
const snapshotObjectId = z.string().max(256).regex(/^(model|camera|path|anchor|property):[^\u0000-\u001f\u007f]+$/)
  .transform(id => id as SnapshotObjectId)
const modelId = z.string().regex(/^model:[^\u0000-\u001f\u007f]{1,248}$/)
  .transform(id => id as `model:${string}`)
const runtimeId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/)
  .refine(id => !(id in Object.prototype) && id !== 'prototype')
const runtimeVersion = z.string().regex(/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/)
const runtimeScalar = z.number().finite().min(-1e9).max(1e9)
const runtimeTime = runtimeScalar.min(0)
const snapshotTime = z.number().finite().min(0).max(Number.MAX_SAFE_INTEGER / 1000)

export const snapshotOperations = [
  z.object({
    type: z.literal('pasteObjectSnapshot'),
    objectId: snapshotObjectId,
    sourceObjectId: snapshotObjectId,
    copySeconds: snapshotTime.describe('Scene time at which to sample the source object.'),
    pasteSeconds: snapshotTime.describe('Scene time at which to write the destination’s animated properties.'),
  }).strict(),
  z.object({
    type: z.literal('runRuntimeExtension'),
    instanceId: runtimeId.describe('Unique identifier for the new runtime instance.'),
    extension: runtimeId.describe('Registered runtime extension ID.'),
    version: runtimeVersion.describe('Exact registered runtime extension version.'),
    objectId: modelId,
    inputs: z.record(runtimeId, runtimeScalar).refine(inputs => Object.keys(inputs).length <= 32),
    seed: z.number().int().min(0).max(0xffffffff),
    startSeconds: runtimeTime,
    endSeconds: runtimeTime,
    fps: z.number().int().min(1).max(120),
  }).strict(),
  z.object({
    type: z.literal('editRuntimeExtension'),
    instanceId: runtimeId,
    action: z.enum(['bake', 'pause', 'replay', 'remove']),
  }).strict(),
] as const
