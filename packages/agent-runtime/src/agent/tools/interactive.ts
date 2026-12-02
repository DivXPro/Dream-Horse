import { tool } from 'ai'
import type { Tool } from 'ai'
import {
  IntExtSchema,
  InteractiveEdgePatchSchema,
  InteractiveNodeInputSchema,
  InteractiveNodePatchSchema,
  NodeRefSchema,
} from '@dreamloom/script-core'
import { z } from 'zod'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { AgentLocale } from '../../i18n/locale.js'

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
  borderColor: nodeFields.borderColor.nullable(),
}).strict()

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
  create_interactive_flow: z.object({ name }).strict(),
  update_interactive_flow: z.object({
    flowId: id, name: name.optional(), outline: z.string().optional(),
  }).strict().refine(({ name, outline }) => name !== undefined || outline !== undefined, 'Provide name or outline'),
  create_interactive_node: InteractiveNodeInputSchema.extend({ flowId: id, name })
    .partial({ x: true, y: true }).strict(),
  update_interactive_node: z.object({
    ref: NodeRefSchema, patch: nodePatch.optional(), heading: sceneHeading.optional(),
  }).strict().refine(
    ({ patch, heading }) => heading !== undefined || (patch !== undefined && Object.keys(patch).length > 0),
    'Provide a node patch or heading',
  ),
  delete_interactive_node: z.object({ ref: NodeRefSchema, confirm: z.literal(true) }).strict(),
  set_interactive_entry: z.object({ ref: NodeRefSchema }).strict(),
  upsert_interactive_edge: InteractiveEdgePatchSchema.extend({
    from: NodeRefSchema,
    edgeId: id.optional(),
    rule: InteractiveEdgePatchSchema.shape.rule.nullable(),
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
    'zh-CN': '读取当前互动影游的起点、全局变量、剧情流程、大纲、节点的 sceneId、连线与流程变量。省略 flowId 读取全部流程，传入 flowId 只读取指定流程。编辑画布前先读取。',
    en: 'Read the current interactive film project: entry, global variables, flows, outlines, node scene IDs, edges, and local variables. Omit flowId for all flows or pass it for one flow. Read before editing the graph.',
  },
  create_interactive_flow: {
    'zh-CN': '新建一个空剧情流程，返回 flowId。',
    en: 'Create an empty story flow and return its flowId.',
  },
  update_interactive_flow: {
    'zh-CN': '按 flowId 更改流程名和/或 Markdown 大纲。outline 替换整篇流程大纲，传空字符串可清空。',
    en: 'Update the flow name and/or Markdown outline by flowId. The outline field replaces the entire flow outline. Use an empty string to clear it.',
  },
  create_interactive_node: {
    'zh-CN': '在指定流程创建视频节点及其绑定的唯一场次。省略 x 或 y 使用画布默认位置。返回 nodeId 和 sceneId，sceneId 用于正文和分镜。',
    en: 'Create a video node with one linked screenplay scene in the specified flow. Omit x or y to use canvas placement. Returns nodeId and sceneId, which identifies the scene for text and storyboards.',
  },
  update_interactive_node: {
    'zh-CN': '按 flowId 和 nodeId 局部更新节点，可设置位置、边线颜色、选项样式、入场效果、结局、视频和片中选择时间窗。media 为 null 时改为文本节点。可用 heading 更新绑定场头的内外景、时间及地点或已有布景，不会新增场次。',
    en: 'Patch a node by flowId and nodeId: position, border color, choice style, entry effects, ending, video or timed choice window. Pass media: null for a text node. Use heading to set interior/exterior, time, and location text or an existing set on the linked heading.',
  },
  delete_interactive_node: {
    'zh-CN': '删除节点及其关联连线、剧本场次和分镜。先告诉用户具体节点和删除范围，得到确认后才可传 confirm: true。',
    en: 'Delete a node with its connected edges, screenplay scene, and storyboards. Identify the node and affected data to the user and get confirmation before passing confirm: true.',
  },
  set_interactive_entry: {
    'zh-CN': '将指定流程的已有节点设为整个互动影游的播放起点。',
    en: 'Set an existing node in the specified flow as the interactive film’s playback entry.',
  },
  upsert_interactive_edge: {
    'zh-CN': '创建连线或按 edgeId 局部更新来源节点已有的连线。目标 to 可在其他流程。choice 是观众选项，continue 自动推进。rule 用 all/any 和 checks，传 null 清除条件；effects 为通过后更新。',
    en: 'Create an edge or patch one of the source node’s edges by edgeId. The target can be in another flow. Use choice for an audience option or continue for automatic progression. Rules use all/any and checks, null clears the rule, and effects run when the edge is taken.',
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
  locale: AgentLocale,
): Record<string, Tool> {
  return Object.fromEntries(Object.entries(interactiveToolInputs).map(([name, schema]) => {
    const toolName = name as InteractiveToolName
    return [toolName, tool({
      description: pick(descriptions[toolName], locale),
      inputSchema: schema as z.ZodType<unknown>,
      execute: (input) => execute(toolName, input),
    })]
  }))
}
