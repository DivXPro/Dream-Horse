import type { AgentPluginLocalizations, AgentPluginView } from '../../../desktop/src/agent-plugins-protocol.js'

type ExamplePrompts = Partial<Record<'en' | 'zh-CN', string[]>>

// Released catalogs and installed packages may only carry an ID and an untagged description.
const legacyText: Record<string, AgentPluginLocalizations> = {
  forma: {
    en: {
      name: 'Forma',
      description: 'Create original static 3D models for Camera Studio with Forma-Pipe. Installation downloads and verifies the Forma runtime.',
    },
    'zh-CN': {
      name: 'Forma 建模',
      description: '使用 Forma-Pipe 为 3D 摄影棚制作原创静态模型。安装时下载并校验 Forma 运行时。',
    },
  },
  screenwriting: {
    en: { name: 'Screenwriting', description: 'Develop stories and episode outlines, draft scenes, and refine action and dialogue.' },
    'zh-CN': { name: '剧本创作', description: '构思故事和分集大纲，撰写场次，打磨动作和对白。' },
  },
  'storyboard-craft': {
    en: { name: 'Storyboarding', description: 'Plan and review storyboards through story beats, composition, camera movement, lighting, and continuity.' },
    'zh-CN': { name: '影视分镜', description: '根据叙事节拍、构图、运镜、光影和连贯性设计与评审分镜。' },
  },
  'production-shot-craft': {
    en: { name: 'Production Shot Design', description: 'Design production shots and plan performance, sound, and timing around dialogue and action.' },
    'zh-CN': { name: '制片镜头设计', description: '设计制片镜头，安排表演、声音以及对白和动作的时长。' },
  },
  'character-design': {
    en: { name: 'Character Design', description: 'Translate the story setting into distinct, recognizable character looks and costumes.' },
    'zh-CN': { name: '角色形象设计', description: '结合故事的时代和地域，为角色设计具辨识度的外貌和造型。' },
  },
  'interactive-story-design': {
    en: { name: 'Interactive Story Design', description: 'Design meaningful choices, branches, convergences, and endings for interactive films.' },
    'zh-CN': { name: '互动叙事设计', description: '为互动影片设计选择、分支、汇合和结局，并检查不同路径的剧情连贯性。' },
  },
  'prop-selection': {
    en: { name: 'Prop Selection', description: 'Break down a script into props and define their appearance and continuity across shots.' },
    'zh-CN': { name: '道具拆解', description: '从剧本拆解道具，区分表演道具与布景陈设，并保持道具外观在镜头间一致。' },
  },
  'video-prompt-writing': {
    en: { name: 'Video Prompt Writing', description: 'Turn scripts and shot timelines into video prompts for action, framing, light, movement, and references.' },
    'zh-CN': { name: '视频提示词写作', description: '根据剧本和镜头时间轴组织视频提示词中的动作、构图、光线、运镜和参考素材。' },
  },
}

const examplePrompts: Record<string, ExamplePrompts> = {
  forma: {
    en: [
      'Model a modular air vent for a rain-soaked alley',
      'Build a low-poly street lamp with a curved arm',
      'Create a sci-fi control console with three large switches',
    ],
    'zh-CN': [
      '为雨夜小巷制作一个可重复摆放的通风口模型',
      '制作一盏带弯曲灯臂的低多边形街灯',
      '制作一台带三个大开关的科幻控制台',
    ],
  },
  screenwriting: {
    en: [
      'Outline a three-act arc for a 12-episode mystery',
      'Rewrite this scene with sharper subtext and shorter dialogue',
      'Turn this premise into a logline, synopsis, and pilot beat sheet',
    ],
    'zh-CN': [
      '为一部 12 集悬疑剧梳理三幕结构',
      '重写这场戏，让潜台词更锋利、对白更短',
      '把这个设定写成一句话梗概、故事梗概和首集节拍表',
    ],
  },
  'storyboard-craft': {
    en: [
      'Break this scene into 8 storyboard beats with camera notes',
      'Suggest coverage for a tense two-person conversation',
      'Check continuity across this chase sequence',
    ],
    'zh-CN': [
      '把这场戏拆成 8 个分镜节拍并标注运镜',
      '为一场紧张的双人对白设计镜头覆盖',
      '检查这段追车戏在镜头间是否连贯',
    ],
  },
  'production-shot-craft': {
    en: [
      'Design a production shot list for a rainy rooftop reveal',
      'Plan performance and sound for this dialogue scene',
      'Estimate timing for a 90-second action beat',
    ],
    'zh-CN': [
      '为雨夜天台揭晓设计制片镜头清单',
      '为这场对白戏安排表演和声音',
      '估算 90 秒动作段落的时长',
    ],
  },
  'character-design': {
    en: [
      'Design a weary detective with a recognizable silhouette',
      'Translate this backstory into a costume and color palette',
      'Create a cast sheet that keeps faces distinct in wide shots',
    ],
    'zh-CN': [
      '为疲惫的侦探设计有辨识度的轮廓',
      '把这段前史转化成服装和色彩方案',
      '做一张在远景中也能区分面孔的角色表',
    ],
  },
  'interactive-story-design': {
    en: [
      'Design three meaningful branches for this choice point',
      'Map how these routes converge in the finale',
      'Check that every ending is earned by earlier choices',
    ],
    'zh-CN': [
      '为这个选择点设计三个有意义的分支',
      '梳理这些路线如何在结局汇合',
      '检查每个结局是否都由前面的选择铺垫',
    ],
  },
  'prop-selection': {
    en: [
      'Break this script into hero props and set dressing',
      'Define continuity rules for the missing letter',
      'Suggest practical alternatives for this impossible prop',
    ],
    'zh-CN': [
      '把剧本拆成表演道具和布景陈设',
      '为那封失踪的信定义连贯性规则',
      '为这个难以实现的道具建议可执行替代方案',
    ],
  },
  'video-prompt-writing': {
    en: [
      'Turn this shot list into video prompts with camera language',
      'Write a prompt for a slow push-in at golden hour',
      'Adapt these prompts for a vertical 9:16 version',
    ],
    'zh-CN': [
      '把这份镜头表写成带运镜语言的视频提示词',
      '为黄金时刻的缓慢推镜写一段提示词',
      '把这些提示词改编成 9:16 竖屏版本',
    ],
  },
}

function titleCase(id: string) {
  return id.split('-').map((part) => part ? `${part[0]!.toUpperCase()}${part.slice(1)}` : part).join(' ')
}

/** Display name for a skill id, reusing the plugin translations when available. */
export function extensionName(id: string, language: string) {
  const text = Object.hasOwn(legacyText, id) ? legacyText[id] : undefined
  if (!text) return titleCase(id)
  const english = text.en
  const preferred = language === 'zh-CN' ? text['zh-CN'] : english
  return preferred?.name ?? english?.name ?? titleCase(id)
}

export function extensionExamples(id: string, language: string) {
  const text = Object.hasOwn(examplePrompts, id) ? examplePrompts[id] : undefined
  const preferred = language === 'zh-CN' ? text?.['zh-CN'] : text?.en
  return preferred ?? text?.en
}

export function extensionText(extension: AgentPluginView, language: string) {
  const text = extension.localizations ?? (Object.hasOwn(legacyText, extension.id) ? legacyText[extension.id] : undefined)
  const english = text?.en
  const preferred = language === 'zh-CN' ? text?.['zh-CN'] : english
  return {
    name: preferred?.name ?? english?.name ?? extension.id,
    description: preferred?.description ?? english?.description ?? extension.description,
  }
}
