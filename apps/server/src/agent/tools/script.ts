import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'



/** 分镜人物策略(双语):zh-CN 为迁移前原文,逐字保留。 */
const STORYBOARD_PEOPLE_POLICY: LocalizedText = {
  'zh-CN':
    'description 须按剧情、场地和时间写清主要人物与背景人物；背景人物写清大致数量、位置和动作，明确无人的镜头不强行添加人物。',
  en: 'The description must name the main and background characters per the plot, location, and time of day; for background people give the approximate count, position, and action, and do not force people into shots that are explicitly empty.',
}

/** 各客户端剧本工具的双语 description(zh-CN 为迁移前原文,逐字保留)。 */
const DESCRIPTIONS = {
  read_script: {
    'zh-CN': '读取剧本文档结构:剧集、场景(标题/状态)、各块(动作行/台词)的文本。创作顾问与自动分镜前必调。',
    en: 'Read the script document structure: episodes, scenes (title/status), and the text of each block (action/dialogue). Always call this before advising on the story or generating storyboards.',
  },
  create_scene: {
    'zh-CN': '在指定剧集中创建新场景(场景标题块 + 空动作行);location 给地点名即可,字典中不存在的场地会自动创建并关联',
    en: 'Create a new scene (scene-heading block + empty action line) in the given episode; pass a plain location name — unknown locations are created and linked automatically.',
  },
  append_blocks: {
    'zh-CN':
      '向场景批量追加正文块(动作行/角色cue/括号提示/台词/转场),缺省追加到场景末尾。导入纯文本剧本或续写场景内容时使用;characterCue 给人物名即可,字典中不存在的人物会自动创建并关联。',
    en: 'Append content blocks (action/characterCue/parenthetical/dialogue/transition) to a scene in batch, appending at the end by default. Use for importing plain-text scripts or continuing a scene; pass a plain character name for characterCue — unknown characters are created and linked automatically.',
  },
  update_block: {
    'zh-CN':
      '整块改写一个既有正文块的文本,保留 blockId。只改用户选中的片段时不要用本工具,应使用 update_block_range。支持动作行/括号提示/台词/转场等文本块;场景标题和角色 cue 不可用。',
    en: 'Rewrite an entire existing block in place, keeping its blockId. Do not use this when only the user-selected fragment should change; use update_block_range instead. Supports text blocks such as action/parenthetical/dialogue/transition; scene headings and character cues are not supported.',
  },
  update_block_range: {
    'zh-CN':
      '只替换正文块中一段字符区间 [from, to),区间外文本与人物提及保持原样。改写用户选区时必须使用选区引用给出的精确 from/to,text 只放选中范围的替换文本。支持动作行/括号提示/台词/转场等普通正文块。',
    en: 'Replace only the character range [from, to) inside an existing block; text and inline mentions outside the range stay unchanged. For a selected passage, use the exact from/to from the selection reference and put only the replacement for that range in text. Supports ordinary content blocks such as action/parenthetical/dialogue/transition.',
  },
  delete_block: {
    'zh-CN': '按 blockId 删除一个普通正文块;场景标题不可用,避免连带删除场景关联数据。',
    en: 'Delete a regular content block by blockId; scene headings are not allowed, to avoid deleting scene-related data along with them.',
  },
  create_character_cue: {
    'zh-CN': '新建人物并指派到指定的角色 cue 块(台词归属)',
    en: 'Create a new character and assign it to the given character cue block (dialogue attribution).',
  },
  set_scene_status: {
    'zh-CN':
      '设置场景工作流状态(outline/draft/final)或 omitted 排版标记。只改标题/场号显示,不删除正文;场次通过普通编辑删除块时一并清理关联数据。',
    en: "Set a scene's workflow status (outline/draft/final) or the omitted layout marker. Only changes the heading/scene-number display, never deletes content; scenes are cleaned up with their related data when blocks are deleted through normal editing.",
  },
  move_block: {
    'zh-CN': '把一个非场景标题块移动到另一个场景',
    en: 'Move a non-heading block to another scene.',
  },
  get_shots_by_scene: {
    'zh-CN': '查询某场景已有的分镜列表',
    en: 'List the storyboard shots that already exist for a scene.',
  },
  create_storyboard_shots: {
    'zh-CN':
      '自动分镜:为一个场景批量写入分镜。每个镜头一个信息点;description 必须具体可视化,是后续生图的 prompt 基础。追加语义——场景已有分镜时先 get_shots_by_scene 确认,避免重复写入。',
    en: 'Auto storyboard: write storyboard shots for a scene in batch. One information point per shot; the description must be concrete and visual — it is the prompt basis for later image generation. Append semantics: call get_shots_by_scene first when the scene already has shots, to avoid duplicates.',
  },
  create_production_shots: {
    'zh-CN':
      '智能分镜:向指定制片胶片追加画面分镜。先读取剧本、该场已有剧本分镜与目标胶片,已有分镜作为拆分基准,按用户给定的总时长拆分;只写制片分镜,不写剧本分镜;同一人物的对白尽量落在同一卷内,超长对白在同卷内拆为两段,不跨卷切断。',
    en: 'Smart production storyboard: append visual shots to the given production roll. Read the script, the scene\'s existing script shots, and the target roll first; use the existing shots as the splitting basis and split by the total duration the user gave. Only write production shots, never script shots; keep one character\'s dialogue in the same roll when possible, split overlong dialogue into two segments within the same roll, and never cut across rolls.',
  },
  update_storyboard_shot: {
    'zh-CN': '局部更新一个既有分镜的文本/配置,只传要改的字段。调整分镜用此工具,不要删除重建(重建会丢镜头图)。',
    en: 'Partially update an existing shot\'s text/config — pass only the fields to change. Use this tool to adjust shots; do not delete and recreate (recreating loses the shot image).',
  },
  delete_storyboard_shot: {
    'zh-CN': '删除一个分镜(同场景其余镜头序号自动重排)。仅用于清掉空占位或单个废镜头;整场景清理用 delete_storyboard_shots。',
    en: 'Delete one shot (the remaining shots in the scene renumber automatically). Only for removing empty placeholders or single discarded shots; clear a whole scene with delete_storyboard_shots.',
  },
  delete_storyboard_shots: {
    'zh-CN': '清空一个场景的全部既有分镜(批量;整场景重分时用,不要用 delete_storyboard_shot 循环删)。sceneId 必须真实存在。',
    en: 'Clear all existing shots of a scene in batch (use when re-splitting a whole scene; do not loop delete_storyboard_shot). sceneId must exist.',
  },
} satisfies Record<string, LocalizedText>

const desc = (name: keyof typeof DESCRIPTIONS, locale: AgentLocale) => pick(DESCRIPTIONS[name], locale)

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
export function clientScriptToolDeclarations(locale: AgentLocale = 'zh-CN') {
  return {
    read_script: clientTool({
      description: desc('read_script', locale),
      inputSchema: z.object({
        episodeId: z.string().optional().describe(pick({
          'zh-CN': '指定单集;缺省读取全部剧集',
          en: 'Read only this episode; omit to read all episodes.',
        }, locale)),
      }),
    }),

    create_scene: clientTool({
      description: desc('create_scene', locale),
      inputSchema: z.object({
        episodeId: z.string(),
        afterSceneId: z.string().optional().describe(pick({
          'zh-CN': '插入到该场景之后;缺省追加到末尾',
          en: 'Insert after this scene; omit to append at the end.',
        }, locale)),
        intExt: z.enum(['INT', 'EXT', 'INT_EXT', 'EXT_INT']),
        timeOfDay: z.string().describe(pick({
          'zh-CN': '如:日、夜、晨、昏',
          en: 'Time of day, e.g. day, night, dawn, dusk.',
        }, locale)),
        location: z.string().optional().describe(pick({
          'zh-CN': '地点名;不存在则自动创建场地并关联',
          en: 'Location name; an unknown name is created and linked automatically.',
        }, locale)),
      }),
    }),

    append_blocks: clientTool({
      description: desc('append_blocks', locale),
      inputSchema: z.object({
        sceneId: z.string(),
        afterBlockId: z.string().optional().describe(pick({
          'zh-CN': '插入到该块之后;缺省追加到场景末尾',
          en: 'Insert after this block; omit to append at the end of the scene.',
        }, locale)),
        blocks: z
          .array(
            z.discriminatedUnion('type', [
              z.object({ type: z.literal('action'), text: z.string().min(1) }),
              z.object({
                type: z.literal('characterCue'),
                character: z.string().min(1).describe(pick({
                  'zh-CN': '人物名;不存在则自动创建人物并关联',
                  en: 'Character name; an unknown name is created and linked automatically.',
                }, locale)),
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
                  .describe(pick({
                    'zh-CN': '标准转场;无法映射时用 text 存原文',
                    en: 'Standard transition; use text for anything that does not map.',
                  }, locale)),
                text: z.string().optional(),
              }),
            ]),
          )
          .min(1)
          .max(50),
      }),
    }),

    update_block: clientTool({
      description: desc('update_block', locale),
      inputSchema: z.object({
        blockId: z.string().describe(pick({
          'zh-CN': 'read_script 返回的目标正文块 id',
          en: 'Target block id from read_script.',
        }, locale)),
        text: z.string().min(1).describe(pick({
          'zh-CN': '替换后的完整文本',
          en: 'The full replacement text.',
        }, locale)),
      }),
    }),

    update_block_range: clientTool({
      description: desc('update_block_range', locale),
      inputSchema: z.object({
        blockId: z.string().describe(pick({
          'zh-CN': '选区引用中的 blockId',
          en: 'The blockId from the selection reference.',
        }, locale)),
        from: z.number().int().nonnegative().describe(pick({
          'zh-CN': '选区起始字符偏移(包含)',
          en: 'Inclusive start character offset of the selection.',
        }, locale)),
        to: z.number().int().nonnegative().describe(pick({
          'zh-CN': '选区结束字符偏移(不包含)',
          en: 'Exclusive end character offset of the selection.',
        }, locale)),
        text: z.string().min(1).describe(pick({
          'zh-CN': '仅替换选中范围的文本,不要包含区间外前后文',
          en: 'Replacement text for the selected range only; do not include surrounding context outside the range.',
        }, locale)),
      }),
    }),

    delete_block: clientTool({
      description: desc('delete_block', locale),
      inputSchema: z.object({
        blockId: z.string().describe(pick({
          'zh-CN': 'read_script 返回的目标正文块 id',
          en: 'Target block id from read_script.',
        }, locale)),
      }),
    }),

    create_character_cue: clientTool({
      description: desc('create_character_cue', locale),
      inputSchema: z.object({
        blockId: z.string().describe(pick({
          'zh-CN': '目标 characterCue 块 id',
          en: 'Target characterCue block id.',
        }, locale)),
        name: z.string().min(1),
        color: z
          .string()
          .optional()
          .describe(pick({
            'zh-CN': '人物卡颜色(预设色名);省略时自动随机分配一个未占用的颜色',
            en: 'Character card color (preset color name); a free color is assigned automatically when omitted.',
          }, locale)),
      }),
    }),

    set_scene_status: clientTool({
      description: desc('set_scene_status', locale),
      inputSchema: z.object({
        sceneId: z.string(),
        status: z.enum(['outline', 'draft', 'final', 'omitted']),
      }),
    }),

    move_block: clientTool({
      description: desc('move_block', locale),
      inputSchema: z.object({
        blockId: z.string(),
        fromSceneId: z.string(),
        toSceneId: z.string(),
        afterBlockId: z.string().optional(),
      }),
    }),

    get_shots_by_scene: clientTool({
      description: desc('get_shots_by_scene', locale),
      inputSchema: z.object({ sceneId: z.string() }),
    }),

    create_storyboard_shots: clientTool({
      description:
        desc('create_storyboard_shots', locale) + pick(STORYBOARD_PEOPLE_POLICY, locale),
      inputSchema: z.object({
        episodeId: z.string(),
        sceneId: z.string(),
        shots: z.array(z.object({
          description: z.string().min(1).describe(pick({
            'zh-CN': '可拍的画面描述;人物用 @真名 标记(人物须已在字典中),引用台词用弯引号',
            en: 'Shootable visual description; tag people with @RealName (must exist in the dictionary) and quote dialogue with curly quotes.',
          }, locale)),
          framing: z.string().optional().describe(pick({
            'zh-CN': '景别:远景/全景/中景/近景/特写',
            en: 'Shot size; use the preset values 远景/全景/中景/近景/特写.',
          }, locale)),
          angle: z.string().optional().describe(pick({
            'zh-CN': '角度:平视/俯拍/仰拍',
            en: 'Camera angle; use the preset values 平视/俯拍/仰拍.',
          }, locale)),
          movement: z.string().optional().describe(pick({
            'zh-CN': '运动:固定/推/拉/摇/移/跟/手持',
            en: 'Camera movement; use the preset values 固定/推/拉/摇/移/跟/手持.',
          }, locale)),
          lens: z.string().optional().describe(pick({
            'zh-CN': '焦段:14/24mm 交代空间调度,35/50mm 贴近人眼,85mm 以上聚焦情绪',
            en: 'Focal length: 14/24mm for spatial blocking, 35/50mm close to the human eye, 85mm+ for emotional focus.',
          }, locale)),
          durationMs: z.number().int().min(500).max(30000).optional(),
        })).min(1).max(12),
      }),
    }),

    create_production_shots: clientTool({
      description:
        desc('create_production_shots', locale) + pick(STORYBOARD_PEOPLE_POLICY, locale),
      inputSchema: z.object({
        rollId: z.string().describe(pick({
          'zh-CN': '目标制片胶片 ID',
          en: 'Target production roll ID.',
        }, locale)),
        shots: z.array(z.object({
          description: z.string().min(1).describe(pick({
            'zh-CN': '可拍的画面描述;人物用 @真名 标记,人物须已在字典中',
            en: 'Shootable visual description; tag people with @RealName (must exist in the dictionary).',
          }, locale)),
          durationMs: z.number().int().min(1000).max(15000),
        })).min(1).max(12),
      }),
    }),

    update_storyboard_shot: clientTool({
      description:
        desc('update_storyboard_shot', locale) + pick(STORYBOARD_PEOPLE_POLICY, locale),
      inputSchema: z.object({
        shotId: z.string(),
        description: z.string().min(1).optional().describe(pick({
          'zh-CN': '可拍的画面描述;人物用 @真名 标记,引用台词用弯引号',
          en: 'Shootable visual description; tag people with @RealName and quote dialogue with curly quotes.',
        }, locale)),
        framing: z.string().optional().describe(pick({
          'zh-CN': '景别:远景/全景/中景/近景/特写',
          en: 'Shot size; use the preset values 远景/全景/中景/近景/特写.',
        }, locale)),
        angle: z.string().optional().describe(pick({
          'zh-CN': '角度:平视/俯拍/仰拍',
          en: 'Camera angle; use the preset values 平视/俯拍/仰拍.',
        }, locale)),
        movement: z.string().optional().describe(pick({
          'zh-CN': '运动:固定/推/拉/摇/移/跟/手持',
          en: 'Camera movement; use the preset values 固定/推/拉/摇/移/跟/手持.',
        }, locale)),
        lens: z.string().optional().describe(pick({
          'zh-CN': '焦段:14/24mm 交代空间调度,35/50mm 贴近人眼,85mm 以上聚焦情绪',
          en: 'Focal length: 14/24mm for spatial blocking, 35/50mm close to the human eye, 85mm+ for emotional focus.',
        }, locale)),
        durationMs: z.number().int().min(500).max(30000).optional(),
      }),
    }),

    delete_storyboard_shot: clientTool({
      description: desc('delete_storyboard_shot', locale),
      inputSchema: z.object({ shotId: z.string() }),
    }),

    delete_storyboard_shots: clientTool({
      description: desc('delete_storyboard_shots', locale),
      inputSchema: z.object({ sceneId: z.string() }),
    }),
  }
}
