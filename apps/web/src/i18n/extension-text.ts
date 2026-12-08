import type { AgentPluginLocalizations, AgentPluginView } from '../../../desktop/src/agent-plugins-protocol.js'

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

export function extensionText(extension: AgentPluginView, language: string) {
  const text = extension.localizations ?? (Object.hasOwn(legacyText, extension.id) ? legacyText[extension.id] : undefined)
  const english = text?.en
  const preferred = language === 'zh-CN' ? text?.['zh-CN'] : english
  return {
    name: preferred?.name ?? english?.name ?? extension.id,
    description: preferred?.description ?? english?.description ?? extension.description,
  }
}
