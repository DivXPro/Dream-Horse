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
      description: '在指定剧集中创建新场景(场景标题块 + 空动作行);location 给地点名即可,字典中不存在的场地会自动创建并关联',
      inputSchema: z.object({
        episodeId: z.string(),
        afterSceneId: z.string().optional().describe('插入到该场景之后;缺省追加到末尾'),
        intExt: z.enum(['INT', 'EXT', 'INT_EXT']),
        timeOfDay: z.string().describe('如:日、夜、晨、昏'),
        location: z.string().optional().describe('地点名;不存在则自动创建场地并关联'),
      }),
    }),

    append_blocks: clientTool({
      description:
        '向场景批量追加正文块(动作行/角色cue/括号提示/台词/转场),缺省追加到场景末尾。导入纯文本剧本或续写场景内容时使用;characterCue 给人物名即可,字典中不存在的人物会自动创建并关联。',
      inputSchema: z.object({
        sceneId: z.string(),
        afterBlockId: z.string().optional().describe('插入到该块之后;缺省追加到场景末尾'),
        blocks: z
          .array(
            z.discriminatedUnion('type', [
              z.object({ type: z.literal('action'), text: z.string().min(1) }),
              z.object({
                type: z.literal('characterCue'),
                character: z.string().min(1).describe('人物名;不存在则自动创建人物并关联'),
              }),
              z.object({ type: z.literal('parenthetical'), text: z.string().min(1) }),
              z.object({ type: z.literal('dialogue'), text: z.string().min(1) }),
              z.object({
                type: z.literal('transition'),
                kind: z
                  .enum([
                    'cut-to',
                    'dissolve-to',
                    'fade-in',
                    'fade-out',
                    'fade-to-black',
                    'jump-cut',
                    'wipe',
                    'match-cut',
                    'smash-cut',
                  ])
                  .optional()
                  .describe('标准转场;无法映射时用 text 存原文'),
                text: z.string().optional(),
              }),
            ]),
          )
          .min(1)
          .max(50),
      }),
    }),

    create_character_cue: clientTool({
      description: '新建人物并指派到指定的角色 cue 块(台词归属)',
      inputSchema: z.object({
        blockId: z.string().describe('目标 characterCue 块 id'),
        name: z.string().min(1),
        color: z
          .string()
          .optional()
          .describe('人物卡颜色(预设色名);省略时自动随机分配一个未占用的颜色'),
      }),
    }),

    set_scene_status: clientTool({
      description:
        '设置场景工作流状态(outline/draft/final)或 omitted 排版标记。只改标题/场号显示,不删除正文;要删除场次请用 delete_scene。',
      inputSchema: z.object({
        sceneId: z.string(),
        status: z.enum(['outline', 'draft', 'final', 'omitted']),
      }),
    }),

    get_scene_deletion_impact: clientTool({
      description:
        '查询删除某场会连带删除多少分镜(storyboard shots)、制片镜头和胶卷。删除有子数据的场次前必须先调用此工具并向用户确认。',
      inputSchema: z.object({ sceneId: z.string() }),
    }),

    delete_scene: clientTool({
      description:
        '永久删除一个场次(标题+正文)。若该场有分镜/制片数据,必须先 get_scene_deletion_impact 告知数量并在用户确认后传 cascadeShots=true;否则拒绝。删除不可撤销;已生成的图片/视频资产不会自动删除。新建集自带的 0 字空占位场也用它删除(无分镜时直接删)。',
      inputSchema: z.object({
        sceneId: z.string(),
        cascadeShots: z.boolean().optional().describe('用户确认连分镜/制片数据一起删时传 true'),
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
      description: '自动分镜:为一个场景批量写入分镜。每个镜头一个信息点;description 必须具体可视化,是后续生图的 prompt 基础。追加语义——场景已有分镜时先 get_shots_by_scene 确认,避免重复写入。',
      inputSchema: z.object({
        episodeId: z.string(),
        sceneId: z.string(),
        shots: z.array(z.object({
          description: z.string().min(1).describe('可拍的画面描述;人物用 @真名 标记(人物须已在字典中),引用台词用弯引号'),
          framing: z.string().optional().describe('景别:远景/全景/中景/近景/特写'),
          angle: z.string().optional().describe('角度:平视/俯拍/仰拍'),
          movement: z.string().optional().describe('运动:固定/推/拉/摇/移/跟/手持'),
          lens: z.string().optional().describe('焦段:14/24mm 交代空间调度,35/50mm 贴近人眼,85mm 以上聚焦情绪'),
          durationMs: z.number().int().min(500).max(30000).optional(),
        })).min(1).max(12),
      }),
    }),

    update_storyboard_shot: clientTool({
      description: '局部更新一个既有分镜的文本/配置,只传要改的字段。调整分镜用此工具,不要删除重建(重建会丢镜头图)。',
      inputSchema: z.object({
        shotId: z.string(),
        description: z.string().min(1).optional().describe('可拍的画面描述;人物用 @真名 标记,引用台词用弯引号'),
        framing: z.string().optional().describe('景别:远景/全景/中景/近景/特写'),
        angle: z.string().optional().describe('角度:平视/俯拍/仰拍'),
        movement: z.string().optional().describe('运动:固定/推/拉/摇/移/跟/手持'),
        lens: z.string().optional().describe('焦段:14/24mm 交代空间调度,35/50mm 贴近人眼,85mm 以上聚焦情绪'),
        durationMs: z.number().int().min(500).max(30000).optional(),
      }),
    }),

    delete_storyboard_shot: clientTool({
      description: '删除一个分镜(同场景其余镜头序号自动重排)。仅用于清掉空占位或单个废镜头;整场景清理用 delete_storyboard_shots。',
      inputSchema: z.object({ shotId: z.string() }),
    }),

    delete_storyboard_shots: clientTool({
      description: '清空一个场景的全部既有分镜(批量;整场景重分时用,不要用 delete_storyboard_shot 循环删)。sceneId 必须真实存在。',
      inputSchema: z.object({ sceneId: z.string() }),
    }),
  }
}
