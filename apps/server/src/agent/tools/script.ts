import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'

const STORYBOARD_PEOPLE_POLICY =
  'description 须按剧情、场地和时间写清主要人物与背景人物；背景人物写清大致数量、位置和动作，明确无人的镜头不强行添加人物。'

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
 * The web runtime performs them via DramaSession / commands and returns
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

    update_block: clientTool({
      description:
        '就地改写一个既有正文块的文本,保留 blockId;用于翻译、润色或纠错。支持动作行/括号提示/台词/转场等文本块;场景标题和角色 cue 不可用。',
      inputSchema: z.object({
        blockId: z.string().describe('read_script 返回的目标正文块 id'),
        text: z.string().min(1).describe('替换后的完整文本'),
      }),
    }),

    delete_block: clientTool({
      description: '按 blockId 删除一个普通正文块;场景标题不可用,避免连带删除场景关联数据。',
      inputSchema: z.object({
        blockId: z.string().describe('read_script 返回的目标正文块 id'),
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
        '设置场景工作流状态(outline/draft/final)或 omitted 排版标记。只改标题/场号显示,不删除正文;场次通过普通编辑删除块时一并清理关联数据。',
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
      description:
        '自动分镜:为一个场景批量写入分镜。每个镜头一个信息点;description 必须具体可视化,是后续生图的 prompt 基础。追加语义——场景已有分镜时先 get_shots_by_scene 确认,避免重复写入。' +
        STORYBOARD_PEOPLE_POLICY,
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

    create_production_shots: clientTool({
      description:
        '智能分镜:向指定制片胶片追加画面分镜。先读取剧本、该场已有剧本分镜与目标胶片,已有分镜作为拆分基准,按用户给定的总时长拆分;只写制片分镜,不写剧本分镜;同一人物的对白尽量落在同一卷内,超长对白在同卷内拆为两段,不跨卷切断。' +
        STORYBOARD_PEOPLE_POLICY,
      inputSchema: z.object({
        rollId: z.string().describe('目标制片胶片 ID'),
        shots: z.array(z.object({
          description: z.string().min(1).describe('可拍的画面描述;人物用 @真名 标记,人物须已在字典中'),
          durationMs: z.number().int().min(1000).max(15000),
        })).min(1).max(12),
      }),
    }),

    update_storyboard_shot: clientTool({
      description:
        '局部更新一个既有分镜的文本/配置,只传要改的字段。调整分镜用此工具,不要删除重建(重建会丢镜头图)。' +
        STORYBOARD_PEOPLE_POLICY,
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
