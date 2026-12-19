import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { MAX_PRODUCTION_SHOTS_PER_ROLL, ROLL_MAX_SEC } from '@dreamloom/script-core'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { InteractiveToolName } from './interactive.js'



/** 分镜角色策略(双语):zh-CN 为迁移前原文,逐字保留。 */
const STORYBOARD_PEOPLE_POLICY: LocalizedText = {
  'zh-CN':
    'description 须按剧情、布景和时间写清主要角色与背景角色；背景角色写清大致数量、位置和动作，明确无人的镜头不强行添加角色。',
  en: 'The description must name the main and background characters per the plot, set, and time of day; for background people give the approximate count, position, and action, and do not force people into shots that are explicitly empty.',
}

const SCENE_SHOT_DESCRIPTION: LocalizedText = {
  'zh-CN': '场次分镜画面描述。写清构图、主体位置、可见动作和光影。剧情与对白只概述推动画面的节拍，勿写逐字台词、用户聊天、操作指令或声音设计。已登记角色用 @真名。',
  en: 'Scene storyboard composition, subject placement, visible action, and light. Summarize plot and dialogue only as needed to motivate the image. Exclude verbatim lines, user chat, task instructions, and sound design. Tag registered characters with @RealName.',
}

const PRODUCTION_SHOT_DESCRIPTION: LocalizedText = {
  'zh-CN': '制片镜头的完整声画描述。包含构图、表演、运镜，以及本镜实际听到的剧本原句、说话人、画外对白和适用音效。已登记角色用 @真名。',
  en: 'Full audiovisual description for the production shot. Include composition, performance, camera movement, and any original screenplay lines heard in this shot, with speakers, offscreen dialogue, and relevant sound cues. Tag registered characters with @RealName.',
}

/** 各剧本工具的双语说明。 */
const DESCRIPTIONS = {
  read_script: {
    'zh-CN': '读取剧本文档结构:剧集、场景(标题/OMITTED 标记)、各块(动作行/台词)的文本。创作顾问与自动分镜前必调。',
    en: 'Read the script document structure: episodes, scenes (title/OMITTED marker), and the text of each block (action/dialogue). Always call this before advising on the story or generating storyboards.',
  },
  create_episode: {
    'zh-CN': '在当前剧集型剧目的末尾新增一集，带一个空白场次。用户没有指定集名时，先用 read_script 查看已有集名和顺序，再按剧本语言拟定集名。返回 episodeId，用于后续写入场次。',
    en: 'Add an episode with one blank scene at the end of the current series. If the user gives no title, use read_script to check existing titles and order, then supply a title in the screenplay language. Returns the episodeId for subsequent scene writes.',
  },
  update_episode: {
    'zh-CN': '修改已有剧集的集名。先用 read_script 确认 episodeId 和当前集名;只改标题,不改场次与正文。集名语言按用户本轮要求,未指定时沿用剧本语言。',
    en: 'Rename an existing episode. Resolve the episodeId and current title with read_script first; this changes only the title, not scenes or screenplay content. Follow the language the user requests this turn, otherwise use the screenplay language.',
  },
  delete_episode: {
    'zh-CN': '永久删除一集及其全部场次、正文和已保存的分集大纲。仅在用户明确要求删除该集时调用;先用 read_script 确认 episodeId 和集名,不得当作清理操作。最后一集不能删除。',
    en: 'Permanently delete an episode with all its scenes, blocks, and saved outline. Only call when the user explicitly asks to delete that episode; resolve the episodeId and title with read_script first and never use this for cleanup. The last remaining episode cannot be deleted.',
  },
  read_episode_outlines: {
    'zh-CN': '读取分集大纲。返回指定剧集或全部剧集的 episodeId、集名、梗概和时长；未保存过大纲的剧集返回空梗概。修改大纲前先调用它确认原内容。',
    en: 'Read episode outlines. Returns the episodeId, title, synopsis, and duration for one episode or all episodes; episodes without a saved outline return an empty synopsis. Call it before editing an outline.',
  },
  update_episode_outline: {
    'zh-CN': '保存一集的分集大纲，用 synopsis 完整替换现有梗概并可选修改时长。只写大纲，不改场次、正文或集名；先 read_episode_outlines 读取原内容。省略 durationMinutes 时保留原时长。',
    en: 'Save an episode outline: synopsis replaces the existing synopsis and durationMinutes optionally changes the duration. This changes only the outline, never scenes, screenplay, or title. Read with read_episode_outlines first; omit durationMinutes to keep the current duration.',
  },
  delete_episode_outline: {
    'zh-CN': '清空一集已保存的分集大纲，但保留剧集、场次和正文。仅在用户明确要求删除该集大纲时调用；删除整集请用 delete_episode。先用 read_episode_outlines 确认集名和内容。',
    en: 'Clear an episode’s saved outline while keeping the episode, scenes, and screenplay. Only call when the user explicitly asks to delete that outline; use delete_episode to delete the whole episode. Confirm the title and content with read_episode_outlines first.',
  },
  create_scene: {
    'zh-CN': '在指定剧集中写入场景标题。写第一场且剧集只有初始空场时，省略 afterSceneId，工具会原位填写空标题。set 传布景名，字典中不存在时会自动创建并关联。',
    en: 'Write a scene heading in the given episode. For the first scene in an episode with only its initial blank scene, omit afterSceneId to fill the heading in place. Pass a set name to find or create and link the set.',
  },
  append_blocks: {
    'zh-CN':
      '批量写入正文块(动作行/角色 cue/括号提示/台词/转场)。默认追加到场景末尾；若场景正文只有一个空动作块，会用首个动作块原位填充，或在以其他类型开场时移除空动作块。characterCue 传角色名，不存在时自动创建并关联。',
    en: 'Write content blocks (action/characterCue/parenthetical/dialogue/transition) in batch. By default, append to the scene; if its only body block is a blank action, fill it with the opening action or remove it when the scene opens with another block type. Pass a character name for characterCue to find or create and link the character.',
  },
  update_block: {
    'zh-CN':
      '整块改写一个既有正文块的文本,保留 blockId。只改用户选中的片段时不要用本工具,应使用 update_block_range。支持动作行/括号提示/台词/转场等文本块;场景标题和角色 cue 不可用。',
    en: 'Rewrite an entire existing block in place, keeping its blockId. Do not use this when only the user-selected fragment should change; use update_block_range instead. Supports text blocks such as action/parenthetical/dialogue/transition; scene headings and character cues are not supported.',
  },
  update_block_range: {
    'zh-CN':
      '只替换正文块中一段字符区间 [from, to),区间外文本与角色提及保持原样。改写用户选区时必须使用选区引用给出的精确 from/to,text 只放选中范围的替换文本。支持动作行/括号提示/台词/转场等普通正文块。',
    en: 'Replace only the character range [from, to) inside an existing block; text and inline mentions outside the range stay unchanged. For a selected passage, use the exact from/to from the selection reference and put only the replacement for that range in text. Supports ordinary content blocks such as action/parenthetical/dialogue/transition.',
  },
  delete_block: {
    'zh-CN': '用 read_script 确认 blockId 后删除一个普通正文块。可清理多余的空动作块；有内容的块仅在用户要求删除时移除。删除场次标题请使用剧本编辑器。',
    en: 'Delete one regular body block using its blockId from read_script. Use for a leftover blank action or for content the user asked to remove. Use the screenplay editor to delete a scene heading.',
  },
  create_character_cue: {
    'zh-CN': '新建角色并指派到指定的角色 cue 块(台词归属)',
    en: 'Create a new character and assign it to the given character cue block (dialogue attribution).',
  },
  set_scene_omitted: {
    'zh-CN':
      '设置场次是否以 OMITTED 参与排版。只改标题/场号显示,不删除正文;场次通过普通编辑删除块时一并清理关联数据。',
    en: 'Set whether a scene is OMITTED from layout. Only changes the heading/scene-number display, never deletes content; scenes are cleaned up with their related data when blocks are deleted through normal editing.',
  },
  move_block: {
    'zh-CN': '把一个非场景标题块移动到另一个场景',
    en: 'Move a non-heading block to another scene.',
  },
  get_shots_by_scene: {
    'zh-CN': '按顺序查询场次分镜。assetId 是成图，stageReferenceAssetId 是单独绑定的 3D 截图。用 read_asset_image 查看任一图片。',
    en: 'List ordered screenplay shots. assetId is the rendered image and stageReferenceAssetId is the separately bound 3D still. Use read_asset_image to inspect either.',
  },
  move_storyboard_shot: {
    'zh-CN': '移动剧本分镜板的一张分镜卡。先用 get_shots_by_scene 确认该场次当前顺序和两个分镜 ID。将 shotId 紧挨着放到同场次的 targetShotId 前（before）或后（after），保留原卡的文本、图片和画布坐标。返回 moved 和从 0 开始的 order；已在指定位置时 moved 为 false。',
    en: 'Move one screenplay storyboard card. First use get_shots_by_scene to confirm the current order and both shot IDs. Place shotId immediately before or after targetShotId in the same scene, preserving the card’s text, image, and canvas coordinates. Returns moved and the zero-based order. If the card is already there, moved is false.',
  },
  create_storyboard_shots: {
    'zh-CN':
      '剧本分镜板：按 storyboarding Skill 和叙事切点规划镜头。每镜是一段连续画面，可以承载多个剧情节拍。备选机位和同镜画格不另算镜头。写入前先用 get_shots_by_scene 查已有分镜，只新增尚未覆盖的镜头。在已有镜头之间插镜时，新建独立镜头再调整顺序，用 move_storyboard_shot 定位新卡。禁止改写相邻旧卡文本或删除旧卡腾位置；旧卡文本与已生成图片一一对应，改文本会造成图文错位。每次最多按序追加 12 镜，超出时确认回执后继续按序追加剩余镜头。 ',
    en: 'Screenplay storyboard: follow the storyboarding skill and plan shots at story-driven edit points. Each shot is a continuous picture segment that can carry several story beats. Alternate setups and panels of the same shot do not add to the shot count. Call get_shots_by_scene before writing and create only missing shots. To insert between existing shots, create a separate shot and position the new card with move_storyboard_shot. Never rewrite neighboring cards or delete them to make room, because each card\'s text is tied to its generated image and changed text causes a mismatch. Append up to 12 shots per call in planned order, confirming each result before sending any remaining shots. ',
  },
  get_production_rolls_by_scene: {
    'zh-CN': '查询制片胶片、预算和有序分镜。stageStills 列出导出的 3D 截图。stageReferenceAssetId 是分镜绑定的截图，renderedImageAssetId 是成图，openingImageAssetId 是拍摄起幅，orderedFrameAssetIds 按拍摄顺序列出参考帧。用 read_asset_image 查看图片。传 rollId 时返回目标卷和 continuity 中的前卷末镜、后卷首镜。',
    en: 'List production rolls, budgets, and ordered shots. stageStills lists exported 3D stills. Each shot exposes stageReferenceAssetId for its bound still, renderedImageAssetId for the render, openingImageAssetId for the selected opening and orderedFrameAssetIds for the shooting sequence. Use read_asset_image to inspect an image. Pass rollId to include the neighboring boundary shots in continuity.',
  },
  create_production_roll: {
    'zh-CN': '在现有场次新增制片胶片（胶卷），自动创建一个空分镜。用 read_script 确认 sceneId。默认追加到该场末尾，可传名称，或用 placement 指定同场胶片及前后位置。返回 rollId，可继续调用 create_production_shots 填写分镜。',
    en: 'Create a production roll with one blank shot in an existing scene. Use read_script to confirm the sceneId. Appends by default. Optionally name it or insert it before or after another roll in the same scene. Use the returned rollId with create_production_shots.',
  },
  create_production_shots: {
    'zh-CN':
      '制片智能分镜：按 production-storyboarding Skill 读取剧本、该场剧本分镜和目标胶片，再按表演、声画切点和剩余预算批量写入。已有剧本分镜可拆分或合并。卷内仅有初始空镜时首镜原位填入，预算计入新时长。已有实质镜头时追加。在卷内已有镜头之间插镜时，新建独立镜头再用 move_production_shot 定位，禁止改写相邻旧卡文本或删除旧卡腾位置；旧卡文本与已生成图片一一对应，改文本会造成图文错位。 ',
    en: 'Smart production storyboarding: follow production-storyboarding to read the script, scene panels, and target roll. Batch-write within the remaining budget using performance and audiovisual cuts to split or combine visual beats. Fill a sole initial blank in place and count its new duration. Append to rolls with substantive shots. To insert between existing shots, create a separate shot and position it with move_production_shot; never rewrite neighboring cards or delete them to make room, because each card\'s text is tied to its generated image. ',
  },
  move_production_shot: {
    'zh-CN': '在同一制片胶片内移动一张制片分镜。先用 get_production_rolls_by_scene 确认目标卷和卷内顺序。把 shotId 紧挨着放到同卷 targetShotId 的前面（before）或后面（after），保留文本、时长、图片、画布引用和来源。rollId 可选，传入时会校验分镜确属该卷。返回 rollId、sceneId、moved 和从 0 开始的卷内 order；已在指定位置时 moved 为 false。',
    en: 'Move one production shot within its roll. First use get_production_rolls_by_scene to confirm the target roll and current order. Place shotId immediately before or after targetShotId in the same roll, preserving text, duration, image, canvas references, and source. rollId is optional; when passed, the shot must belong to that roll. Returns rollId, sceneId, moved, and the zero-based order. If the shot is already there, moved is false.',
  },
  import_production_sketches: {
    'zh-CN': '将同场剧本分镜导入指定胶片。先用 get_shots_by_scene 和 get_production_rolls_by_scene 确认归属。用 productionShotId 给无图镜头补图并保留描述和顺序，省略时追加镜头。同一卷中已导入的相同草图不会重复添加。导入成图 assetId 并补充未绑定的 3D 截图 stageReferenceAssetId。仅有截图时用截图作为起幅。替换已有成图或连线前先向用户展示并确认，同意后重试并传入返回的 confirmedImageRevision。若期间图片已变化，会再次要求确认。',
    en: 'Import screenplay shots into a production roll in the same scene. Check get_shots_by_scene and get_production_rolls_by_scene first. Specify productionShotId to fill an empty shot without changing its text or order, or omit it to append. Repeated imports are skipped. Import assetId and fill any unbound stageReferenceAssetId. When only a 3D still is available, use it as the opening frame. Show existing and proposed images and ask before replacing an image or connection. After approval, retry with confirmedImageRevision. If the image changed, ask again.',
  },
  update_production_shot: {
    'zh-CN': '修改制片胶片分镜（pshot_）。shotId 必填，rollId 可选。可单独更新文本 description、成图 imageAssetId、3D 截图 stageReferenceAssetId 或拍摄起幅来源 openingImageSource。先用 get_production_rolls_by_scene 和 list_assets 确认目标。改文本时保留分镜图、时长和卷内顺序。替换已有成图或画布连线前必须先问用户，确认后重试并同时传入 imageAssetId 和返回的 confirmedImageRevision。场次分镜 shot_ 使用 update_storyboard_shot。',
    en: 'Edit a production-roll shot (pshot_). Provide shotId and optionally rollId. Update any of description, imageAssetId (rendered image), stageReferenceAssetId (3D still), or openingImageSource. Check get_production_rolls_by_scene and list_assets first. A text edit preserves images, duration, and order. Before replacing a rendered image or canvas connection, ask the user. After approval, retry with imageAssetId and the returned confirmedImageRevision. Use update_storyboard_shot for screenplay shots (shot_).',
  },
  delete_production_shot: {
    'zh-CN': '按 rollId 和 shotId 删除一个制片分镜，同卷镜头自动重排。用于清理确认无内容的空占位，或删除用户指定的镜头。先用 get_production_rolls_by_scene 确认目标。',
    en: 'Delete one production shot by rollId and shotId and renumber the other shots in the roll. Use for a confirmed blank placeholder or a shot the user asked to remove. Confirm the target with get_production_rolls_by_scene.',
  },
  update_storyboard_shot: {
    'zh-CN': '局部更新场次画布上的既有分镜卡（shot_），只传要改的字段；不要删除重建，重建会丢镜头图。pshot_ 是制片胶片分镜，优先用 update_production_shot；若已误传，本工具仅接受 description 并转交制片文本更新。',
    en: 'Partially update an existing scene-canvas shot card (shot_) by passing only the fields to change; do not delete and recreate it because that loses the shot image. pshot_ is a production-roll shot: prefer update_production_shot. If one is passed here, only description is accepted and forwarded to the production text update.',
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

export type ScriptToolName = keyof typeof DESCRIPTIONS
const SCRIPT_OUTLINE_TOOL_NAMES = [
  'read_episode_outlines',
  'update_episode_outline',
  'delete_episode_outline',
] as const
export type ScriptOutlineToolName = typeof SCRIPT_OUTLINE_TOOL_NAMES[number]
export type ScriptDocumentToolName = Exclude<ScriptToolName, ScriptOutlineToolName>
export type ScriptCommandName = ScriptDocumentToolName | 'attach_production_stage' | 'check_production_stage'
  | 'append_production_stage_export' | 'prepare_production_shot_image'
export type ScriptToolExecutor = (
  name: ScriptCommandName | ScriptOutlineToolName | InteractiveToolName,
  input: unknown,
) => Promise<unknown>

export function isScriptOutlineToolName(name: string): name is ScriptOutlineToolName {
  return (SCRIPT_OUTLINE_TOOL_NAMES as readonly string[]).includes(name)
}

const desc = (name: keyof typeof DESCRIPTIONS, locale: AgentLocale) => pick(DESCRIPTIONS[name], locale)

export function scriptTools(execute: ScriptToolExecutor, locale: AgentLocale, autoStoryboard = false): Record<ScriptToolName, Tool> {
  const stageReferenceAssetId = z.string().min(1).max(100).nullable().optional().describe(pick({
    'zh-CN': '绑定当前剧目已有的 3D 单帧截图。使用 export_camera_studio_still 回执里的 production.assetId，或通过 list_assets 确认图片 ID。传 null 解除绑定。独立于成图。',
    en: 'Bind an existing single-frame 3D still from this drama. Use production.assetId from export_camera_studio_still or verify the image ID with list_assets. Pass null to clear the binding. This is independent of the rendered image.',
  }, locale))
  function scriptTool<Input>(name: ScriptToolName, options: { description: string; inputSchema: z.ZodType<Input> }) {
    return tool<Input, unknown, any>({
      ...options,
      execute: (input) => execute(name, input),
    })
  }
  return {
    read_script: scriptTool('read_script', {
      description: desc('read_script', locale),
      inputSchema: z.object({
        episodeId: z.string().optional().describe(pick({
          'zh-CN': '指定单集;缺省读取全部剧集',
          en: 'Read only this episode; omit to read all episodes.',
        }, locale)),
        sceneId: z.string().optional().describe(pick({
          'zh-CN': '只读取指定场次，可使用互动影游节点绑定的 sceneId。',
          en: 'Read just this scene, including a sceneId linked to an interactive film node.',
        }, locale)),
      }),
    }),

    create_episode: scriptTool('create_episode', {
      description: desc('create_episode', locale),
      inputSchema: z.object({ title: z.string().trim().min(1) }),
    }),

    update_episode: scriptTool('update_episode', {
      description: desc('update_episode', locale),
      inputSchema: z.object({
        episodeId: z.string().min(1),
        title: z.string().trim().min(1),
      }),
    }),

    delete_episode: scriptTool('delete_episode', {
      description: desc('delete_episode', locale),
      inputSchema: z.object({ episodeId: z.string().min(1) }),
    }),

    read_episode_outlines: scriptTool('read_episode_outlines', {
      description: desc('read_episode_outlines', locale),
      inputSchema: z.object({
        episodeId: z.string().optional().describe(pick({
          'zh-CN': '指定单集;缺省读取全部剧集',
          en: 'Read only this episode; omit to read all episodes.',
        }, locale)),
      }),
    }),

    update_episode_outline: scriptTool('update_episode_outline', {
      description: desc('update_episode_outline', locale),
      inputSchema: z.object({
        episodeId: z.string().min(1),
        synopsis: z.string().max(100_000).describe(pick({
          'zh-CN': '完整的新梗概，支持 Markdown；空字符串表示清空内容',
          en: 'Full replacement synopsis, Markdown supported; an empty string clears it.',
        }, locale)),
        durationMinutes: z.number().int().min(0).max(24 * 60).nullable().optional().describe(pick({
          'zh-CN': '本集时长(分钟)；省略时保留原时长，null 表示未设置',
          en: 'Episode duration in minutes; omit to keep the current duration, or use null to clear it.',
        }, locale)),
      }),
    }),

    delete_episode_outline: scriptTool('delete_episode_outline', {
      description: desc('delete_episode_outline', locale),
      inputSchema: z.object({ episodeId: z.string().min(1) }),
    }),

    create_scene: scriptTool('create_scene', {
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
        set: z.string().optional().describe(pick({
          'zh-CN': '布景名;不存在则自动创建布景并关联',
          en: 'Set name; an unknown name is created and linked automatically.',
        }, locale)),
      }),
    }),

    append_blocks: scriptTool('append_blocks', {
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
                  'zh-CN': '角色名;不存在则自动创建角色并关联',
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

    update_block: scriptTool('update_block', {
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

    update_block_range: scriptTool('update_block_range', {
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

    delete_block: scriptTool('delete_block', {
      description: desc('delete_block', locale),
      inputSchema: z.object({
        blockId: z.string().describe(pick({
          'zh-CN': 'read_script 返回的目标正文块 id',
          en: 'Target block id from read_script.',
        }, locale)),
      }),
    }),

    create_character_cue: scriptTool('create_character_cue', {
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
            'zh-CN': '角色卡颜色(预设色名);省略时自动随机分配一个未占用的颜色',
            en: 'Character card color (preset color name); a free color is assigned automatically when omitted.',
          }, locale)),
      }),
    }),

    set_scene_omitted: scriptTool('set_scene_omitted', {
      description: desc('set_scene_omitted', locale),
      inputSchema: z.object({
        sceneId: z.string(),
        omitted: z.boolean(),
      }),
    }),

    move_block: scriptTool('move_block', {
      description: desc('move_block', locale),
      inputSchema: z.object({
        blockId: z.string(),
        fromSceneId: z.string(),
        toSceneId: z.string(),
        afterBlockId: z.string().optional(),
      }),
    }),

    get_shots_by_scene: scriptTool('get_shots_by_scene', {
      description: desc('get_shots_by_scene', locale),
      inputSchema: z.object({ sceneId: z.string() }),
    }),

    move_storyboard_shot: scriptTool('move_storyboard_shot', {
      description: desc('move_storyboard_shot', locale),
      inputSchema: z.object({
        shotId: z.string().min(1),
        targetShotId: z.string().min(1),
        edge: z.enum(['before', 'after']),
      }).strict(),
    }),

    create_storyboard_shots: scriptTool('create_storyboard_shots', {
      description:
        desc('create_storyboard_shots', locale) + pick(STORYBOARD_PEOPLE_POLICY, locale),
      inputSchema: z.object({
        episodeId: z.string(),
        sceneId: z.string(),
        shots: z.array(z.object({
          ...(autoStoryboard && {
            continuity: z.string().trim().min(1).describe(pick({
              'zh-CN': '场记短注。首镜按场内地标定主光、各人位置和朝向，推得实际受光侧；后镜记录承接上镜的位置、姿态、受光侧及变化的依据。用场内方位。漫射光、空镜按实际情况记。',
              en: 'A brief continuity note. Establish the source, blocking, facing and lit sides relative to a fixed landmark in the first shot. For each cut record the positions, poses and lit sides carried forward, and what motivates any change. Account for diffuse light or an empty set as appropriate.',
            }, locale)),
            lightPath: z.object({
              litSurface: z.string().trim().min(1).describe(pick({
                'zh-CN': '按场内位置，从实际光源看，光到达主体哪一面；漫射光或遮挡按实记录。',
                en: 'From the source, which surface receives light? Account for diffuse light and occlusion.',
              }, locale)),
              visibleSurface: z.string().trim().min(1).describe(pick({
                'zh-CN': '按机位和拍摄方向，实际看见主体哪一面？描述只写入镜的受光效果。',
                en: 'Give the camera position, view direction and visible surface. Describe only lighting visible in frame.',
              }, locale)),
              reflections: z.array(z.string().trim().min(1)).describe(pick({
                'zh-CN': '每个眼神光、水面反光或反射补光各记一条实际路径：光源、反射面、到镜头或被照面的方向。无则填 []。依据不足就删去对应亮点。',
                en: 'For each catchlight, water reflection or bounced fill, trace the source, reflecting surface and path to the lens or receiving surface. Use [] when absent. Omit unsupported highlights.',
              }, locale)),
            }),
          }),
          description: z.string().min(1).describe(pick(SCENE_SHOT_DESCRIPTION, locale)),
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

    get_production_rolls_by_scene: scriptTool('get_production_rolls_by_scene', {
      description: desc('get_production_rolls_by_scene', locale),
      inputSchema: z.object({ sceneId: z.string(), rollId: z.string().min(1).optional() }),
    }),

    create_production_roll: scriptTool('create_production_roll', {
      description: desc('create_production_roll', locale),
      inputSchema: z.object({
        sceneId: z.string().min(1),
        name: z.string().trim().min(1).optional(),
        placement: z.object({
          targetRollId: z.string().min(1),
          edge: z.enum(['before', 'after']),
        }).strict().optional(),
      }).strict(),
    }),

    create_production_shots: scriptTool('create_production_shots', {
      description:
        desc('create_production_shots', locale) + pick(STORYBOARD_PEOPLE_POLICY, locale),
      inputSchema: z.object({
        rollId: z.string().describe(pick({
          'zh-CN': '目标制片胶片 ID',
          en: 'Target production roll ID.',
        }, locale)),
        shots: z.array(z.object({
          description: z.string().min(1).describe(pick(PRODUCTION_SHOT_DESCRIPTION, locale)),
          durationMs: z.number().int().min(1000).max(ROLL_MAX_SEC * 1000).multipleOf(1000).describe(pick({
            'zh-CN': `本镜时长(毫秒)，必须是整秒(1000–${ROLL_MAX_SEC * 1000})`,
            en: `Shot duration in milliseconds; whole seconds only (1000–${ROLL_MAX_SEC * 1000}).`,
          }, locale)),
        })).min(1).max(12),
      }),
    }),

    move_production_shot: scriptTool('move_production_shot', {
      description: desc('move_production_shot', locale),
      inputSchema: z.object({
        shotId: z.string().min(1),
        targetShotId: z.string().min(1),
        edge: z.enum(['before', 'after']),
        rollId: z.string().min(1).optional(),
      }).strict(),
    }),

    import_production_sketches: scriptTool('import_production_sketches', {
      description: desc('import_production_sketches', locale),
      inputSchema: z.object({
        rollId: z.string().min(1),
        sketches: z.array(z.object({
          sourceShotId: z.string().min(1),
          productionShotId: z.string().min(1).optional(),
          confirmedImageRevision: z.string().min(1).optional().describe(pick({
            'zh-CN': '仅在实际替换已有图片时使用：用户确认后，传入上一次回执 replacement.imageRevision',
            en: 'Only when replacing an existing image: after the user confirms, pass replacement.imageRevision from the previous result.',
          }, locale)),
        }).strict()).min(1).max(MAX_PRODUCTION_SHOTS_PER_ROLL),
      }).strict(),
    }),

    update_production_shot: scriptTool('update_production_shot', {
      description:
        desc('update_production_shot', locale) + pick(STORYBOARD_PEOPLE_POLICY, locale),
      inputSchema: z.object({
        rollId: z.string().optional().describe(pick({
          'zh-CN': '可选。制片胶片 ID；省略时按 pshot_ 分镜自身的 rollId 定位',
          en: 'Optional production roll ID; omit to resolve the owning roll from the pshot_ shot.',
        }, locale)),
        shotId: z.string().describe(pick({
          'zh-CN': '制片分镜 ID，以 pshot_ 开头',
          en: 'Production shot ID, starting with pshot_.',
        }, locale)),
        description: z.string().min(1).optional().describe(pick(PRODUCTION_SHOT_DESCRIPTION, locale)),
        stageReferenceAssetId,
        openingImageSource: z.enum(['rendered', 'stage']).optional().describe(pick({
          'zh-CN': '设置拍摄起幅来源。rendered 使用成图，stage 使用已绑定的 3D 截图。',
          en: 'Select the opening frame for video generation: rendered uses the rendered image and stage uses the bound 3D still.',
        }, locale)),
        imageAssetId: z.string().min(1).optional().describe(pick({
          'zh-CN': '可选。已有图片资产 ID；替换已有图片时必须先取得用户确认',
          en: 'Optional existing image asset ID. Replacing an existing image requires user confirmation first.',
        }, locale)),
        confirmedImageRevision: z.string().min(1).optional().describe(pick({
          'zh-CN': '替换已有图片时，用户确认后传入上一次回执 replacements[].imageRevision',
          en: 'When replacing an existing image, pass replacements[].imageRevision from the previous result after user approval.',
        }, locale)),
      }),
    }),

    delete_production_shot: scriptTool('delete_production_shot', {
      description: desc('delete_production_shot', locale),
      inputSchema: z.object({ rollId: z.string(), shotId: z.string() }),
    }),

    update_storyboard_shot: scriptTool('update_storyboard_shot', {
      description:
        desc('update_storyboard_shot', locale) + pick(STORYBOARD_PEOPLE_POLICY, locale),
      inputSchema: z.object({
        shotId: z.string().describe(pick({
          'zh-CN': '场次分镜 ID，以 shot_ 开头；制片分镜请优先用 update_production_shot',
          en: 'Scene shot ID, starting with shot_. Prefer update_production_shot for pshot_ IDs.',
        }, locale)),
        description: z.string().min(1).optional().describe(pick(SCENE_SHOT_DESCRIPTION, locale)),
        stageReferenceAssetId,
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

    delete_storyboard_shot: scriptTool('delete_storyboard_shot', {
      description: desc('delete_storyboard_shot', locale),
      inputSchema: z.object({ shotId: z.string() }),
    }),

    delete_storyboard_shots: scriptTool('delete_storyboard_shots', {
      description: desc('delete_storyboard_shots', locale),
      inputSchema: z.object({ sceneId: z.string() }),
    }),
  }
}
