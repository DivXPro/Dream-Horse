import { z } from 'zod'

const idSchema = z.string().min(1)
const valueSchema = z.union([z.boolean(), z.number().finite()])
const nodeRefSchema = z.object({ flowId: idSchema, nodeId: idSchema }).strict()
const variableFields = { id: idSchema, name: z.string() }
const variableSchema = z.discriminatedUnion('type', [
  z.object({ ...variableFields, type: z.literal('boolean'), initial: z.boolean() }).strict(),
  z.object({ ...variableFields, type: z.literal('integer'), initial: z.number().int() }).strict(),
])
const variableV2Schema = variableSchema.refine(
  (variable) => variable.type === 'boolean' || Number.isSafeInteger(variable.initial),
  { message: 'Initial integer must be a safe integer', path: ['initial'] },
)
const checkSchema = z.object({
  variableId: idSchema,
  operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']),
  value: valueSchema,
}).strict()
const ruleSchema = z.object({ mode: z.enum(['all', 'any']), checks: z.array(checkSchema) }).strict()
const effectSchema = z.object({
  variableId: idSchema,
  operation: z.enum(['set', 'add']),
  value: valueSchema,
}).strict()
const choiceWindowSchema = z.object({
  openAtMs: z.number().int().nonnegative(),
  closeAtMs: z.number().int().positive().optional(),
}).strict().refine(
  ({ openAtMs, closeAtMs }) => closeAtMs === undefined || closeAtMs > openAtMs,
  { message: 'closeAtMs must be greater than openAtMs', path: ['closeAtMs'] },
)
const actionSchema = z.object({
  id: idSchema,
  label: z.string().min(1),
  openAtMs: z.number().int().nonnegative(),
  closeAtMs: z.number().int().positive().optional(),
  rule: ruleSchema.optional(),
  effects: z.array(effectSchema),
}).strict().refine(
  ({ openAtMs, closeAtMs }) => closeAtMs === undefined || closeAtMs > openAtMs,
  { message: 'closeAtMs must be greater than openAtMs', path: ['closeAtMs'] },
)
const challengeFields = {
  id: idSchema,
  label: z.string().min(1),
  openAtMs: z.number().int().nonnegative(),
  closeAtMs: z.number().int().positive().optional(),
  timeoutMs: z.number().int().min(1000).max(600000).optional(),
}
const unlockChallengeV1Schema = z.object({
  ...challengeFields,
  kind: z.literal('unlock'),
  digits: z.number().int().min(1).max(12),
  maxAttempts: z.number().int().min(1).max(10),
  answerHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  successEffects: z.array(effectSchema),
  failureEffects: z.array(effectSchema).optional(),
}).strict()
const unlockChallengeV2Schema = unlockChallengeV1Schema.extend({
  lockedEffects: z.array(effectSchema).optional(),
  successResultEdgeId: idSchema.optional(),
  lockedResultEdgeId: idSchema.optional(),
}).strict()
const drawOutcomeV1Schema = z.object({
  id: idSchema,
  label: z.string().min(1),
  weight: z.number().int().min(0).max(0xffff_ffff),
  effects: z.array(effectSchema).optional(),
}).strict()
const drawOutcomeV2Schema = drawOutcomeV1Schema.extend({
  resultEdgeId: idSchema.optional(),
  imageRef: idSchema.optional(),
}).strict()
const drawChallengeV1Schema = z.object({
  ...challengeFields,
  kind: z.literal('draw'),
  outcomes: z.array(drawOutcomeV1Schema).min(1),
  pity: z.object({
    variableId: idSchema,
    afterMisses: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    outcomeId: idSchema,
  }).strict().optional(),
}).strict()
const drawChallengeV2Schema = drawChallengeV1Schema.extend({
  outcomes: z.array(drawOutcomeV2Schema).min(1),
  allowIncomplete: z.boolean().optional(),
  incompleteResultEdgeId: idSchema.optional(),
  fixedOutcomeId: idSchema.optional(),
}).strict()
type ChallengeForValidation =
  | z.infer<typeof unlockChallengeV1Schema>
  | z.infer<typeof unlockChallengeV2Schema>
  | z.infer<typeof drawChallengeV1Schema>
  | z.infer<typeof drawChallengeV2Schema>

function checkChallenge(challenge: ChallengeForValidation, context: z.RefinementCtx) {
  if (challenge.closeAtMs !== undefined && challenge.closeAtMs <= challenge.openAtMs) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'closeAtMs must be greater than openAtMs',
      path: ['closeAtMs'],
    })
  }
  if (challenge.kind !== 'draw') return
  if ('fixedOutcomeId' in challenge && challenge.fixedOutcomeId !== undefined
    && !challenge.outcomes.some(({ id }) => id === challenge.fixedOutcomeId)) {
    context.addIssue({
      code: z.ZodIssueCode.custom, message: 'Fixed outcome must exist', path: ['fixedOutcomeId'],
    })
  }
  const pity = challenge.pity
  if (pity && !challenge.outcomes.some(({ id }) => id === pity.outcomeId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Pity outcome must exist', path: ['pity', 'outcomeId'] })
  }
  const totalWeight = challenge.outcomes.reduce((total, { weight }) => total + weight, 0)
  if (totalWeight <= 0 || totalWeight > 0xffff_ffff) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Total draw weight must be between 1 and 4294967295',
      path: ['outcomes'],
    })
  }
  if (new Set(challenge.outcomes.map(({ id }) => id)).size !== challenge.outcomes.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Draw outcome IDs must be distinct', path: ['outcomes'] })
  }
}
const challengeV1Schema = z.discriminatedUnion('kind', [unlockChallengeV1Schema, drawChallengeV1Schema])
  .superRefine(checkChallenge)
const challengeV2Schema = z.discriminatedUnion('kind', [unlockChallengeV2Schema, drawChallengeV2Schema])
  .superRefine(checkChallenge)
const choiceStyleSchema = z.enum(['list', 'subtitle', 'cards'])
const interactionTemplateSchema = z.enum(['choice', 'choice-with-follow-up', 'action', 'unlock', 'draw'])
const interactionTemplateV3Schema = z.enum([...interactionTemplateSchema.options, 'path-choice'])
const followUpOptionV1Schema = z.object({
  id: idSchema,
  label: z.string().trim().min(1),
  audioRef: idSchema.optional(),
  effects: z.array(effectSchema).optional(),
}).strict()
const followUpFields = {
  introAudioRef: idSchema.optional(),
  prompt: z.string().optional(),
  timeoutMs: z.number().int().min(1000).max(60000).optional(),
  defaultOptionId: idSchema.optional(),
}
const followUpOptionV2Schema = followUpOptionV1Schema.extend({
  resultEdgeId: idSchema.optional(),
}).strict()
const followUpV1Schema = z.object({
  ...followUpFields,
  options: z.array(followUpOptionV1Schema).min(1),
}).strict().refine(({ options, defaultOptionId }) =>
  (defaultOptionId === undefined || options.some(({ id }) => id === defaultOptionId))
  && new Set(options.map(({ id }) => id)).size === options.length,
  { message: 'Follow-up options need distinct IDs and any configured default must exist', path: ['options'] },
)
const followUpV2Schema = z.object({
  ...followUpFields,
  options: z.array(followUpOptionV2Schema).min(1),
}).strict().refine(({ options, defaultOptionId }) =>
  (defaultOptionId === undefined || options.some(({ id }) => id === defaultOptionId))
  && new Set(options.map(({ id }) => id)).size === options.length,
  { message: 'Follow-up options need distinct IDs and any configured default must exist', path: ['options'] },
)

export type FilmPluginValue =
  | null | boolean | number | string
  | FilmPluginValue[] | { [key: string]: FilmPluginValue }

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

const filmPluginRefV1Schema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  version: z.string().regex(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/),
  config: z.custom<Record<string, FilmPluginValue>>(
    (value) => isJsonObject(value) && isJsonValue(value, new Set()),
    'Expected a JSON object',
  ),
}).strict()
const filmPluginRefV2Schema = filmPluginRefV1Schema.extend({
  slotBindings: z.record(idSchema, idSchema).optional(),
}).strict()
const pathResponseSchema = z.object({
  id: idSchema.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  label: z.string().trim().min(1),
}).strict()
const pathBindingSchema = z.object({
  label: z.string().trim().min(1).optional(),
  edgeId: idSchema.optional(),
  onSelectEffects: z.array(effectSchema).optional(),
  audioRef: idSchema.optional(),
  responses: z.array(pathResponseSchema).max(4).optional(),
}).strict().superRefine(({ responses }, context) => {
  if (responses && new Set(responses.map(({ id }) => id)).size !== responses.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Response IDs must be distinct',
      path: ['responses'],
    })
  }
})

export function isInteractionPath(path: string): boolean {
  return path.length <= 255 && /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(path)
}

export function interactionPathParent(path: string): string | undefined {
  const separator = path.lastIndexOf('/')
  return separator < 0 ? undefined : path.slice(0, separator)
}

const filmPluginRefV3Schema = filmPluginRefV2Schema.extend({
  pathBindings: z.record(z.string().refine(isInteractionPath), pathBindingSchema).optional(),
}).strict()

const nodeV1Schema = z.object({
  id: idSchema,
  name: z.string(),
  prompt: z.string().optional(),
  choiceStyle: choiceStyleSchema.optional(),
  ending: z.string().optional(),
  media: z.object({ kind: z.literal('video'), ref: idSchema.optional() }).strict().optional(),
  choiceWindow: choiceWindowSchema.optional(),
  action: actionSchema.optional(),
  challenge: challengeV1Schema.optional(),
  interactionTemplate: interactionTemplateSchema.optional(),
  interactionPlugin: filmPluginRefV1Schema.optional(),
  effects: z.array(effectSchema).optional(),
}).strict()
const nodeV2Schema = nodeV1Schema.extend({
  challenge: challengeV2Schema.optional(),
  interactionPlugin: filmPluginRefV2Schema.optional(),
}).strict()
const interactionPlacementSchema = z.object({
  anchor: z.enum(['top-left', 'top-center', 'top-right', 'center-left', 'center', 'center-right',
    'bottom-left', 'bottom-center', 'bottom-right']),
  offsetX: z.number().int().min(-100).max(100),
  offsetY: z.number().int().min(-100).max(100),
  size: z.number().int().min(25).max(100),
}).strict()

const nodeV3Schema = nodeV2Schema.extend({
  interactionPlacement: interactionPlacementSchema.optional(),
  interactionTemplate: interactionTemplateV3Schema.optional(),
  interactionPlugin: filmPluginRefV3Schema.optional(),
}).strict()
const edgeV1Schema = z.object({
  id: idSchema,
  from: nodeRefSchema,
  to: nodeRefSchema,
  kind: z.enum(['choice', 'continue']),
  label: z.string(),
  order: z.number().finite(),
  rule: ruleSchema.optional(),
  effects: z.array(effectSchema).optional(),
  followUp: followUpV1Schema.optional(),
}).strict()
const edgeV2Schema = edgeV1Schema.extend({
  kind: z.enum(['choice', 'continue', 'result']),
  onAcceptEffects: z.array(effectSchema).optional(),
  followUp: followUpV2Schema.optional(),
}).strict()
const flowV1Schema = z.object({
  id: idSchema,
  name: z.string(),
  variables: z.array(variableSchema),
  nodes: z.array(nodeV1Schema),
  edges: z.array(edgeV1Schema),
}).strict()
const flowV2Schema = z.object({
  id: idSchema,
  name: z.string(),
  variables: z.array(variableV2Schema),
  nodes: z.array(nodeV2Schema),
  edges: z.array(edgeV2Schema),
}).strict()
const flowV3Schema = flowV2Schema.extend({ nodes: z.array(nodeV3Schema) }).strict()

export const FilmManifestV1Schema = z.object({
  schemaVersion: z.literal(1),
  entry: nodeRefSchema.optional(),
  variables: z.array(variableSchema),
  flows: z.array(flowV1Schema),
}).strict()
export const FilmManifestV2Schema = z.object({
  schemaVersion: z.literal(2),
  entry: nodeRefSchema.optional(),
  variables: z.array(variableV2Schema),
  flows: z.array(flowV2Schema),
}).strict()
export const FilmManifestV3Schema = FilmManifestV2Schema.extend({
  schemaVersion: z.literal(3),
  aspectRatio: z.enum(['16:9', '9:16']).optional(),
  flows: z.array(flowV3Schema),
}).strict()

export type FilmManifestV1 = z.infer<typeof FilmManifestV1Schema>
export type FilmManifestV2 = z.infer<typeof FilmManifestV2Schema>
export type FilmManifestV3 = z.infer<typeof FilmManifestV3Schema>
export type FilmManifest = FilmManifestV1 | FilmManifestV2 | FilmManifestV3
export type NodeRef = z.infer<typeof nodeRefSchema>
export type FilmVariable = z.infer<typeof variableSchema>
export type FilmCheck = z.infer<typeof checkSchema>
export type FilmRule = z.infer<typeof ruleSchema>
export type FilmEffect = z.infer<typeof effectSchema>
export type FilmChoiceStyle = z.infer<typeof choiceStyleSchema>
export type FilmChoiceWindow = z.infer<typeof choiceWindowSchema>
export type FilmAction = z.infer<typeof actionSchema>
export type FilmUnlockChallenge = z.infer<typeof unlockChallengeV2Schema>
export type FilmDrawOutcome = z.infer<typeof drawOutcomeV2Schema>
export type FilmDrawChallenge = z.infer<typeof drawChallengeV2Schema>
export type FilmChallenge = z.infer<typeof challengeV2Schema>
export type FilmInteractionTemplate = z.infer<typeof interactionTemplateV3Schema>
export type FilmFollowUp = z.infer<typeof followUpV2Schema>
export type FilmFollowUpOption = z.infer<typeof followUpOptionV2Schema>
export type FilmPathBinding = z.infer<typeof pathBindingSchema>
export type FilmPluginRef = z.infer<typeof filmPluginRefV3Schema>
export type FilmInteractionPlacement = z.infer<typeof interactionPlacementSchema>
export type FilmNode = z.infer<typeof nodeV3Schema>
export type FilmEdge = z.infer<typeof edgeV2Schema>
export type FilmFlow = z.infer<typeof flowV3Schema>

export type FilmReleaseIssue = {
  code: 'missingEntry' | 'duplicateId' | 'invalidEdgeRef' | 'missingMediaRef'
    | 'invalidChoiceWindow' | 'invalidFallbackCount' | 'invalidAction' | 'unknownVariable'
    | 'invalidChallenge' | 'invalidInteractionPlugin' | 'invalidInteractionTemplate' | 'invalidFollowUp'
    | 'invalidEffect' | 'invalidSlotBinding' | 'invalidPathBinding' | 'invalidResultReference'
  path: readonly (string | number)[]
}

export function parseFilmManifest(input: { schemaVersion: 1 }): FilmManifestV1
export function parseFilmManifest(input: { schemaVersion: 2 }): FilmManifestV2
export function parseFilmManifest(input: { schemaVersion: 3 }): FilmManifestV3
export function parseFilmManifest(input: unknown): FilmManifest
export function parseFilmManifest(input: unknown): FilmManifest {
  if (input && typeof input === 'object' && 'schemaVersion' in input) {
    if (input.schemaVersion === 3) return FilmManifestV3Schema.parse(input)
    if (input.schemaVersion === 2) return FilmManifestV2Schema.parse(input)
  }
  return FilmManifestV1Schema.parse(input)
}

export function isFilmFallback({ kind, rule }: FilmEdge): boolean {
  return kind === 'continue' && (!rule || (rule.mode === 'all' && rule.checks.length === 0))
}

export function filmPityVariables(manifest: FilmManifest): Map<string | undefined, Set<string>> {
  const managed = new Map<string | undefined, Set<string>>()
  const globalIds = new Set(manifest.variables.map(({ id }) => id))
  for (const flow of manifest.flows) {
    for (const { challenge } of flow.nodes) {
      if (challenge?.kind !== 'draw' || !challenge.pity) continue
      const { variableId } = challenge.pity
      const scope = globalIds.has(variableId) ? undefined : flow.id
      const ids = managed.get(scope) ?? new Set<string>()
      ids.add(variableId)
      managed.set(scope, ids)
    }
  }
  return managed
}

export function inferFilmInteractionTemplate(node: FilmNode, flow: FilmFlow): FilmInteractionTemplate | undefined {
  if (!node.media || node.ending !== undefined) return undefined
  if (node.challenge) return node.challenge.kind
  if (!node.choiceWindow) return node.action ? 'action' : undefined
  if (node.interactionPlugin?.pathBindings) return 'path-choice'
  const hasFollowUp = flow.edges.some(({ kind, from, followUp }) =>
    kind === 'choice' && from.flowId === flow.id && from.nodeId === node.id && followUp !== undefined)
  return hasFollowUp ? 'choice-with-follow-up' : 'choice'
}

export function validateFilmRelease(manifest: FilmManifest): readonly FilmReleaseIssue[] {
  const flows: readonly FilmFlow[] = manifest.flows
  const legacy = manifest.schemaVersion === 1
  const pityVariables = filmPityVariables(manifest)
  const issues: FilmReleaseIssue[] = []
  const nodesByFlow = new Map<string, Set<string>>()
  const variablesByFlow = new Map<string, Map<string, FilmVariable>>()
  const globalsById = new Map(manifest.variables.map((variable) => [variable.id, variable]))
  for (const flow of flows) {
    const nodes = nodesByFlow.get(flow.id) ?? new Set<string>()
    for (const node of flow.nodes) nodes.add(node.id)
    nodesByFlow.set(flow.id, nodes)
    const variables = variablesByFlow.get(flow.id) ?? new Map()
    for (const variable of flow.variables) variables.set(variable.id, variable)
    variablesByFlow.set(flow.id, variables)
  }
  const hasNode = ({ flowId, nodeId }: NodeRef) => nodesByFlow.get(flowId)?.has(nodeId)
  const add = (code: FilmReleaseIssue['code'], path: FilmReleaseIssue['path']) => {
    issues.push({ code, path })
  }
  const uniqueIds = (items: readonly { id: string }[], path: FilmReleaseIssue['path']) => {
    const ids = new Set<string>()
    items.forEach(({ id }, index) => {
      if (ids.has(id)) add('duplicateId', [...path, index, 'id'])
      ids.add(id)
    })
    return ids
  }

  if (!manifest.entry || !hasNode(manifest.entry)) add('missingEntry', ['entry'])
  const globals = uniqueIds(manifest.variables, ['variables'])
  uniqueIds(flows, ['flows'])
  function checkVariables(
    references: readonly { variableId: string }[] | undefined,
    path: FilmReleaseIssue['path'],
    locals: { has(id: string): boolean } | undefined,
  ) {
    references?.forEach(({ variableId }, index) => {
      if (!globals.has(variableId) && !locals?.has(variableId)) {
        add('unknownVariable', [...path, index, 'variableId'])
      }
    })
  }
  function checkEffects(
    effects: readonly FilmEffect[] | undefined,
    path: FilmReleaseIssue['path'],
    locals: ReadonlyMap<string, FilmVariable> | undefined,
    sourceFlowId: string,
  ) {
    effects?.forEach((effect, index) => {
      const effectPath = [...path, index]
      const globalVariable = globalsById.get(effect.variableId)
      const variable = globalVariable ?? locals?.get(effect.variableId)
      if (!variable) {
        add('unknownVariable', [...effectPath, 'variableId'])
        return
      }
      if (pityVariables.get(globalVariable ? undefined : sourceFlowId)?.has(effect.variableId)) {
        add('invalidEffect', [...effectPath, 'variableId'])
        return
      }
      if (legacy) return
      const valueMatches = variable.type === 'boolean'
        ? typeof effect.value === 'boolean'
        : typeof effect.value === 'number' && Number.isSafeInteger(effect.value)
      if (effect.operation === 'add' && variable.type !== 'integer') {
        add('invalidEffect', [...effectPath, 'operation'])
      } else if (!valueMatches) {
        add('invalidEffect', [...effectPath, 'value'])
      }
    })
  }

  flows.forEach((flow, flowIndex) => {
    const path = ['flows', flowIndex]
    uniqueIds(flow.variables, [...path, 'variables'])
    const localVariables = new Map(flow.variables.map((variable) => [variable.id, variable]))
    const nodes = uniqueIds(flow.nodes, [...path, 'nodes'])
    uniqueIds(flow.edges, [...path, 'edges'])
    const edgesById = new Map(flow.edges.map((edge) => [edge.id, edge]))
    const resultBindings = new Set<FilmEdge>()
    const bindResult = (source: NodeRef, edgeId: string | undefined, issuePath: FilmReleaseIssue['path']) => {
      if (edgeId === undefined) return
      const edge = edgesById.get(edgeId)
      if (edge?.kind !== 'result' || source.flowId !== flow.id || edge.from.flowId !== source.flowId
        || edge.from.nodeId !== source.nodeId || resultBindings.has(edge)) {
        add('invalidResultReference', issuePath)
      } else {
        resultBindings.add(edge)
      }
    }

    const fallbackCounts = new Map<string, number>()
    const choiceSources = new Set<string>()
    const outgoingSources = new Set<string>()
    for (const edge of flow.edges) {
      if (edge.from.flowId !== flow.id) continue
      outgoingSources.add(edge.from.nodeId)
      if (edge.kind === 'choice') choiceSources.add(edge.from.nodeId)
      if (isFilmFallback(edge)) {
        fallbackCounts.set(edge.from.nodeId, (fallbackCounts.get(edge.from.nodeId) ?? 0) + 1)
      }
    }
    flow.nodes.forEach((node, index) => {
      const nodePath = [...path, 'nodes', index]
      const source = { flowId: flow.id, nodeId: node.id }
      if (node.media && !node.media.ref) add('missingMediaRef', [...nodePath, 'media', 'ref'])
      if (node.choiceWindow) {
        if (!node.media || node.ending !== undefined) add('invalidChoiceWindow', [...nodePath, 'choiceWindow'])
        if (outgoingSources.has(node.id) && fallbackCounts.get(node.id) !== 1) add('invalidFallbackCount', [...nodePath, 'choiceWindow'])
      }
      if (node.action) {
        if (!node.media || node.ending !== undefined) add('invalidAction', [...nodePath, 'action'])
        checkVariables(node.action.rule?.checks, [...nodePath, 'action', 'rule', 'checks'], localVariables)
        checkEffects(node.action.effects, [...nodePath, 'action', 'effects'], localVariables, flow.id)
      }
      if (node.challenge) {
        const challengePath = [...nodePath, 'challenge']
        if (!node.media || node.ending !== undefined || node.choiceWindow || node.action || choiceSources.has(node.id)) {
          add('invalidChallenge', challengePath)
        }
        if (outgoingSources.has(node.id) && fallbackCounts.get(node.id) !== 1) add('invalidFallbackCount', challengePath)
        if (node.challenge.kind === 'unlock') {
          checkEffects(node.challenge.successEffects, [...challengePath, 'successEffects'], localVariables, flow.id)
          checkEffects(node.challenge.failureEffects, [...challengePath, 'failureEffects'], localVariables, flow.id)
          checkEffects(node.challenge.lockedEffects, [...challengePath, 'lockedEffects'], localVariables, flow.id)
          bindResult(source, node.challenge.successResultEdgeId, [...challengePath, 'successResultEdgeId'])
          bindResult(source, node.challenge.lockedResultEdgeId, [...challengePath, 'lockedResultEdgeId'])
        } else {
          bindResult(source, node.challenge.incompleteResultEdgeId, [...challengePath, 'incompleteResultEdgeId'])
          node.challenge.outcomes.forEach(({ effects, resultEdgeId }, outcomeIndex) => {
            const outcomePath = [...challengePath, 'outcomes', outcomeIndex]
            checkEffects(effects, [...outcomePath, 'effects'], localVariables, flow.id)
            bindResult(source, resultEdgeId, [...outcomePath, 'resultEdgeId'])
          })
          if (node.challenge.pity) {
            const { variableId } = node.challenge.pity
            const variable = manifest.variables.find(({ id }) => id === variableId)
              ?? flow.variables.find(({ id }) => id === variableId)
            const variablePath = [...challengePath, 'pity', 'variableId']
            if (!variable) add('unknownVariable', variablePath)
            else if (variable.type !== 'integer' || variable.initial < 0) add('invalidChallenge', variablePath)
          }
        }
      }
      if (node.interactionPlugin
        && (node.ending !== undefined || (!node.choiceWindow && !node.action && !node.challenge))) {
        add('invalidInteractionPlugin', [...nodePath, 'interactionPlugin'])
      }
      if (node.interactionTemplate && node.interactionTemplate !== inferFilmInteractionTemplate(node, flow)) {
        add('invalidInteractionTemplate', [...nodePath, 'interactionTemplate'])
      }
      checkEffects(node.effects, [...nodePath, 'effects'], localVariables, flow.id)
      const pathBindings = node.interactionPlugin?.pathBindings
      if (pathBindings) {
        const bindingsPath = [...nodePath, 'interactionPlugin', 'pathBindings']
        const entries = Object.entries(pathBindings)
        const parents = new Set<string>()
        for (const [key, binding] of entries) {
          const parent = interactionPathParent(key)
          if (parent !== undefined) parents.add(parent)
          if (binding.responses !== undefined) parents.add(key)
        }
        const usedEdges = new Set<string>()
        if (!entries.length || node.interactionPlugin?.slotBindings || inferFilmInteractionTemplate(node, flow) !== 'path-choice') {
          add('invalidPathBinding', bindingsPath)
        }
        for (const [key, binding] of entries) {
          const bindingPath = [...bindingsPath, key]
          const parent = interactionPathParent(key)
          if (parent !== undefined && !Object.hasOwn(pathBindings, parent)) add('invalidPathBinding', bindingPath)
          if (binding.responses !== undefined) {
            if (binding.responses.length === 0) add('invalidPathBinding', [...bindingPath, 'responses'])
            const responseIds = new Set(binding.responses.map(({ id }) => id))
            if (responseIds.size !== binding.responses.length) add('invalidPathBinding', [...bindingPath, 'responses'])
            for (const [childKey] of entries) {
              if (interactionPathParent(childKey) === key && !responseIds.has(childKey.slice(key.length + 1))) {
                add('invalidPathBinding', [...bindingsPath, childKey])
              }
            }
            for (const response of binding.responses) {
              if (!Object.hasOwn(pathBindings, `${key}/${response.id}`)) {
                add('invalidPathBinding', [...bindingsPath, `${key}/${response.id}`])
              }
            }
          }
          const edge = binding.edgeId && edgesById.get(binding.edgeId)
          if (parents.has(key)) {
            if (binding.edgeId !== undefined) add('invalidPathBinding', [...bindingPath, 'edgeId'])
            if (binding.responses === undefined
              && !entries.some(([childKey]) => interactionPathParent(childKey) === key)) {
              add('invalidPathBinding', [...bindingPath, 'responses'])
            }
          } else if (!edge || edge.kind !== 'choice' || edge.followUp || edge.from.nodeId !== node.id
            || edge.from.flowId !== flow.id || usedEdges.has(edge.id)) {
            add('invalidPathBinding', [...bindingPath, 'edgeId'])
          } else {
            usedEdges.add(edge.id)
          }
          checkEffects(binding.onSelectEffects, [...bindingPath, 'onSelectEffects'], localVariables, flow.id)
        }
      }
      if (node.interactionPlugin?.slotBindings) {
        const bindings = Object.entries(node.interactionPlugin.slotBindings)
        const usedEdges = new Set<string>()
        for (const [slot, edgeId] of bindings) {
          const bindingPath = [...nodePath, 'interactionPlugin', 'slotBindings', slot]
          const edge = edgesById.get(edgeId)
          if (!edge || edge.kind !== 'choice' || edge.from.nodeId !== node.id
            || edge.from.flowId !== flow.id || usedEdges.has(edgeId)) {
            add('invalidSlotBinding', bindingPath)
          } else {
            usedEdges.add(edgeId)
          }
        }
      }
    })
    flow.edges.forEach((edge, index) => {
      const edgePath = [...path, 'edges', index]
      if (edge.from.flowId !== flow.id || !nodes.has(edge.from.nodeId)) add('invalidEdgeRef', [...edgePath, 'from'])
      if (!hasNode(edge.to)) add('invalidEdgeRef', [...edgePath, 'to'])
      const sourceLocals = edge.from.flowId === flow.id ? localVariables : variablesByFlow.get(edge.from.flowId)
      checkVariables(edge.rule?.checks, [...edgePath, 'rule', 'checks'], sourceLocals)
      checkEffects(edge.effects, [...edgePath, 'effects'], sourceLocals, edge.from.flowId)
      if (!legacy && edge.onAcceptEffects !== undefined) {
        if (edge.kind !== 'choice') add('invalidEffect', [...edgePath, 'onAcceptEffects'])
        else checkEffects(edge.onAcceptEffects, [...edgePath, 'onAcceptEffects'], sourceLocals, edge.from.flowId)
      }
      if (edge.followUp) {
        const source = flow.nodes.find(({ id }) => id === edge.from.nodeId)
        if (edge.kind !== 'choice' || !source?.choiceWindow || !source.media || source.ending !== undefined
          || (!legacy && source.challenge)) {
          add('invalidFollowUp', [...edgePath, 'followUp'])
        }
        edge.followUp.options.forEach(({ effects, resultEdgeId }, optionIndex) => {
          const optionPath = [...edgePath, 'followUp', 'options', optionIndex]
          checkEffects(effects, [...optionPath, 'effects'], sourceLocals, edge.from.flowId)
          bindResult(edge.from, resultEdgeId, [...optionPath, 'resultEdgeId'])
        })
      }
    })
    flow.edges.forEach((edge, index) => {
      if (edge.kind === 'result' && !resultBindings.has(edge)) add('invalidResultReference', [...path, 'edges', index, 'id'])
    })
  })
  return issues
}
