import { z } from 'zod'

const idSchema = z.string().min(1)
const valueSchema = z.union([z.boolean(), z.number().finite()])
const nodeRefSchema = z.object({ flowId: idSchema, nodeId: idSchema }).strict()
const variableFields = { id: idSchema, name: z.string() }
const variableSchema = z.discriminatedUnion('type', [
  z.object({ ...variableFields, type: z.literal('boolean'), initial: z.boolean() }).strict(),
  z.object({ ...variableFields, type: z.literal('integer'), initial: z.number().int() }).strict(),
])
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
const choiceStyleSchema = z.enum(['list', 'subtitle', 'cards'])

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

const filmPluginRefSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  version: z.string().regex(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/),
  config: z.custom<Record<string, FilmPluginValue>>(
    (value) => isJsonObject(value) && isJsonValue(value, new Set()),
    'Expected a JSON object',
  ),
}).strict()

const nodeSchema = z.object({
  id: idSchema,
  name: z.string(),
  prompt: z.string().optional(),
  choiceStyle: choiceStyleSchema.optional(),
  ending: z.string().optional(),
  media: z.object({ kind: z.literal('video'), ref: idSchema.optional() }).strict().optional(),
  choiceWindow: choiceWindowSchema.optional(),
  action: actionSchema.optional(),
  interactionPlugin: filmPluginRefSchema.optional(),
  effects: z.array(effectSchema).optional(),
}).strict()
const edgeSchema = z.object({
  id: idSchema,
  from: nodeRefSchema,
  to: nodeRefSchema,
  kind: z.enum(['choice', 'continue']),
  label: z.string(),
  order: z.number().finite(),
  rule: ruleSchema.optional(),
  effects: z.array(effectSchema).optional(),
}).strict()
const flowSchema = z.object({
  id: idSchema,
  name: z.string(),
  variables: z.array(variableSchema),
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
}).strict()

export const FilmManifestV1Schema = z.object({
  schemaVersion: z.literal(1),
  entry: nodeRefSchema.optional(),
  variables: z.array(variableSchema),
  flows: z.array(flowSchema),
}).strict()

export type FilmManifestV1 = z.infer<typeof FilmManifestV1Schema>
export type NodeRef = z.infer<typeof nodeRefSchema>
export type FilmVariable = z.infer<typeof variableSchema>
export type FilmCheck = z.infer<typeof checkSchema>
export type FilmRule = z.infer<typeof ruleSchema>
export type FilmEffect = z.infer<typeof effectSchema>
export type FilmChoiceStyle = z.infer<typeof choiceStyleSchema>
export type FilmChoiceWindow = z.infer<typeof choiceWindowSchema>
export type FilmAction = z.infer<typeof actionSchema>
export type FilmPluginRef = z.infer<typeof filmPluginRefSchema>
export type FilmNode = z.infer<typeof nodeSchema>
export type FilmEdge = z.infer<typeof edgeSchema>
export type FilmFlow = z.infer<typeof flowSchema>

export type FilmReleaseIssue = {
  code: 'missingEntry' | 'duplicateId' | 'invalidEdgeRef' | 'missingMediaRef'
    | 'invalidChoiceWindow' | 'invalidFallbackCount' | 'invalidAction' | 'unknownVariable'
    | 'invalidInteractionPlugin'
  path: readonly (string | number)[]
}

export function parseFilmManifest(input: unknown): FilmManifestV1 {
  return FilmManifestV1Schema.parse(input)
}

export function isFilmFallback({ kind, rule }: FilmEdge): boolean {
  return kind === 'continue' && (!rule || (rule.mode === 'all' && rule.checks.length === 0))
}

export function validateFilmRelease(manifest: FilmManifestV1): readonly FilmReleaseIssue[] {
  const issues: FilmReleaseIssue[] = []
  const nodesByFlow = new Map<string, Set<string>>()
  const variablesByFlow = new Map<string, Set<string>>()
  for (const flow of manifest.flows) {
    const nodes = nodesByFlow.get(flow.id) ?? new Set<string>()
    for (const node of flow.nodes) nodes.add(node.id)
    nodesByFlow.set(flow.id, nodes)
    const variables = variablesByFlow.get(flow.id) ?? new Set<string>()
    for (const variable of flow.variables) variables.add(variable.id)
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
  uniqueIds(manifest.flows, ['flows'])
  function checkVariables(
    references: readonly { variableId: string }[] | undefined,
    path: FilmReleaseIssue['path'],
    locals: ReadonlySet<string> | undefined,
  ) {
    references?.forEach(({ variableId }, index) => {
      if (!globals.has(variableId) && !locals?.has(variableId)) {
        add('unknownVariable', [...path, index, 'variableId'])
      }
    })
  }

  manifest.flows.forEach((flow, flowIndex) => {
    const path = ['flows', flowIndex]
    const locals = uniqueIds(flow.variables, [...path, 'variables'])
    const nodes = uniqueIds(flow.nodes, [...path, 'nodes'])
    uniqueIds(flow.edges, [...path, 'edges'])

    const fallbackCounts = new Map<string, number>()
    for (const edge of flow.edges) {
      if (edge.from.flowId === flow.id && isFilmFallback(edge)) {
        fallbackCounts.set(edge.from.nodeId, (fallbackCounts.get(edge.from.nodeId) ?? 0) + 1)
      }
    }
    flow.nodes.forEach((node, index) => {
      const nodePath = [...path, 'nodes', index]
      if (node.media && !node.media.ref) add('missingMediaRef', [...nodePath, 'media', 'ref'])
      if (node.choiceWindow) {
        if (!node.media || node.ending !== undefined) add('invalidChoiceWindow', [...nodePath, 'choiceWindow'])
        if (fallbackCounts.get(node.id) !== 1) add('invalidFallbackCount', [...nodePath, 'choiceWindow'])
      }
      if (node.action) {
        if (!node.media || node.ending !== undefined) add('invalidAction', [...nodePath, 'action'])
        checkVariables(node.action.rule?.checks, [...nodePath, 'action', 'rule', 'checks'], locals)
        checkVariables(node.action.effects, [...nodePath, 'action', 'effects'], locals)
      }
      if (node.interactionPlugin && (node.ending !== undefined || (!node.choiceWindow && !node.action))) {
        add('invalidInteractionPlugin', [...nodePath, 'interactionPlugin'])
      }
      checkVariables(node.effects, [...nodePath, 'effects'], locals)
    })
    flow.edges.forEach((edge, index) => {
      const edgePath = [...path, 'edges', index]
      if (edge.from.flowId !== flow.id || !nodes.has(edge.from.nodeId)) add('invalidEdgeRef', [...edgePath, 'from'])
      if (!hasNode(edge.to)) add('invalidEdgeRef', [...edgePath, 'to'])
      const sourceLocals = edge.from.flowId === flow.id ? locals : variablesByFlow.get(edge.from.flowId)
      checkVariables(edge.rule?.checks, [...edgePath, 'rule', 'checks'], sourceLocals)
      checkVariables(edge.effects, [...edgePath, 'effects'], sourceLocals)
    })
  })
  return issues
}
