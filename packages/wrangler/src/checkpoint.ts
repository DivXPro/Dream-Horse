import { z } from 'zod'

const id = z.string().min(1)
const ref = z.object({ flowId: id, nodeId: id }).strict()
const values = z.record(z.union([z.boolean(), z.number().finite()]))
const uint32 = z.number().int().min(0).max(0xffff_ffff)
const diagnostic = z.discriminatedUnion('code', [
  z.object({ code: z.literal('missingEntry'), target: ref.optional() }).strict(),
  z.object({ code: z.literal('missingTarget'), source: ref, target: ref, edgeId: id }).strict(),
  z.object({ code: z.literal('noAvailableExit'), source: ref }).strict(),
  z.object({ code: z.literal('automaticStepLimit'), source: ref }).strict(),
  z.object({ code: z.literal('missingMediaAsset'), source: ref }).strict(),
])
const outcome = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('draw'), challengeId: id, outcomeId: id, label: z.string() }).strict(),
  z.object({
    kind: z.literal('unlock'), challengeId: id,
    status: z.enum(['unlocked', 'incorrect', 'locked']), attemptsRemaining: z.number().int().nonnegative(),
  }).strict(),
])

export const checkpointSchema = z.object({
  schemaVersion: z.literal(1),
  manifestSignature: z.string(),
  rngState: uint32,
  globalValues: values,
  flowValues: z.record(values),
  trail: z.array(z.object({ ref, visit: z.number().int().positive(), edgeId: id.optional() }).strict()),
  mediaPending: z.boolean(),
  diagnostic: diagnostic.optional(),
  postClipOptionIds: z.array(id),
  pendingChoiceId: id.optional(),
  followUpOpen: z.boolean(),
  selectedFollowUpId: id.optional(),
  actionUsed: z.boolean(),
  mediaTimeMs: z.number().finite().nonnegative(),
  challenge: z.object({
    open: z.boolean(), attemptsRemaining: z.number().int().nonnegative(),
    complete: z.boolean(), outcome: outcome.optional(),
  }).strict().optional(),
}).strict()

export type FilmPlayerCheckpoint = z.infer<typeof checkpointSchema>
