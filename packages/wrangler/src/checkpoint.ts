import { z } from 'zod'

const id = z.string().min(1)
const ref = z.object({ flowId: id, nodeId: id }).strict()
const values = z.record(z.union([z.boolean(), z.number().finite()]))
const uint32 = z.number().int().min(0).max(0xffff_ffff)
const diagnosticV1 = z.discriminatedUnion('code', [
  z.object({ code: z.literal('missingEntry'), target: ref.optional() }).strict(),
  z.object({ code: z.literal('missingTarget'), source: ref, target: ref, edgeId: id }).strict(),
  z.object({ code: z.literal('noAvailableExit'), source: ref }).strict(),
  z.object({ code: z.literal('automaticStepLimit'), source: ref }).strict(),
  z.object({ code: z.literal('missingMediaAsset'), source: ref }).strict(),
])
const diagnosticV2 = z.discriminatedUnion('code', [
  ...diagnosticV1.options,
  z.object({
    code: z.literal('invalidEffect'), source: ref, variableId: id,
    edgeId: id.optional(), effectPath: z.array(z.union([z.string(), z.number().int()])),
  }).strict(),
])
const outcome = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('draw'), challengeId: id, outcomeId: id, label: z.string() }).strict(),
  z.object({
    kind: z.literal('unlock'), challengeId: id,
    status: z.enum(['unlocked', 'incorrect', 'locked']), attemptsRemaining: z.number().int().nonnegative(),
  }).strict(),
])
const challenge = z.object({
  open: z.boolean(), attemptsRemaining: z.number().int().nonnegative(),
  complete: z.boolean(), outcome: outcome.optional(),
  skipped: z.literal(true).optional(),
}).strict()
const trail = z.array(z.object({ ref, visit: z.number().int().positive(), edgeId: id.optional() }).strict())

export const checkpointV1Schema = z.object({
  schemaVersion: z.literal(1),
  manifestSignature: z.string(),
  rngState: uint32,
  globalValues: values,
  flowValues: z.record(values),
  trail,
  mediaPending: z.boolean(),
  mediaEnded: z.literal(true).optional(),
  diagnostic: diagnosticV1.optional(),
  postClipOptionIds: z.array(id),
  pendingChoiceId: id.optional(),
  followUpOpen: z.boolean(),
  selectedFollowUpId: id.optional(),
  actionUsed: z.boolean(),
  mediaTimeMs: z.number().finite().nonnegative(),
  challenge: challenge.optional(),
}).strict()
export const checkpointV2Schema = checkpointV1Schema.extend({
  schemaVersion: z.literal(2),
  pendingResultEdgeId: id.optional(),
  followUpSkipped: z.literal(true).optional(),
  diagnostic: diagnosticV2.optional(),
}).strict()
export const checkpointV3Schema = checkpointV2Schema.extend({
  schemaVersion: z.literal(3),
  interactionPath: z.object({
    path: id,
    phase: z.enum(['settling', 'waiting', 'closed']),
  }).strict().optional(),
}).strict()
export type FilmPlayerCheckpointV1 = z.infer<typeof checkpointV1Schema>
export type FilmPlayerCheckpointV2 = z.infer<typeof checkpointV2Schema>
export type FilmPlayerCheckpointV3 = z.infer<typeof checkpointV3Schema>
export type FilmPlayerCheckpoint = FilmPlayerCheckpointV1 | FilmPlayerCheckpointV2 | FilmPlayerCheckpointV3

export function parseCheckpoint(input: unknown): FilmPlayerCheckpoint {
  if (input && typeof input === 'object' && 'schemaVersion' in input) {
    if (input.schemaVersion === 3) return checkpointV3Schema.parse(input)
    if (input.schemaVersion === 2) return checkpointV2Schema.parse(input)
  }
  return checkpointV1Schema.parse(input)
}
