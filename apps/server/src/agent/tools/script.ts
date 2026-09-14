import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'

/**
 * Schema-only client tool. OUTPUT is pinned to `any` (instead of the inferred
 * `never`) so the declaration stays assignable to the SDK's `ToolSet` under
 * `exactOptionalPropertyTypes`: a `never`-output tool declares
 * `outputSchema?: undefined`, which is not assignable to the
 * `outputSchema?: FlexibleSchema<any>` of `Tool<any, any>`. Runtime behavior
 * is identical — there is still no `execute`, so the AI SDK passes the
 * tool-call through to the client.
 */
function clientTool<INPUT>(options: { description: string; inputSchema: z.ZodType<INPUT> }): Tool<INPUT, any> {
  // three explicit type args: with only <INPUT, any>, TS matches the
  // <INPUT, CONTEXT> overload and silently pins OUTPUT back to `never`
  return tool<INPUT, any, any>(options)
}

/**
 * Script-document tools are CLIENT-executed: the Loro CRDT lives in the web
 * client's memory, so these declarations carry schemas only (no `execute`).
 * The web runtime performs them via WorkspaceSession / commands and returns
 * the output through the AI SDK client-tool mechanism (apps/web/src/agent/
 * client-tools.ts — the input schemas there must match these).
 */
export function clientScriptToolDeclarations() {
  return {
    read_script: clientTool({
      description: '读取剧本文档结构:剧集、场景(标题/状态)、各块(动作行/台词)的文本。创作顾问与自动分镜前必调。',
      inputSchema: z.object({
        episodeId: z.string().optional().describe('指定单集;缺省读取全部剧集'),
      }),
    }),

    create_scene: clientTool({
      description: '在指定剧集中创建新场景(场景标题块 + 空动作行)',
      inputSchema: z.object({
        episodeId: z.string(),
        afterSceneId: z.string().optional().describe('插入到该场景之后;缺省追加到末尾'),
        intExt: z.enum(['INT', 'EXT', 'INT_EXT']),
        timeOfDay: z.string().describe('如:日、夜、晨、昏'),
        text: z.string().optional().describe('场景标题的地点/补充文本'),
      }),
    }),

    create_character_cue: clientTool({
      description: '新建人物并指派到指定的角色 cue 块(台词归属)',
      inputSchema: z.object({
        blockId: z.string().describe('目标 characterCue 块 id'),
        name: z.string().min(1),
      }),
    }),

    set_scene_status: clientTool({
      description: '设置场景状态',
      inputSchema: z.object({
        sceneId: z.string(),
        status: z.enum(['outline', 'draft', 'final', 'omitted']),
      }),
    }),

    move_block: clientTool({
      description: '把一个非场景标题块移动到另一个场景',
      inputSchema: z.object({
        blockId: z.string(),
        fromSceneId: z.string(),
        toSceneId: z.string(),
        afterBlockId: z.string().optional(),
      }),
    }),

    get_shots_by_scene: clientTool({
      description: '查询某场景已有的分镜列表',
      inputSchema: z.object({ sceneId: z.string() }),
    }),

    create_storyboard_shots: clientTool({
      description: '自动分镜:为一个场景批量写入分镜。每个镜头一个信息点;description 必须具体可视化,是后续生图的 prompt 基础。',
      inputSchema: z.object({
        episodeId: z.string(),
        sceneId: z.string(),
        shots: z.array(z.object({
          description: z.string().min(1),
          framing: z.string().optional().describe('景别:远景/全景/中景/近景/特写'),
          angle: z.string().optional().describe('角度:平视/俯拍/仰拍等'),
          movement: z.string().optional().describe('运动:固定/推/拉/摇/移/跟/手持'),
          durationMs: z.number().int().min(500).max(30000).optional(),
        })).min(1).max(12),
      }),
    }),
  }
}
