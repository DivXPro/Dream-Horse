import {
  createId, formatSceneHeadingText, InteractiveVariableSchema, matchesNodeRef, nextInteractiveNodePosition,
  resolveInteractiveSceneRef,
} from '@dreamloom/script-core'
import type {
  DramaSession, InteractiveCheck, InteractiveEdge, InteractiveEffect, InteractiveFlow,
  InteractiveGraphNode, InteractiveNode, InteractiveNodePatch, InteractiveProject, NodeRef,
} from '@dreamloom/script-core'
import { pick } from '../i18n/localized.js'
import type { AgentLocale } from '../i18n/locale.js'
import { ScriptCommandError } from './script-commands.js'
import { apiValue } from './tools/api.js'
import type { AgentApi } from './tools/api.js'
import { interactiveToolInputs } from './tools/interactive.js'
import type { InteractiveToolInput, InteractiveToolName } from './tools/interactive.js'
import type { AssetCatalog } from './tools/registry.js'

type Context = {
  session: DramaSession
  agentApi: AgentApi
  listAssets: AssetCatalog | undefined
  locale: AgentLocale
  project: InteractiveProject
}

function requireFlow(ctx: Context, flowId: string): InteractiveFlow {
  const flow = ctx.project.flows.find(({ id }) => id === flowId)
  if (flow) return flow
  throw new ScriptCommandError(pick({
    'zh-CN': `找不到流程 ${flowId}。请用 read_interactive_flow 确认 flowId。`,
    en: `Flow ${flowId} not found. Use read_interactive_flow to confirm flowId.`,
  }, ctx.locale))
}

function requireNode(ctx: Context, ref: NodeRef) {
  const flow = requireFlow(ctx, ref.flowId)
  const node = flow.nodes.find(({ id }) => id === ref.nodeId)
  if (node) return { flow, node }
  throw new ScriptCommandError(pick({
    'zh-CN': `在流程「${flow.name}」中找不到节点 ${ref.nodeId}。`,
    en: `Node ${ref.nodeId} not found in flow "${flow.name}".`,
  }, ctx.locale))
}

function requireEdge(ctx: Context, flow: InteractiveFlow, edgeId: string): InteractiveEdge {
  const edge = flow.edges.find(({ id }) => id === edgeId)
  if (edge) return edge
  throw new ScriptCommandError(pick({
    'zh-CN': `在流程「${flow.name}」中找不到连线 ${edgeId}。`,
    en: `Edge ${edgeId} not found in flow "${flow.name}".`,
  }, ctx.locale))
}

function nodeResult(flowId: string, { id, ...node }: InteractiveGraphNode) {
  return { flowId, nodeId: id, ...node }
}

function validateReferences(
  ctx: Context, flow: InteractiveFlow, references: readonly (InteractiveCheck | InteractiveEffect)[],
): void {
  for (const reference of references) {
    const { variableId, value } = reference
    const variable = flow.variables.find(({ id }) => id === variableId)
      ?? ctx.project.variables.find(({ id }) => id === variableId)
    if (!variable) {
      throw new ScriptCommandError(pick({
        'zh-CN': `在流程「${flow.name}」中无法使用变量 ${variableId}。请使用该流程的变量或项目全局变量。`,
        en: `Variable ${variableId} is unavailable in flow "${flow.name}". Use a variable from this flow or the project.`,
      }, ctx.locale))
    }
    const compatible = variable.type === 'integer'
      ? Number.isInteger(value)
      : typeof value === 'boolean' && ('operator' in reference
        ? reference.operator === 'eq' || reference.operator === 'ne'
        : reference.operation === 'set')
    if (!compatible) {
      throw new ScriptCommandError(pick({
        'zh-CN': `变量「${variable.name}」的类型与条件或更新操作不匹配。`,
        en: `The condition or effect is incompatible with variable "${variable.name}" (${variable.type}).`,
      }, ctx.locale))
    }
  }
}

function requireUnusedVariable(ctx: Context, flowId: string | null, variableId: string): void {
  for (const flow of ctx.project.flows) {
    const inScope = flowId === null
      ? !flow.variables.some(({ id }) => id === variableId)
      : flow.id === flowId
    if (!inScope) continue
    const uses = (items: readonly { variableId: string }[] | undefined) =>
      items?.some((reference) => reference.variableId === variableId)
    if (flow.nodes.some(({ effects, action }) => uses(effects) || uses(action?.rule?.checks) || uses(action?.effects)) ||
        flow.edges.some(({ rule, effects, followUp }) => uses(rule?.checks) || uses(effects)
          || followUp?.options.some((option) => uses(option.effects)))) {
      throw new ScriptCommandError(pick({
        'zh-CN': `流程「${flow.name}」仍引用变量 ${variableId}。请先调整相关条件和效果。`,
        en: `Variable ${variableId} is still referenced in flow "${flow.name}". Update its conditions and effects first.`,
      }, ctx.locale))
    }
  }
}

async function prepareNodePatch(
  ctx: Context, flow: InteractiveFlow, node: InteractiveGraphNode,
  patch: NonNullable<InteractiveToolInput<'update_interactive_node'>['patch']>,
): Promise<InteractiveNodePatch> {
  const { name, x, y, effects, media, ending, choiceWindow, borderColor, choiceStyle, prompt, interactionTemplate, interactionPlugin } = patch
  validateReferences(ctx, flow, effects ?? [])
  if (media?.assetId) {
    const [asset] = await ctx.listAssets?.({ id: media.assetId, limit: 1 }) ?? []
    if (asset?.id !== media.assetId || !asset.mimeType.startsWith('video/')) {
      throw new ScriptCommandError(pick({
        'zh-CN': `素材 ${media.assetId} 不是当前项目可用的视频。`,
        en: `${media.assetId} is not an available video asset in the current project.`,
      }, ctx.locale))
    }
  }
  const resultingMedia = media === undefined ? node.media : media
  const resultingEnding = ending === undefined ? node.ending : ending
  if (choiceWindow && (!resultingMedia || resultingEnding != null)) {
    throw new ScriptCommandError(pick({
      'zh-CN': '只有非结局的视频节点可以设置片中选择时间窗。',
      en: 'A timed choice window requires a video node without an ending.',
    }, ctx.locale))
  }
  return {
    ...(name !== undefined && { name }),
    ...(x !== undefined && { x }),
    ...(y !== undefined && { y }),
    ...(effects !== undefined && { effects }),
    ...(media !== undefined && { media: media ?? undefined }),
    ...(ending !== undefined && { ending: ending ?? undefined }),
    ...(borderColor !== undefined && { borderColor: borderColor ?? undefined }),
    ...(choiceStyle !== undefined && { choiceStyle: choiceStyle ?? undefined }),
    ...(prompt !== undefined && { prompt: prompt ?? undefined }),
    ...(interactionTemplate !== undefined && { interactionTemplate: interactionTemplate ?? undefined }),
    ...(interactionPlugin !== undefined && { interactionPlugin: interactionPlugin ?? undefined }),
    ...(choiceWindow !== undefined || media === null || typeof ending === 'string'
      ? { choiceWindow: choiceWindow ?? undefined }
      : {}),
  }
}

async function prepareSceneHeading(
  ctx: Context, { sceneId }: InteractiveNode,
  { intExt, timeOfDay, location, setId }: NonNullable<InteractiveToolInput<'update_interactive_node'>['heading']>,
) {
  const scene = ctx.session.getScene(sceneId)
  const heading = scene && ctx.session.getEpisodeBlocks(scene.episodeId)
    .find((block) => block.type === 'sceneHeading' && block.sceneId === sceneId)
  if (heading?.type !== 'sceneHeading') {
    throw new ScriptCommandError(pick({
      'zh-CN': `找不到场次 ${sceneId} 绑定的场头。`,
      en: `The heading for linked scene ${sceneId} was not found.`,
    }, ctx.locale))
  }
  const set = setId === undefined ? undefined
    : apiValue(await ctx.agentApi.listSets(), ctx.locale).find(({ id }) => id === setId)
  if (setId !== undefined && !set) {
    throw new ScriptCommandError(pick({
      'zh-CN': `当前项目中找不到布景 ${setId}。`,
      en: `Set ${setId} not found in the current project.`,
    }, ctx.locale))
  }
  return {
    ...heading, intExt, timeOfDay, setId: set?.id ?? null,
    text: formatSceneHeadingText(intExt, set?.name ?? location ?? '', timeOfDay),
  }
}

const commands: { [Name in InteractiveToolName]: (ctx: Context, input: InteractiveToolInput<Name>) => unknown } = {
  read_interactive_flow: (ctx, { flowId }) => ({
    ...ctx.project,
    entry: ctx.project.entry ?? null,
    outline: ctx.project.outline ?? '',
    flows: flowId === undefined ? ctx.project.flows : [requireFlow(ctx, flowId)],
  }),

  prepare_interactive_trial: (ctx, { ref }) => {
    const { node } = requireNode(ctx, ref)
    const startAt = resolveInteractiveSceneRef(ctx.project, ref)
    if (!startAt) throw new ScriptCommandError(pick({
      'zh-CN': `跳转节点「${node.name}」的目标已失效。请指定一个可用的目标场次。`,
      en: `The destination of jump node "${node.name}" is unavailable. Select an existing scene.`,
    }, ctx.locale))
    const query = new URLSearchParams({ flow: startAt.flowId, node: startAt.nodeId, trial: '1' })
    return { startAt, name: node.name, href: `#/dramas/${encodeURIComponent(ctx.session.dramaId)}/script?${query}` }
  },

  create_interactive_flow: ({ session }, { name }) => {
    const flow = session.addInteractiveFlow(name)
    return { flowId: flow.id, name: flow.name }
  },

  update_interactive_flow: (ctx, { flowId, name }) => {
    requireFlow(ctx, flowId)
    ctx.session.updateInteractiveFlow(flowId, { name })
    return { flowId, name, updated: true }
  },

  delete_interactive_flow: (ctx, { flowId }) => {
    const { name } = requireFlow(ctx, flowId)
    ctx.session.removeInteractiveFlow(flowId)
    return { flowId, name, deleted: true }
  },

  update_interactive_outline: ({ session }, { outline }) => {
    session.updateInteractiveOutline(outline)
    return { outline, updated: true }
  },

  create_interactive_node: (ctx, { flowId, name, jumpTarget, x, y }) => {
    const flow = requireFlow(ctx, flowId)
    const position = nextInteractiveNodePosition(flow.nodes)
    const coordinates = { x: x ?? position.x, y: y ?? position.y }
    const node = jumpTarget
      ? ctx.session.addInteractiveJumpNode(flowId, { ...coordinates, jumpTarget })
      : ctx.session.addInteractiveNode(flowId, { ...coordinates, name: name! })
    return nodeResult(flowId, node)
  },

  update_interactive_node: async (ctx, { ref, patch, heading, jumpTarget }) => {
    const { flow, node } = requireNode(ctx, ref)
    if (jumpTarget) {
      const { node: target } = requireNode(ctx, jumpTarget)
      ctx.session.updateInteractiveJumpTarget(ref, jumpTarget)
      return { ...nodeResult(ref.flowId, node), name: target.name, jumpTarget, updated: true }
    }
    if (heading && node.jumpTarget) {
      throw new ScriptCommandError(pick({
        'zh-CN': '请通过目标场次节点修改场头。',
        en: 'Edit the heading on the destination scene node.',
      }, ctx.locale))
    }
    const [changes, nextHeading] = await Promise.all([
      patch && prepareNodePatch(ctx, flow, node, patch),
      heading && !node.jumpTarget && prepareSceneHeading(ctx, node, heading),
    ])
    if (changes) ctx.session.updateInteractiveNode(ref, changes)
    if (nextHeading) {
      ctx.session.transaction(() => ctx.session.replaceSceneHeading(nextHeading), 'updateInteractiveSceneHeading')
    }
    return { ...nodeResult(ref.flowId, node), ...changes, updated: true }
  },

  delete_interactive_node: (ctx, { ref }) => {
    const { node } = requireNode(ctx, ref)
    ctx.session.removeInteractiveNode(ref)
    return { ...ref, ...(node.sceneId && { sceneId: node.sceneId }), name: node.name, deleted: true }
  },

  set_interactive_entry: (ctx, { ref }) => {
    const { node } = requireNode(ctx, ref)
    ctx.session.setInteractiveEntry(ref)
    return { entry: ref, name: node.name, updated: true }
  },

  upsert_interactive_edge: (ctx, { from, edgeId, rule, followUp, ...fields }) => {
    const { flow } = requireNode(ctx, from)
    const previous = edgeId === undefined ? undefined : requireEdge(ctx, flow, edgeId)
    if (previous && !matchesNodeRef(previous.from, from)) {
      throw new ScriptCommandError(pick({
        'zh-CN': `连线 ${edgeId} 不属于指定的来源节点。`,
        en: `Edge ${edgeId} does not belong to the specified source node.`,
      }, ctx.locale))
    }
    if (fields.to) requireNode(ctx, fields.to)
    validateReferences(ctx, flow, [
      ...(rule?.checks ?? []), ...(fields.effects ?? []), ...(followUp?.options.flatMap(({ effects }) => effects ?? []) ?? []),
    ])
    const changes = {
      ...fields,
      ...(rule !== undefined && { rule: rule ?? undefined }),
      ...(followUp !== undefined && { followUp: followUp ?? undefined }),
    }
    if (previous) {
      ctx.session.updateInteractiveEdge(flow.id, previous.id, changes)
      const edge = { ...previous, ...changes }
      return { ...edge, name: edge.label, updated: true }
    }

    const kind = fields.kind!
    const order = fields.order ?? Math.max(-1, ...flow.edges
      .filter((edge) => matchesNodeRef(edge.from, from))
      .map((edge) => edge.order)) + 1
    const label = fields.label ?? pick(kind === 'choice'
      ? { 'zh-CN': '选项', en: 'Choice' } : { 'zh-CN': '继续', en: 'Continue' }, ctx.locale)
    const edge = { ...changes, id: createId('edge'), from, to: fields.to!, kind, order, label }
    ctx.session.upsertInteractiveEdge(edge)
    return { ...edge, name: label }
  },

  delete_interactive_edge: (ctx, { flowId, edgeId }) => {
    const edge = requireEdge(ctx, requireFlow(ctx, flowId), edgeId)
    ctx.session.removeInteractiveEdge(flowId, edgeId)
    return { flowId, edgeId, name: edge.label, deleted: true }
  },

  reorder_interactive_edges: (ctx, { from, edgeIds }) => {
    const { node } = requireNode(ctx, from)
    try {
      ctx.session.reorderInteractiveEdges(from, edgeIds)
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'edgeIds must contain each outgoing edge exactly once') throw error
      throw new ScriptCommandError(pick({
        'zh-CN': 'edgeIds 必须包含来源节点的全部出口，每条只出现一次。',
        en: error.message,
      }, ctx.locale))
    }
    return { from, edgeIds, name: node.name, updated: true }
  },

  upsert_interactive_variable: (ctx, { flowId, variableId, ...fields }) => {
    const variables = flowId === null ? ctx.project.variables : requireFlow(ctx, flowId).variables
    const previous = variables.find(({ id }) => id === variableId)
    if (variableId !== undefined && !previous) throw unknownVariable(ctx, variableId)
    const result = InteractiveVariableSchema.safeParse({ ...fields, id: variableId ?? createId('var') })
    if (!result.success) {
      throw new ScriptCommandError(pick({
        'zh-CN': '变量初值必须与类型匹配。布尔值用 true 或 false，整数用整数数值。',
        en: 'The initial value must match the variable type. Use true or false for Boolean and a whole number for integer.',
      }, ctx.locale))
    }
    const variable = result.data
    if (previous && previous.type !== variable.type) requireUnusedVariable(ctx, flowId, variable.id)
    ctx.session.upsertInteractiveVariable(flowId, variable)
    return { ...variable, flowId, updated: previous !== undefined }
  },

  delete_interactive_variable: (ctx, { flowId, variableId }) => {
    const variables = flowId === null ? ctx.project.variables : requireFlow(ctx, flowId).variables
    const variable = variables.find(({ id }) => id === variableId)
    if (!variable) throw unknownVariable(ctx, variableId)
    requireUnusedVariable(ctx, flowId, variableId)
    ctx.session.removeInteractiveVariable(flowId, variableId)
    return { flowId, variableId, name: variable.name, deleted: true }
  },
}

function unknownVariable(ctx: Context, id: string): ScriptCommandError {
  return new ScriptCommandError(pick({
    'zh-CN': `在指定的作用域找不到变量 ${id}。`,
    en: `Variable ${id} not found in the specified scope.`,
  }, ctx.locale))
}

export function executeInteractiveCommand(
  context: Omit<Context, 'project'>, name: InteractiveToolName, input: unknown,
): unknown {
  const project = context.session.getInteractiveProject()
  if (!project) {
    throw new ScriptCommandError(pick({
      'zh-CN': '当前项目没有互动影游的剧情流程数据。',
      en: 'The current project has no interactive film graph.',
    }, context.locale))
  }
  const parsed = interactiveToolInputs[name].safeParse(input)
  if (!parsed.success) {
    throw new ScriptCommandError(parsed.error.issues.map(({ path, message }) =>
      path.length > 0 ? `${path.join('.')}: ${message}` : message).join('\n'))
  }
  return commands[name]({ ...context, project }, parsed.data as never)
}
