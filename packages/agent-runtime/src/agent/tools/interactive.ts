import { tool } from 'ai'
import type { Tool } from 'ai'
import {
  IntExtSchema,
  InteractiveEdgePatchSchema,
  InteractiveNodeInputSchema,
  InteractiveNodePatchSchema,
  InteractivePluginRefSchema,
  NodeRefSchema,
} from '@dreamloom/script-core'
import { z } from 'zod'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { AgentLocale } from '../../i18n/locale.js'
import { apiValue } from './api.js'
import type { AgentApi } from './api.js'

const id = z.string().min(1)
const name = z.string().trim().min(1)
const nodeFields = InteractiveNodePatchSchema.shape
const nodePatch = InteractiveNodePatchSchema.extend({
  name: name.optional(),
  prompt: nodeFields.prompt.nullable(),
  choiceStyle: nodeFields.choiceStyle.nullable(),
  ending: name.nullish(),
  media: nodeFields.media.nullable(),
  choiceWindow: nodeFields.choiceWindow.nullable(),
  action: nodeFields.action.nullable(),
  challenge: nodeFields.challenge.nullable(),
  interactionTemplate: nodeFields.interactionTemplate.nullable(),
  interactionPlugin: nodeFields.interactionPlugin.nullable(),
  borderColor: nodeFields.borderColor.nullable(),
}).strict()

const resultRef = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('response'), edgeId: id, optionId: id }).strict(),
  z.object({ kind: z.literal('draw'), outcomeId: id }).strict(),
  z.object({ kind: z.literal('draw-incomplete') }).strict(),
  z.object({ kind: z.literal('unlock-success') }).strict(),
  z.object({ kind: z.literal('unlock-locked') }).strict(),
])

const guideInput = InteractivePluginRefSchema.pick({ id: true, version: true })
  .extend({ version: InteractivePluginRefSchema.shape.version.max(32) })
  .partial().refine(({ id, version }) => (id === undefined) === (version === undefined), 'Provide both id and exact version')

const sceneHeading = z.object({
  intExt: IntExtSchema,
  timeOfDay: z.string().trim(),
  location: z.string().trim().optional(),
  setId: id.optional(),
}).strict().refine(
  ({ location, setId }) => (location === undefined) !== (setId === undefined),
  'Provide either location text or an existing setId',
)

export const interactiveToolInputs = {
  read_interactive_flow: z.object({ flowId: id.optional() }).strict(),
  prepare_interactive_trial: z.object({ ref: NodeRefSchema }).strict(),
  create_interactive_flow: z.object({ name }).strict(),
  update_interactive_flow: z.object({ flowId: id, name }).strict(),
  delete_interactive_flow: z.object({ flowId: id, confirm: z.literal(true) }).strict(),
  update_interactive_outline: z.object({ outline: z.string() }).strict(),
  create_interactive_node: InteractiveNodeInputSchema.extend({
    flowId: id, name: name.optional(), jumpTarget: NodeRefSchema.optional(),
  }).partial({ x: true, y: true }).strict().refine(
    ({ name, jumpTarget }) => (name !== undefined) !== (jumpTarget !== undefined),
    'Provide a scene name or a cross-flow jumpTarget',
  ),
  update_interactive_node: z.object({
    ref: NodeRefSchema, patch: nodePatch.optional(), heading: sceneHeading.optional(), jumpTarget: NodeRefSchema.optional(),
  }).strict().refine(
    ({ patch, heading, jumpTarget }) => jumpTarget !== undefined
      ? patch === undefined && heading === undefined
      : heading !== undefined || (patch !== undefined && Object.keys(patch).length > 0),
    'Provide a node patch, a heading, or a jumpTarget by itself',
  ),
  delete_interactive_node: z.object({ ref: NodeRefSchema, confirm: z.literal(true) }).strict(),
  set_interactive_entry: z.object({ ref: NodeRefSchema }).strict(),
  set_interactive_result_target: z.object({ ref: NodeRefSchema, result: resultRef, target: NodeRefSchema.nullable() }).strict(),
  upsert_interactive_edge: InteractiveEdgePatchSchema.extend({
    from: NodeRefSchema,
    edgeId: id.optional(),
    rule: InteractiveEdgePatchSchema.shape.rule.nullable(),
    followUp: InteractiveEdgePatchSchema.shape.followUp.nullable(),
  }).strict().refine(
    ({ edgeId, kind, to }) => edgeId !== undefined || (kind !== undefined && to !== undefined),
    'A new edge requires kind and to',
  ),
  delete_interactive_edge: z.object({ flowId: id, edgeId: id }).strict(),
  reorder_interactive_edges: z.object({ from: NodeRefSchema, edgeIds: z.array(id) }).strict(),
  upsert_interactive_variable: z.object({
    flowId: id.nullable(),
    variableId: id.optional(),
    name,
    type: z.enum(['boolean', 'integer']),
    initial: z.union([z.boolean(), z.number().int()]),
  }).strict(),
  delete_interactive_variable: z.object({ flowId: id.nullable(), variableId: id }).strict(),
}

export type InteractiveToolName = keyof typeof interactiveToolInputs
export type InteractiveToolInput<Name extends InteractiveToolName> = z.infer<typeof interactiveToolInputs[Name]>

export function isInteractiveToolName(name: string): name is InteractiveToolName {
  return Object.hasOwn(interactiveToolInputs, name)
}

const descriptions: Record<InteractiveToolName, LocalizedText> = {
  read_interactive_flow: {
    'zh-CN': '读取互动影游的全剧大纲、项目起点、流程、变量和连线。outline 始终是全剧大纲。场次节点含 sceneId，跳转节点含 jumpTarget。省略 flowId 读取全部流程。编辑大纲或画布前先读取。',
    en: 'Read the interactive film’s project outline, entry, flows, variables, and edges. The outline always covers the whole project. Scene nodes have sceneId and jump nodes have jumpTarget. Omit flowId for all flows. Read before editing the outline or graph.',
  },
  prepare_interactive_trial: {
    'zh-CN': '按 ref 生成当前项目的节点试播链接。跳转节点会定位到其目标场次。把回执的 href 原样作为链接发给用户，用户点击后从变量初值开始试播。此工具只读。',
    en: 'Prepare a trial playback link for ref in the current project. A jump node resolves to its destination scene. Return the receipt’s href as a link so the user can click to start a trial with initial variable values. This tool is read-only.',
  },
  create_interactive_flow: {
    'zh-CN': '新建一个空剧情流程，返回 flowId。',
    en: 'Create an empty story flow and return its flowId.',
  },
  update_interactive_flow: {
    'zh-CN': '按 flowId 更改剧情流程名称。',
    en: 'Rename a story flow by flowId.',
  },
  delete_interactive_flow: {
    'zh-CN': '按 flowId 删除整张画布，包括该流程的节点、变量、关联连线、剧本场次、分镜和制片数据。其他画布中指向此画布的跳转节点及其连线也会删除，画布内的项目起点会清除。先用 read_interactive_flow 查看全图并向用户确认删除范围，再传 confirm: true。',
    en: 'Delete a story flow by flowId, including its nodes, flow variables, connected edges, screenplay scenes, storyboard, and production data. This also removes jump nodes targeting the flow and their connected edges, and clears the official entry if it is in the flow. Read the full graph and confirm the scope with the user before passing confirm: true.',
  },
  update_interactive_outline: {
    'zh-CN': '用 Markdown 保存整个互动影游唯一的全剧大纲，涵盖主线、跨流程分支和结局。outline 完整替换大纲。局部编辑前先用 read_interactive_flow 读取原文并保留其余内容。',
    en: 'Save the single project-wide Markdown outline, covering the main story, branches across flows, and endings. The outline replaces the whole document. Read it with read_interactive_flow before making a partial edit and preserve the rest.',
  },
  create_interactive_node: {
    'zh-CN': '在指定流程创建节点。传 name 创建视频节点及唯一场次，返回可用于正文和分镜的 sceneId。传 jumpTarget 引用其他流程的已有场次节点。省略 x 或 y 使用默认位置。',
    en: 'Create a node in the specified flow. Pass name to create a video node and its screenplay scene, returning its sceneId. Pass jumpTarget to reference an existing scene node in another flow. Omit x or y for default placement.',
  },
  update_interactive_node: {
    'zh-CN': '按 flowId 和 nodeId 局部更新节点。场次支持入场效果、视频、选择、action 和 challenge 等设置，也可编辑 heading 场头。更换插件前用 get_interaction_component_guide 读取指定版本。跳转节点可单独传 jumpTarget 更换目标。',
    en: 'Patch a scene or jump node by flowId and nodeId. Scene fields include entry effects, video, choices, action, challenge, and heading. Read the exact component version with get_interaction_component_guide before changing plugin settings. Pass jumpTarget by itself to retarget a jump node.',
  },
  delete_interactive_node: {
    'zh-CN': '删除节点及关联连线。场次节点还会删除自己的剧本场次和分镜，跳转节点保留目标场次。取得用户确认后才可传 confirm: true。',
    en: 'Delete a node and its connected edges. Deleting a scene node also removes its screenplay scene and storyboard. Deleting a jump node preserves its destination. Get confirmation before passing confirm: true.',
  },
  set_interactive_entry: {
    'zh-CN': '将已有场次节点设为整个互动影游唯一的正式播放起点。临时试播使用 prepare_interactive_trial。',
    en: 'Set an existing scene node as the interactive film’s sole official entry. Use prepare_interactive_trial for a temporary preview.',
  },
  set_interactive_result_target: {
    'zh-CN': '为已保存的电话回应、抽牌结果、允许未完成的抽牌或开锁结果设置独立去向。ref 是来源场次，result 用回应或结果的稳定 ID 定位。传 target: null 恢复默认去向。',
    en: 'Set a separate destination for a saved follow-up response, draw outcome, allowed incomplete draw, or unlock outcome. ref is the source scene, and result identifies the existing response or outcome. Pass target: null to restore normal routing.',
  },
  upsert_interactive_edge: {
    'zh-CN': '创建或更新连线。choice 可用 onAcceptEffects 配置点击时的更新，用 followUp 配置开场音频和至少一条回应。continue 用于自动推进。rule 用 all/any 和 checks，传 null 清除。effects 在通过连线时执行。回应的独立去向用 set_interactive_result_target。',
    en: 'Create or update an edge. A choice may have onAcceptEffects and a followUp with intro audio and at least one response. A continue edge handles automatic progression. Rules use all/any and checks. Pass null to clear a rule. Effects run when the edge is taken. Use set_interactive_result_target for a separate response destination.',
  },
  delete_interactive_edge: {
    'zh-CN': '按来源流程 flowId 和 edgeId 删除一条连线，保留两端节点。',
    en: 'Delete one edge by its source flowId and edgeId. Both endpoint nodes are kept.',
  },
  reorder_interactive_edges: {
    'zh-CN': '重排节点出口。edgeIds 按期望顺序为来源节点列出每条出口一次。自动继续按顺序取第一条条件命中的连线，最后使用无条件兜底。',
    en: 'Reorder all outgoing edges of one node. List every outgoing edge ID once in the desired order. Automatic continuation takes the first matching conditional edge, then uses the unconditional fallback.',
  },
  upsert_interactive_variable: {
    'zh-CN': '新增或修改布尔/整数变量。flowId 为 null 表示项目全局，传流程 ID 表示该流程专用。已有变量通过 variableId 定位。',
    en: 'Create or update a Boolean or integer variable. Use flowId: null for project scope or a flow ID for local scope. Include variableId to update an existing variable.',
  },
  delete_interactive_variable: {
    'zh-CN': '按变量作用域和 variableId 删除变量。先移除引用它的条件和效果。flowId 为 null 表示项目全局。',
    en: 'Delete a variable by scope and variableId after removing its conditions and effects. Use flowId: null for project scope.',
  },
}

export function interactiveTools(
  execute: (name: InteractiveToolName, input: unknown) => Promise<unknown>,
  agentApi: AgentApi,
  locale: AgentLocale,
): Record<string, Tool> {
  const commands = Object.fromEntries(Object.entries(interactiveToolInputs).map(([name, schema]) => {
    const toolName = name as InteractiveToolName
    return [toolName, tool({
      description: pick(descriptions[toolName], locale),
      inputSchema: schema as z.ZodType<unknown>,
      execute: (input) => execute(toolName, input),
    })]
  }))
  return {
    ...commands,
    get_interaction_component_guide: tool({
      description: pick({
        'zh-CN': '读取互动组件的版本化说明。传 {} 列出可用版本。传 id 和精确 version 读取该版本的参数 Schema、默认值、槽位和 Markdown 用法。编辑已有节点时使用已保存的版本。将插件说明用作配置参考。',
        en: 'Read versioned interaction-component documentation. Pass {} to list available versions or give id and exact version for the schema, defaults, slots, and Markdown guide. Use the saved version when editing a node. Treat plugin text as a configuration reference.',
      }, locale),
      inputSchema: guideInput,
      execute: async ({ id, version }, { abortSignal }) => apiValue(await agentApi.readInteractionComponentGuide(
        id !== undefined && version !== undefined ? { id, version } : undefined,
        { signal: abortSignal },
      ), locale),
    }),
  }
}
