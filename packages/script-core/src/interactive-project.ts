import { LoroMap, LoroText } from 'loro-crdt'
import { z } from 'zod'
import type { SceneId } from './schema.js'

const interactiveId = z.string().min(1)
const sceneIdSchema: z.ZodType<SceneId> = interactiveId
const interactiveValue = z.union([z.boolean(), z.number().finite()])

export const NodeRefSchema = z.object({ flowId: interactiveId, nodeId: interactiveId })
export type NodeRef = z.infer<typeof NodeRefSchema>

const variableFields = { id: interactiveId, name: z.string() }
export const InteractiveVariableSchema = z.discriminatedUnion('type', [
  z.object({ ...variableFields, type: z.literal('boolean'), initial: z.boolean() }),
  z.object({ ...variableFields, type: z.literal('integer'), initial: z.number().int() }),
])
export type InteractiveVariable = z.infer<typeof InteractiveVariableSchema>

export const InteractiveCheckSchema = z.object({
  variableId: interactiveId,
  operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']),
  value: interactiveValue,
})
export type InteractiveCheck = z.infer<typeof InteractiveCheckSchema>

export const InteractiveEffectSchema = z.object({
  variableId: interactiveId,
  operation: z.enum(['set', 'add']),
  value: interactiveValue,
})
export type InteractiveEffect = z.infer<typeof InteractiveEffectSchema>

export const InteractiveTemplateSchema = z.enum(['choice', 'choice-with-follow-up', 'path-choice', 'action', 'unlock', 'draw'])
export type InteractiveTemplate = z.infer<typeof InteractiveTemplateSchema>

export type InteractiveResultRef =
  | { kind: 'response'; edgeId: string; optionId: string }
  | { kind: 'unlock-success' }
  | { kind: 'unlock-locked' }
  | { kind: 'draw'; outcomeId: string }
  | { kind: 'draw-incomplete' }

const InteractiveFollowUpOptionSchema = z.object({
  id: interactiveId,
  label: z.string().trim().min(1),
  audioRef: interactiveId.optional(),
  effects: z.array(InteractiveEffectSchema).optional(),
  resultEdgeId: interactiveId.optional(),
})
export type InteractiveFollowUpOption = z.infer<typeof InteractiveFollowUpOptionSchema>

export const InteractiveFollowUpSchema = z.object({
  introAudioRef: interactiveId.optional(),
  prompt: z.string().optional(),
  timeoutMs: z.number().int().min(1000).max(60000).optional(),
  defaultOptionId: interactiveId.optional(),
  options: z.array(InteractiveFollowUpOptionSchema).min(1),
}).refine(({ options, defaultOptionId }) =>
  (defaultOptionId === undefined || options.some(({ id }) => id === defaultOptionId))
  && new Set(options.map(({ id }) => id)).size === options.length,
  { message: 'Follow-up options need distinct IDs and any default must exist', path: ['options'] },
)
export type InteractiveFollowUp = z.infer<typeof InteractiveFollowUpSchema>

export const InteractiveRuleSchema = z.object({
  mode: z.enum(['all', 'any']),
  checks: z.array(InteractiveCheckSchema),
})
export type InteractiveRule = z.infer<typeof InteractiveRuleSchema>

export const InteractiveChoiceWindowSchema = z.object({
  openAtMs: z.number().int().nonnegative(),
  closeAtMs: z.number().int().positive().optional(),
}).refine(
  ({ openAtMs, closeAtMs }) => closeAtMs === undefined || closeAtMs > openAtMs,
  { message: 'closeAtMs must be greater than openAtMs', path: ['closeAtMs'] },
)
export type InteractiveChoiceWindow = z.infer<typeof InteractiveChoiceWindowSchema>

export const InteractiveActionSchema = z.object({
  id: interactiveId,
  label: z.string().min(1),
  openAtMs: z.number().int().nonnegative(),
  closeAtMs: z.number().int().positive().optional(),
  rule: InteractiveRuleSchema.optional(),
  effects: z.array(InteractiveEffectSchema),
}).refine(
  ({ openAtMs, closeAtMs }) => closeAtMs === undefined || closeAtMs > openAtMs,
  { message: 'closeAtMs must be greater than openAtMs', path: ['closeAtMs'] },
).transform((parsed): typeof parsed => {
  const { closeAtMs, rule, ...action } = parsed
  return {
    ...action,
    ...(closeAtMs !== undefined && { closeAtMs }),
    ...(rule !== undefined && { rule }),
  }
})
export type InteractiveAction = z.infer<typeof InteractiveActionSchema>

const challengeFields = {
  id: interactiveId,
  label: z.string().min(1),
  openAtMs: z.number().int().nonnegative(),
  closeAtMs: z.number().int().positive().optional(),
  timeoutMs: z.number().int().min(1000).max(600000).optional(),
}

export const InteractiveUnlockChallengeSchema = z.object({
  ...challengeFields,
  kind: z.literal('unlock'),
  digits: z.number().int().min(1).max(12),
  maxAttempts: z.number().int().min(1).max(10),
  answerHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  successEffects: z.array(InteractiveEffectSchema),
  failureEffects: z.array(InteractiveEffectSchema).optional(),
  lockedEffects: z.array(InteractiveEffectSchema).optional(),
  successResultEdgeId: interactiveId.optional(),
  lockedResultEdgeId: interactiveId.optional(),
}).strict()
export type InteractiveUnlockChallenge = z.infer<typeof InteractiveUnlockChallengeSchema>

export const InteractiveDrawOutcomeSchema = z.object({
  id: interactiveId,
  label: z.string().min(1),
  weight: z.number().int().min(0).max(0xffff_ffff),
  imageRef: interactiveId.optional(),
  effects: z.array(InteractiveEffectSchema).optional(),
  resultEdgeId: interactiveId.optional(),
}).strict()
export type InteractiveDrawOutcome = z.infer<typeof InteractiveDrawOutcomeSchema>

export const InteractiveDrawChallengeSchema = z.object({
  ...challengeFields,
  kind: z.literal('draw'),
  allowIncomplete: z.boolean().optional(),
  incompleteResultEdgeId: interactiveId.optional(),
  fixedOutcomeId: interactiveId.optional(),
  outcomes: z.array(InteractiveDrawOutcomeSchema).min(1),
  pity: z.object({
    variableId: interactiveId,
    afterMisses: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    outcomeId: interactiveId,
  }).strict().optional(),
}).strict()
export type InteractiveDrawChallenge = z.infer<typeof InteractiveDrawChallengeSchema>

export const InteractiveChallengeSchema = z.discriminatedUnion('kind', [
  InteractiveUnlockChallengeSchema, InteractiveDrawChallengeSchema,
]).superRefine((challenge, context) => {
  if (challenge.closeAtMs !== undefined && challenge.closeAtMs <= challenge.openAtMs) {
    context.addIssue({
      code: z.ZodIssueCode.custom, path: ['closeAtMs'], message: 'closeAtMs must be greater than openAtMs',
    })
  }
  if (challenge.kind !== 'draw') return
  const { outcomes, pity, fixedOutcomeId } = challenge
  if (fixedOutcomeId !== undefined && !outcomes.some(({ id }) => id === fixedOutcomeId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['fixedOutcomeId'], message: 'Fixed outcome must exist' })
  }
  if (pity && !outcomes.some(({ id }) => id === pity.outcomeId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['pity', 'outcomeId'], message: 'Pity outcome must exist' })
  }
  const totalWeight = outcomes.reduce((total, { weight }) => total + weight, 0)
  if (totalWeight <= 0 || totalWeight > 0xffff_ffff) {
    context.addIssue({
      code: z.ZodIssueCode.custom, path: ['outcomes'], message: 'Total draw weight must be between 1 and 4294967295',
    })
  }
  if (new Set(outcomes.map(({ id }) => id)).size !== outcomes.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['outcomes'], message: 'Draw outcome IDs must be distinct' })
  }
})
export type InteractiveChallenge = z.infer<typeof InteractiveChallengeSchema>

export type InteractivePluginValue =
  | null | boolean | number | string
  | InteractivePluginValue[] | { [key: string]: InteractivePluginValue }

function isJsonObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype === null) return true
  const constructor = Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value
  return typeof constructor === 'function'
    && Function.prototype.toString.call(constructor) === Function.prototype.toString.call(Object)
}

function isJsonValue(value: unknown, ancestors: Set<object>): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (!Array.isArray(value) && !isJsonObject(value)) return false
  if (ancestors.has(value)) return false
  ancestors.add(value)
  const values = Array.isArray(value) ? value.values() : Object.values(value)
  for (const child of values) {
    if (!isJsonValue(child, ancestors)) return false
  }
  ancestors.delete(value)
  return true
}

const interactivePathResponseSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  label: z.string().trim().min(1),
}).strict()
export type InteractivePathResponse = z.infer<typeof interactivePathResponseSchema>

const interactivePathBindingSchema = z.object({
  label: z.string().trim().min(1).optional(),
  edgeId: interactiveId.optional(),
  onSelectEffects: z.array(InteractiveEffectSchema).optional(),
  audioRef: interactiveId.optional(),
  responses: z.array(interactivePathResponseSchema).max(4).optional(),
}).strict().superRefine(({ responses }, context) => {
  if (responses && new Set(responses.map(({ id }) => id)).size !== responses.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['responses'], message: 'Response IDs must be distinct' })
  }
})
export type InteractivePathBinding = z.infer<typeof interactivePathBindingSchema>

export const InteractivePluginRefSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  version: z.string().regex(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/),
  config: z.custom<Record<string, InteractivePluginValue>>(
    (value) => isJsonObject(value) && isJsonValue(value, new Set()),
    'Expected a JSON object',
  ),
  slotBindings: z.record(interactiveId).optional(),
  pathBindings: z.record(
    z.string().max(255).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/),
    interactivePathBindingSchema,
  ).optional(),
}).strict()
export type InteractivePluginRef = z.infer<typeof InteractivePluginRefSchema>

const interactivePlacementSchema = z.object({
  anchor: z.enum(['top-left', 'top-center', 'top-right', 'center-left', 'center', 'center-right',
    'bottom-left', 'bottom-center', 'bottom-right']),
  offsetX: z.number().int().min(-100).max(100),
  offsetY: z.number().int().min(-100).max(100),
  size: z.number().int().min(25).max(100),
}).strict()

const interactiveNodeFields = z.object({
  id: interactiveId,
  name: z.string(),
  x: z.number().finite(),
  y: z.number().finite(),
  effects: z.array(InteractiveEffectSchema).optional(),
  prompt: z.string().optional(),
  choiceStyle: z.enum(['list', 'subtitle', 'cards']).optional(),
  ending: z.string().optional(),
  media: z.object({
    kind: z.literal('video'),
    assetId: interactiveId.optional(),
    selectedVideo: z.object({
      assetId: interactiveId,
      dramaId: interactiveId.optional(),
      title: z.string().optional(),
    }).optional(),
  }).optional(),
  choiceWindow: InteractiveChoiceWindowSchema.optional(),
  action: InteractiveActionSchema.optional(),
  challenge: InteractiveChallengeSchema.optional(),
  interactionTemplate: InteractiveTemplateSchema.optional(),
  interactionPlugin: InteractivePluginRefSchema.optional(),
  interactionPlacement: interactivePlacementSchema.optional(),
  borderColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
})
export type InteractiveNode = z.infer<typeof interactiveNodeFields> & { sceneId: SceneId; jumpTarget?: never }
export type InteractiveNodePatch = Partial<Omit<z.infer<typeof interactiveNodeFields>, 'id'>>
export const InteractiveNodeSchema: z.ZodType<InteractiveNode> = interactiveNodeFields.extend({ sceneId: sceneIdSchema })
export const InteractiveNodeInputSchema = interactiveNodeFields.pick({ name: true, x: true, y: true })
export const InteractiveNodePatchSchema = interactiveNodeFields.omit({ id: true }).partial()
export const InteractiveJumpNodeSchema = interactiveNodeFields.pick({
  id: true, name: true, x: true, y: true, borderColor: true,
}).extend({ jumpTarget: NodeRefSchema })
type JumpFields = z.infer<typeof InteractiveJumpNodeSchema>
export type InteractiveJumpNode = JumpFields & { [Key in Exclude<keyof InteractiveNode, keyof JumpFields>]?: never }
export type InteractiveGraphNode = InteractiveNode | InteractiveJumpNode
export const InteractiveJumpNodePatchSchema = InteractiveNodePatchSchema.pick({ x: true, y: true, borderColor: true }).strict()

export const InteractiveEdgeSchema = z.object({
  id: interactiveId,
  from: NodeRefSchema,
  to: NodeRefSchema,
  kind: z.enum(['choice', 'continue', 'result']),
  label: z.string(),
  order: z.number().finite(),
  rule: InteractiveRuleSchema.optional(),
  effects: z.array(InteractiveEffectSchema).optional(),
  onAcceptEffects: z.array(InteractiveEffectSchema).optional(),
  followUp: InteractiveFollowUpSchema.optional(),
})
export type InteractiveEdge = z.infer<typeof InteractiveEdgeSchema>
export const InteractiveEdgePatchSchema = InteractiveEdgeSchema.omit({ id: true, from: true }).partial()
export type InteractiveEdgePatch = z.infer<typeof InteractiveEdgePatchSchema>

export function isInteractiveFallback({ kind, rule }: InteractiveEdge): boolean {
  return kind === 'continue' && (!rule || (rule.mode === 'all' && rule.checks.length === 0))
}

export type InteractiveFlow = {
  id: string
  name: string
  variables: InteractiveVariable[]
  nodes: InteractiveGraphNode[]
  edges: InteractiveEdge[]
}
const interactiveFlowFields = z.object({
  id: interactiveId,
  name: z.string(),
  variables: z.array(InteractiveVariableSchema),
  nodes: z.array(z.union([InteractiveJumpNodeSchema, InteractiveNodeSchema])),
  edges: z.array(InteractiveEdgeSchema),
})
export const InteractiveFlowSchema: z.ZodType<InteractiveFlow> = interactiveFlowFields

export const InteractiveAspectRatioSchema = z.enum(['16:9', '9:16'])
export type InteractiveAspectRatio = z.infer<typeof InteractiveAspectRatioSchema>
export const DEFAULT_INTERACTIVE_ASPECT_RATIO: InteractiveAspectRatio = '16:9'

export function interactiveFrameSize(aspectRatio: InteractiveAspectRatio): { width: number; height: number } {
  return aspectRatio === '9:16' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }
}

export type InteractiveProject = {
  aspectRatio?: InteractiveAspectRatio | undefined
  entry?: NodeRef | undefined
  outline?: string | undefined
  variables: InteractiveVariable[]
  flows: InteractiveFlow[]
}
const interactiveProjectFields = z.object({
  aspectRatio: InteractiveAspectRatioSchema.optional(),
  entry: NodeRefSchema.optional(),
  outline: z.string().optional(),
  variables: z.array(InteractiveVariableSchema),
})
export const InteractiveProjectSchema: z.ZodType<InteractiveProject> = interactiveProjectFields.extend({
  flows: z.array(InteractiveFlowSchema),
})

type FlowSnapshot = InteractiveFlow & { outline?: string | undefined }
type InteractiveProjectSnapshot = Omit<InteractiveProject, 'flows'> & { flows: FlowSnapshot[] }

export const InteractiveProjectSnapshotSchema: z.ZodType<InteractiveProjectSnapshot> = interactiveProjectFields.extend({
  flows: z.array(interactiveFlowFields.extend({ outline: z.string().optional() })),
})

type StoredResultMetadata = {
  resultBindings?: Record<string, string>
  resultBindingClears?: Record<string, boolean>
}
type StoredSceneNode = Omit<InteractiveNode, 'interactionPlugin'> & { interactionPlugin?: string } & StoredResultMetadata
type StoredEdge = InteractiveEdge & StoredResultMetadata
type OrderedNode = (StoredSceneNode | InteractiveJumpNode) & { order: number }
type StoredFlow = Pick<FlowSnapshot, 'id' | 'name' | 'outline'> & {
  order: number
  variables?: Record<string, InteractiveVariable>
  nodes?: Record<string, OrderedNode>
  edges?: Record<string, StoredEdge>
}
type StoredProject = {
  aspectRatio?: InteractiveProject['aspectRatio']
  entry?: NodeRef
  outline?: string
  variables?: Record<string, InteractiveVariable>
  flows?: Record<string, StoredFlow>
}

function compareIds(left: { id: string }, right: { id: string }): number {
  return left.id === right.id ? 0 : left.id < right.id ? -1 : 1
}

function compareOrder(left: { id: string; order: number }, right: { id: string; order: number }): number {
  return left.order - right.order || compareIds(left, right)
}

export function matchesNodeRef(left: NodeRef, right: NodeRef): boolean {
  return left.flowId === right.flowId && left.nodeId === right.nodeId
}

export function isInteractiveSceneNode(node: InteractiveGraphNode): node is InteractiveNode {
  return node.jumpTarget === undefined
}

export function resolveInteractiveSceneRef(project: InteractiveProject, ref: NodeRef): NodeRef | undefined {
  const node = project.flows.find(({ id }) => id === ref.flowId)?.nodes.find(({ id }) => id === ref.nodeId)
  if (!node) return undefined
  if (!node.jumpTarget) return ref
  const target = node.jumpTarget
  const scene = project.flows.find(({ id }) => id === target.flowId)?.nodes.find(({ id }) => id === target.nodeId)
  if (target.flowId !== ref.flowId && scene && !scene.jumpTarget) return target
  return undefined
}

/**
 * Scene IDs owned by one story flow. Index pages filter the shared scene
 * projection through this set, so a flow behaves like an episode as a
 * grouping boundary without duplicating screenplay/scene data.
 */
export function getInteractiveFlowSceneIds(
  project: InteractiveProject,
  flowId: string,
): Set<SceneId> {
  const flow = project.flows.find(({ id }) => id === flowId)
  return new Set(
    flow?.nodes
      .filter(isInteractiveSceneNode)
      .map(({ sceneId }) => sceneId) ?? [],
  )
}

type NodePosition = Pick<InteractiveNode, 'x' | 'y'>

export function nextInteractiveNodePosition(nodes: readonly NodePosition[], anchor?: NodePosition): NodePosition {
  const x = anchor ? anchor.x + 240 : 60 + (nodes.length % 4) * 240
  let y = anchor?.y ?? 96 + Math.floor(nodes.length / 4) * 120
  while (nodes.some((node) => Math.abs(node.x - x) < 176 && Math.abs(node.y - y) < 108)) y += 108
  return { x, y }
}

export function getInteractiveMap(parent: LoroMap | undefined, key: string): LoroMap | undefined {
  const value = parent?.get(key)
  return value instanceof LoroMap ? value : undefined
}

export function readStoredInteractivePlugin(value: string): InteractivePluginRef {
  return JSON.parse(value) as InteractivePluginRef
}

export function interactiveResultBindingKey(result: InteractiveResultRef): string {
  if (result.kind === 'response') return `response:${result.optionId}`
  if (result.kind === 'draw') return `draw:${result.outcomeId}`
  return result.kind
}

export function readInteractiveResultBindings(owner: LoroMap | undefined): LoroMap | undefined {
  return getInteractiveMap(owner, 'resultBindings')
}

function readInteractiveResultBindingClears(owner: LoroMap | undefined): LoroMap | undefined {
  return getInteractiveMap(owner, 'resultBindingClears')
}

export function writeInteractiveResultBinding(owner: LoroMap, key: string, edgeId: string | undefined): void {
  const bindings = readInteractiveResultBindings(owner)
  const clears = readInteractiveResultBindingClears(owner)
  if (edgeId === undefined) {
    bindings?.delete(key)
    if (clears?.get(key) !== true) owner.ensureMergeableMap('resultBindingClears').set(key, true)
    return
  }
  clears?.delete(key)
  if (bindings?.get(key) !== edgeId) owner.ensureMergeableMap('resultBindings').set(key, edgeId)
}

type MapResultEdge = (key: string, edgeId: string | undefined) => string | undefined

function mapResultRows<Row extends { id: string; resultEdgeId?: string | undefined }>(
  rows: Row[],
  kind: 'response' | 'draw',
  mapEdge: MapResultEdge,
): Row[] {
  return rows.map((row) => {
    const next = { ...row }
    const edgeId = mapEdge(`${kind}:${row.id}`, row.resultEdgeId)
    if (edgeId === undefined) delete next.resultEdgeId
    else next.resultEdgeId = edgeId
    return next
  })
}

function mapChallengeResults(challenge: InteractiveChallenge, mapEdge: MapResultEdge): InteractiveChallenge {
  if (challenge.kind === 'draw') {
    const { incompleteResultEdgeId, ...draw } = challenge
    const incomplete = draw.allowIncomplete ? mapEdge('draw-incomplete', incompleteResultEdgeId) : undefined
    return {
      ...draw,
      outcomes: mapResultRows(draw.outcomes, 'draw', mapEdge),
      ...(incomplete !== undefined && { incompleteResultEdgeId: incomplete }),
    }
  }
  const { successResultEdgeId, lockedResultEdgeId, ...unlock } = challenge
  const success = mapEdge('unlock-success', successResultEdgeId)
  const locked = mapEdge('unlock-locked', lockedResultEdgeId)
  return {
    ...unlock,
    ...(success !== undefined && { successResultEdgeId: success }),
    ...(locked !== undefined && { lockedResultEdgeId: locked }),
  }
}

function writeInteractiveResultDetails(
  owner: LoroMap,
  field: 'followUp' | 'challenge',
  details: InteractiveFollowUp | InteractiveChallenge | undefined,
): void {
  const bindings = readInteractiveResultBindings(owner)
  const clears = readInteractiveResultBindingClears(owner)
  const retained = new Set<string>()
  const moveBinding: MapResultEdge = (key, edgeId) => {
    retained.add(key)
    if (edgeId !== undefined && bindings?.get(key) === undefined && clears?.get(key) !== true) {
      writeInteractiveResultBinding(owner, key, edgeId)
    }
    return undefined
  }
  if (details === undefined) owner.delete(field)
  else {
    const value = 'options' in details
      ? { ...details, options: mapResultRows(details.options, 'response', moveBinding) }
      : mapChallengeResults(details, moveBinding)
    owner.set(field, JSON.parse(JSON.stringify(value)))
  }
  for (const key of bindings?.keys() ?? []) {
    if (!retained.has(key)) writeInteractiveResultBinding(owner, key, undefined)
  }
}

export function snapshotInteractiveState(map: LoroMap): InteractiveProjectSnapshot {
  const { aspectRatio, entry, outline, variables, flows } = map.toJSON() as StoredProject
  return {
    ...(aspectRatio !== undefined && { aspectRatio }),
    ...(entry ? { entry } : {}),
    ...(outline !== undefined && { outline }),
    variables: Object.values(variables ?? {}).sort(compareIds),
    flows: Object.values(flows ?? {}).sort(compareOrder).map((flow) => ({
      id: flow.id,
      name: flow.name,
      ...(flow.outline !== undefined && { outline: flow.outline }),
      variables: Object.values(flow.variables ?? {}).sort(compareIds),
      nodes: Object.values(flow.nodes ?? {}).sort(compareOrder).map(({ order, ...node }) => {
        if (!node.jumpTarget) {
          const { interactionPlugin, challenge, resultBindings, resultBindingClears, ...fields } = node
          const resultEdgeId = (key: string) =>
            resultBindingClears?.[key] === true ? undefined : resultBindings?.[key]
          return {
            ...fields,
            ...(interactionPlugin !== undefined && { interactionPlugin: readStoredInteractivePlugin(interactionPlugin) }),
            ...(challenge && { challenge: mapChallengeResults(challenge, resultEdgeId) }),
          }
        }
        const { flowId, nodeId } = node.jumpTarget
        const target = flows?.[flowId]?.nodes?.[nodeId]
        return target && !target.jumpTarget ? { ...node, name: target.name } : node
      }),
      edges: Object.values(flow.edges ?? {}).sort(compareOrder).map(({ followUp, resultBindings, resultBindingClears, ...edge }) => {
        const resultEdgeId = (key: string) =>
          resultBindingClears?.[key] === true ? undefined : resultBindings?.[key]
        return {
          ...edge,
          ...(followUp && {
            followUp: { ...followUp, options: mapResultRows(followUp.options, 'response', resultEdgeId) },
          }),
        }
      }),
    })),
  }
}

export function projectInteractiveState(map: LoroMap): InteractiveProject {
  const { flows, outline, ...project } = snapshotInteractiveState(map)
  const legacy = outline === undefined ? flows.filter(({ outline }) => Boolean(outline?.trim())) : []
  const inherited = legacy.length > 1
    ? legacy.map(({ name, outline }) => `## ${name.replace(/\s+/g, ' ').trim()}\n\n${outline}`).join('\n\n')
    : legacy[0]?.outline
  const markdown = outline ?? inherited
  return {
    ...project,
    ...(markdown !== undefined && { outline: markdown }),
    flows: flows.map(({ outline: _legacy, ...flow }) => flow),
  }
}

export function nextInteractiveOrder(map: LoroMap | undefined): number {
  const values = map?.toJSON() as Record<string, { order: number }> | undefined
  return Object.values(values ?? {}).reduce((max, value) => Math.max(max, value.order), -1) + 1
}

export function writeInteractiveFields(
  map: LoroMap,
  fields: InteractiveGraphNode | InteractiveNodePatch | z.infer<typeof InteractiveJumpNodePatchSchema> | InteractiveEdge | InteractiveEdgePatch,
): void {
  for (const key of Object.keys(fields)) {
    const value = (fields as Record<string, unknown>)[key]
    if (key === 'followUp' || key === 'challenge') {
      writeInteractiveResultDetails(map, key, value as InteractiveFollowUp | InteractiveChallenge | undefined)
    } else if (value === undefined) map.delete(key)
    else if (key === 'interactionPlugin') map.set(key, JSON.stringify(value))
    else map.set(key, value)
  }
}

export function writeInteractiveNode(nodes: LoroMap, node: InteractiveGraphNode, order: number): void {
  const map = nodes.ensureMergeableMap(node.id)
  writeInteractiveFields(map, node)
  map.set('order', order)
}

export function writeInteractiveFlow(flows: LoroMap, flow: FlowSnapshot, order: number): void {
  const map = flows.ensureMergeableMap(flow.id)
  map.set('id', flow.id)
  map.set('name', flow.name)
  map.set('order', order)
  if (flow.outline !== undefined) map.ensureMergeableText('outline').update(flow.outline)
  const variables = map.ensureMergeableMap('variables')
  for (const variable of flow.variables) variables.set(variable.id, variable)
  const nodes = map.ensureMergeableMap('nodes')
  flow.nodes.forEach((node, index) => writeInteractiveNode(nodes, node, index))
  const edges = map.ensureMergeableMap('edges')
  for (const edge of flow.edges) writeInteractiveFields(edges.ensureMergeableMap(edge.id), edge)
}

export function seedInteractiveState(
  map: LoroMap,
  project: InteractiveProjectSnapshot,
): void {
  if (project.aspectRatio) map.set('aspectRatio', project.aspectRatio)
  if (project.entry) map.set('entry', project.entry)
  const variables = map.ensureMergeableMap('variables')
  for (const variable of project.variables) variables.set(variable.id, variable)
  const flows = map.ensureMergeableMap('flows')
  project.flows.forEach((flow, index) => writeInteractiveFlow(flows, flow, index))
  if (project.outline !== undefined) map.setContainer('outline', new LoroText()).update(project.outline)
}
