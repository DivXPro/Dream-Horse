import { z } from 'zod'
import { cameraSceneObjectIdSchema } from './camera-agent.js'

// ─── Resource reference wire protocol ───────────────────────────────────────
//
// `data-resource-ref` is the shared, versioned envelope web and server use to
// carry references to drama resources (scene, storyboard, shot, production
// shot/roll, entity, worldbuilding setting) through agent messages. The shape stays
// flat on purpose: a base `ref` object plus per-kind field checks in
// `superRefine`, so later renderers resolve a reference without parallel
// ad-hoc shapes.

const RESOURCE_REF_KINDS = [
  'drama',
  'episode',
  'scene',
  'storyboard',
  'shot',
  'production-shot',
  'production-roll',
  'stage-object',
  'character',
  'prop',
  'set',
  'location',
  'world-setting',
  'worldbuilding-setting',
] as const

export type DramaResourceRefKind = (typeof RESOURCE_REF_KINDS)[number]

const rawDramaResourceRefSchema = z
  .object({
    v: z.literal(1).default(1),
    kind: z.enum(RESOURCE_REF_KINDS),
    id: z.string().min(1).max(255),
    dramaId: z.string().min(1).max(200).optional(),
    episodeId: z.string().min(1).max(200).optional(),
    sceneId: z.string().min(1).max(200).optional(),
    rollId: z.string().min(1).max(200).optional(),
    snapshot: z.object({ label: z.string().max(300) }).strict(),
  })
  .strict()
  .superRefine((ref, ctx) => {
    if (ref.kind === 'stage-object') {
      if (!ref.dramaId || !ref.sceneId || !cameraSceneObjectIdSchema.safeParse(ref.id).success) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Stage objects require a drama, stage scene and camera studio object ID' })
      }
    } else if (ref.id.length > 200) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['id'], message: 'Resource ID must contain at most 200 characters' })
    }
    if (ref.kind === 'drama' && ref.dramaId !== undefined && ref.id !== ref.dramaId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'dramaId must equal id when provided' })
    }
    if (ref.kind === 'episode' && ref.episodeId !== ref.id) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'episodeId must equal id' })
    }
    if (ref.kind === 'storyboard' && ref.sceneId !== ref.id) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'sceneId must equal storyboard id' })
    }
    if (
      (ref.kind === 'scene' || ref.kind === 'storyboard' || ref.kind === 'shot' ||
        ref.kind === 'production-shot' || ref.kind === 'production-roll') &&
      !ref.episodeId
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'episodeId is required' })
    }
    if (
      (ref.kind === 'shot' || ref.kind === 'production-shot' || ref.kind === 'production-roll') &&
      !ref.sceneId
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'sceneId is required' })
    }
    if (ref.kind === 'production-shot' && !ref.rollId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'rollId is required' })
    }
  })

export const dramaResourceRefSchema = rawDramaResourceRefSchema.transform((ref) => ({
  ...ref,
  kind: ref.kind === 'location'
    ? 'set'
    : ref.kind === 'world-setting'
      ? 'worldbuilding-setting'
      : ref.kind,
}))

export type DramaResourceRef = Omit<z.infer<typeof rawDramaResourceRefSchema>, 'kind'> & {
  kind: Exclude<DramaResourceRefKind, 'location' | 'world-setting'>
}

export const dramaResourceRefPartSchema = z
  .object({
    type: z.literal('data-resource-ref'),
    data: z
      .object({
        role: z.enum(['context', 'mention', 'result']),
        groupId: z.string().min(1).max(200),
        anchor: z.string().max(4000).optional(),
        ref: dramaResourceRefSchema,
      })
      .strict()
      .superRefine((data, ctx) => {
        if (data.anchor !== undefined && data.role !== 'mention') {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'anchor is only allowed on mention parts' })
        }
        if (data.role === 'mention' && (data.anchor === undefined || data.anchor.trim() === '')) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'mention requires a matching anchor' })
        }
        if ((data.role === 'context' || data.role === 'mention') && data.ref.snapshot.label.trim() === '') {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'context and mention parts require a nonempty snapshot label' })
        }
      }),
  })
  .strict()

export type DramaResourceRefPart = z.infer<typeof dramaResourceRefPartSchema>

export function autoStoryboardGroupId(sceneId: string): string {
  return `auto-storyboard:${sceneId}`
}

export function parseDramaResourceRefPart(part: unknown): DramaResourceRefPart | null {
  const parsed = dramaResourceRefPartSchema.safeParse(part)
  return parsed.success ? parsed.data : null
}

/** Same-group dedupe key; deliberately not a global identity across dramas. */
export function resourceRefKey(ref: DramaResourceRef): string {
  if (ref.kind === 'stage-object') return `stage-object:${JSON.stringify([ref.sceneId, ref.id])}`
  return `${ref.kind}:${ref.id}`
}

// ─── Serialisable targets ──────────────────────────────────────────────────
export type DramaResourceTarget =
  | { view: 'script'; episodeId: string; sceneId?: string; focusId?: string }
  | { view: 'storyboard'; episodeId: string; sceneId: string; tab: 'canvas'; focusId?: string }
  | { view: 'production'; episodeId: string; sceneId: string; focusId: string }
  | { view: 'stageEditor'; sceneId: string }
  | { view: 'characters' | 'sets' | 'props' | 'worldbuilding'; focusId: string }

// ─── Legacy production-node conversion ─────────────────────────────────────
//
// The web production canvas sends `production-node` metadata through
// `metadata.references`. Only node types that map onto drama resources are
// converted; `image` / `text` / `shoot` keep their existing metadata path and
// return `null` rather than inventing an identity.

const productionNodeSchema = z
  .object({
    type: z.literal('production-node'),
    nodeType: z.enum(['set', 'location', 'character', 'prop', 'roll', 'shoot', 'image', 'text']),
    label: z.string().max(200).optional(),
    entityId: z.string().max(200).optional(),
    episodeId: z.string().min(1).max(200),
    sceneId: z.string().min(1).max(200),
    rollId: z.string().min(1).max(200),
  })

const PRODUCTION_NODE_KIND: Partial<Record<string, DramaResourceRefKind>> = {
  set: 'set',
  location: 'set',
  character: 'character',
  prop: 'prop',
  roll: 'production-roll',
}

export function resourceRefFromProductionNode(input: unknown): DramaResourceRefPart | null {
  const parsed = productionNodeSchema.safeParse(input)
  if (!parsed.success) return null
  const { nodeType, label, entityId, episodeId, sceneId, rollId } = parsed.data
  const kind = PRODUCTION_NODE_KIND[nodeType] as DramaResourceRef['kind'] | undefined
  if (!kind) return null
  if (label === undefined || label.trim() === '') return null
  const id = kind === 'production-roll' ? (entityId ?? rollId) : entityId
  if (!id) return null

  const ref: DramaResourceRef = {
    v: 1,
    kind,
    id,
    ...(kind === 'production-roll' ? { episodeId, sceneId, rollId } : {}),
    snapshot: { label },
  }

  return {
    type: 'data-resource-ref',
    data: {
      role: 'context',
      groupId: `production-node:${id}`,
      ref,
    },
  }
}
