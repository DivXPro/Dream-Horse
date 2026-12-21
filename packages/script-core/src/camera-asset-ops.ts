import { z } from 'zod'

const assetId = z.string().min(1).max(255).regex(/^[^\u0000-\u001f\u007f]+$/)
  .refine(id => id.trim() === id && !Object.hasOwn(Object.prototype, id) && id !== 'prototype')
const objectId = z.string().regex(/^model:[^\u0000-\u001f\u007f]{1,248}$/)
  .transform(id => id as `model:${string}`)
const targetId = z.string().regex(/^model-[a-f0-9]{64}$/).describe('Project model asset ID.')
const sourceId = z.string().regex(/^(animation|pose)-[a-f0-9]{64}$/).describe('Project animation or pose asset ID.')
const version = z.number().int().safe().nonnegative()
const boneId = z.string().regex(/^bone-[a-z0-9]+$/)
export const boneMappingOverrides = z.record(boneId, z.union([boneId, z.literal('')]))
  .refine(overrides => Object.keys(overrides).length <= 1024, 'Provide at most 1024 bone overrides')
  .describe('Map source bone IDs to target bone IDs. Use an empty string to skip a source bone.')

const replaceModel = z.object({ type: z.literal('replaceModel'), objectId, assetId }).strict()
const retryModel = z.object({ type: z.literal('retryModel'), objectId }).strict()
const repairAsset = z.object({
  type: z.literal('repairAsset'), assetId,
  action: z.enum(['retry', 'cache', 'backup', 'history', 'replace']),
  revision: version.optional().describe('Use a previously observed sceneAssets directory.storedRevision for history. Omit to use the previous stored version.'),
  replacementId: assetId.optional().describe('Replacement model asset ID, required for action replace.'),
}).strict()
const mapBones = z.object({
  type: z.literal('mapBones'), targetId, sourceId, overrides: boneMappingOverrides,
  version: version.describe('Observed version of this mapping. Use 0 for a new mapping.'),
}).strict()
const removeBoneMapping = z.object({
  type: z.literal('removeBoneMapping'), targetId, sourceId,
  version: version.positive().describe('Observed version of the mapping to remove.'),
}).strict()

export const assetOperations = [replaceModel, retryModel, repairAsset, mapBones, removeBoneMapping] as const
export type AssetOperation = z.infer<(typeof assetOperations)[number]>

export function validAssetRepair({ assetId, action, revision, replacementId }: z.infer<typeof repairAsset>) {
  if (action === 'replace') return revision === undefined && replacementId !== undefined && replacementId !== assetId
  return replacementId === undefined && (action === 'history' || revision === undefined)
}
