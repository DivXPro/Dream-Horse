import type { EpisodeId } from '@dreamloom/script-core'
import type { AppLanguage } from '../i18n/index.js'
import type { AppRoute } from '../router.js'
import type { AppRuntime } from '../runtime.js'

/**
 * 用户当前操作状态,作为背景提示随每次 chat 请求提交(服务端拼进 system
 * prompt 的「用户当前状态」节)。Agent 由此知道用户正在编辑哪个剧目/
 * 场景、或正在角色/布景/制片视图做什么,不必反复询问「哪一集」。
 *
 * 纯函数:由 PiChat 在每次渲染时根据路由 + DramaSession + 当前 UI 语言计算。
 * 输出语言跟随 UI 语言:服务端 prompt 已按请求 locale 本地化,上下文必须
 * 同语言,否则 agent 读到中英混杂的状态描述。剧集标题、场景头等用户内容
 * 原样嵌入,永不翻译。
 */

interface AgentContextText {
  view: Record<AppRoute['name'], string>
  storyboardTab: Record<string, string>
  fallback: Record<AppRoute['name'], string>
}

const ZH_TEXT: AgentContextText = {
  view: {
    home: '首页',
    dramas: '剧目目录',
    media: '媒体集',
    canvas: '无限画布',
    interactionWorkshop: '交互工坊',
    settings: '设置',
    customize: '自定义',
    stageGlobal: '全局 3D 场景库',
    stageDrama: '3D 场景',
    stageEditor: '3D 场景编辑器',
    start: '创作起点',
    outline: '分集大纲',
    blueprint: '全片蓝图',
    script: '编剧',
    storyboard: '分镜',
    characters: '角色',
    sets: '布景',
    props: '道具',
    worldbuilding: '世界观',
    production: '制片',
  },
  storyboardTab: {
    board: '看板',
    canvas: '画布',
    table: '表格',
  },
  // 无剧集上下文时的兜底文案,保证 agent 拿到的上下文永远可读。
  fallback: {
    home: '用户正在首页',
    dramas: '用户正在浏览剧目目录',
    media: '用户正在浏览媒体集',
    canvas: '用户正在编辑无限画布',
    interactionWorkshop: '用户正在浏览交互工坊',
    settings: '用户正在设置 API 服务配置',
    customize: '用户正在自定义插件和技能',
    stageGlobal: '用户正在浏览全局 3D 场景库',
    stageDrama: '用户正在浏览剧目 3D 场景',
    stageEditor: '用户正在编辑 3D 场景',
    start: '用户正在创作起点页选择编剧入口',
    outline: '用户正在「分集大纲」视图,尚未选择剧集',
    blueprint: '用户正在「全片蓝图」视图',
    script: '用户正在「编剧」视图,尚未选择剧集',
    storyboard: '用户正在「分镜」视图,尚未选择剧集',
    characters: '用户正在「角色」视图浏览角色库(可维护角色、关系与形象)',
    sets: '用户正在「布景」视图浏览布景库(可维护布景与布景图)',
    props: '用户正在「道具」视图浏览道具库(可维护道具与道具图)',
    worldbuilding: '用户正在「世界观」视图维护世界观设定(可读取、修改条目)',
    production: '用户正在「制片」视图',
  },
}

const EN_TEXT: AgentContextText = {
  view: {
    home: 'Home',
    dramas: 'Dramas',
    media: 'Media',
    canvas: 'Infinite canvas',
    interactionWorkshop: 'Interaction Workshop',
    settings: 'Settings',
    customize: 'Customize',
    stageGlobal: 'Global 3D Stages',
    stageDrama: '3D Stages',
    stageEditor: '3D Stage Editor',
    start: 'Creation start',
    outline: 'Episode outline',
    blueprint: 'Film blueprint',
    script: 'Writing',
    storyboard: 'Storyboard',
    characters: 'Characters',
    sets: 'Sets',
    props: 'Props',
    worldbuilding: 'Worldbuilding',
    production: 'Production',
  },
  storyboardTab: {
    board: 'board',
    canvas: 'canvas',
    table: 'table',
  },
  // 无剧集上下文时的兜底文案,保证 agent 拿到的上下文永远可读。
  fallback: {
    home: 'User is on the home screen',
    dramas: 'User is browsing the drama library',
    media: 'User is browsing the media library',
    canvas: 'User is editing the infinite canvas',
    interactionWorkshop: 'User is browsing the interaction workshop',
    settings: 'User is configuring the API service settings',
    customize: 'User is managing plugins and skills',
    stageGlobal: 'User is browsing the global 3D stage library',
    stageDrama: "User is browsing the drama's 3D stages",
    stageEditor: 'User is editing a 3D stage',
    start: 'User is choosing a starting point on the creation start screen',
    outline: 'User is in the "Episode outline" view, no episode selected yet',
    blueprint: 'User is in the "Film blueprint" view',
    script: 'User is in the "Writing" view, no episode selected yet',
    storyboard: 'User is in the "Storyboard" view, no episode selected yet',
    characters:
      'User is in the "Characters" view browsing the character library (maintain characters, relationships, and appearances)',
    sets:
      'User is in the "Sets" view browsing the set library (maintain sets and scene images)',
    props: 'User is in the "Props" view browsing the prop library (maintain props and prop images)',
    worldbuilding: 'User is in the "Worldbuilding" view maintaining worldbuilding entries (readable and editable)',
    production: 'User is in the "Production" view',
  },
}

function sceneHeadingText(runtime: AppRuntime, episodeId: string, sceneId: string): string | undefined {
  for (const node of runtime.session.getEpisodeBlocks(episodeId as EpisodeId)) {
    if (node.type === 'sceneHeading' && node.sceneId === sceneId) return node.text
  }
  return undefined
}

/**
 * State description injected into each chat request. Only Chinese and English
 * copy exist: every other UI language (ja/ru) gets the English description —
 * the server persona already instructs the agent to answer in the UI language,
 * and the model reads English state notes reliably.
 */
export function buildAgentContext(runtime: AppRuntime, route: AppRoute, language: AppLanguage): string {
  const text = language === 'zh-CN' ? ZH_TEXT : EN_TEXT
  if (route.name === 'stageEditor' && route.productionOrigin) {
    const { episodeId, sceneId, rollId } = route.productionOrigin
    return `${text.fallback.stageEditor} (stageSceneId=${route.sceneId}, episodeId=${episodeId}, scriptSceneId=${sceneId}, rollId=${rollId})`
  }
  if (route.name === 'canvas') {
    const name = runtime.dramaName ?? runtime.dramaId
    return language === 'zh-CN'
      ? `${text.fallback.canvas}「${name}」(canvasId=${runtime.dramaId})`
      : `${text.fallback.canvas} "${name}" (canvasId=${runtime.dramaId})`
  }
  if (route.name === 'stageEditor' && route.canvasOrigin) {
    const name = runtime.dramaName ?? runtime.dramaId
    return language === 'zh-CN'
      ? `用户正在编辑无限画布「${name}」中的 3D 场景(sceneId=${route.sceneId}, canvasId=${runtime.dramaId})`
      : `User is editing a 3D scene in the infinite canvas "${name}" (sceneId=${route.sceneId}, canvasId=${runtime.dramaId})`
  }
  if (route.name === 'script' || route.name === 'storyboard' || route.name === 'outline') {
    const ref = route.name === 'outline' ? undefined : route.nodeRef
    if (runtime.medium === 'interactive' || ref) {
      const chinese = language === 'zh-CN'
      if (route.name === 'outline') {
        return chinese ? '用户正在编辑互动影游的全剧大纲' : 'User is editing the interactive film’s project outline'
      }
      const project = runtime.session.getInteractiveProject()
      const flow = project?.flows.find(({ id }) => id === (ref?.flowId ?? route.flowId)) ?? project?.flows[0]
      const node = ref && flow?.id === ref.flowId ? flow.nodes.find(({ id }) => id === ref.nodeId) : undefined
      const view = route.name === 'script' && !node ? (chinese ? '剧情流程' : 'Story flow')
        : text.view[route.name]
      const segments = [chinese ? `用户正在互动影游的「${view}」视图` : `User is in the interactive film's "${view}" view`]
      if (flow) segments.push(chinese ? `当前流程「${flow.name}」(flowId=${flow.id})` : `current flow "${flow.name}" (flowId=${flow.id})`)
      if (node) {
        const scope = node.jumpTarget
          ? `targetFlowId=${node.jumpTarget.flowId}, targetNodeId=${node.jumpTarget.nodeId}`
          : `sceneId=${node.sceneId}`
        segments.push(chinese
          ? `当前节点「${node.name}」(nodeId=${node.id}, ${scope})`
          : `current node "${node.name}" (nodeId=${node.id}, ${scope})`)
      }
      return segments.join(chinese ? '，' : ', ')
    }
  }
  const episodeId =
    route.name === 'script' ||
    route.name === 'storyboard' ||
    route.name === 'outline' ||
    route.name === 'production'
      ? route.episodeId
      : undefined

  if (!episodeId) return text.fallback[route.name]

  const title = runtime.session.getEpisodeTitle(episodeId as EpisodeId) ?? episodeId
  if (language !== 'zh-CN') return buildEnContext(runtime, route, episodeId, title)

  const view = text.view[route.name]
  const segments: string[] = [`用户正在「${view}」视图`]

  if (route.name === 'script') {
    segments.push(`编辑剧目《${title}》`)
    if (route.sceneId) {
      const heading = sceneHeadingText(runtime, episodeId, route.sceneId)
      segments.push(heading ? `光标定位在场景「${heading}」` : `光标定位在场景 ${route.sceneId}`)
    }
    if (route.view === 'paged') segments.push('分页模式')
  } else if (route.name === 'storyboard') {
    const tab = text.storyboardTab[route.tab ?? 'board'] ?? '看板'
    segments.push(`处理剧集《${title}》的${tab}分镜`)
    if (route.tab === 'canvas' && route.sceneId) {
      const heading = sceneHeadingText(runtime, episodeId, route.sceneId)
      if (heading) segments.push(`当前场景「${heading}」`)
    }
  } else if (route.name === 'outline') {
    segments.push(`撰写剧集《${title}》的剧情大纲`)
  } else if (route.name === 'production') {
    segments.push(`处理剧集《${title}》`)
    segments.push(`episodeId=${episodeId}`)
    if (route.sceneId) segments.push(`sceneId=${route.sceneId}`)
    if (route.rollId) segments.push(`rollId=${route.rollId}`)
  }
  return segments.join(',')
}

function buildEnContext(
  runtime: AppRuntime,
  route: AppRoute,
  episodeId: string,
  title: string,
): string {
  const view = EN_TEXT.view[route.name]
  const segments: string[] = [`User is in the "${view}" view`]

  if (route.name === 'script') {
    segments.push(`editing episode "${title}"`)
    if (route.sceneId) {
      const heading = sceneHeadingText(runtime, episodeId, route.sceneId)
      segments.push(heading ? `cursor in scene "${heading}"` : `cursor in scene ${route.sceneId}`)
    }
    if (route.view === 'paged') segments.push('paged mode')
  } else if (route.name === 'storyboard') {
    const tab = EN_TEXT.storyboardTab[route.tab ?? 'board'] ?? 'board'
    segments.push(`working on the ${tab} storyboard of episode "${title}"`)
    if (route.tab === 'canvas' && route.sceneId) {
      const heading = sceneHeadingText(runtime, episodeId, route.sceneId)
      if (heading) segments.push(`current scene "${heading}"`)
    }
  } else if (route.name === 'outline') {
    segments.push(`writing the story outline for episode "${title}"`)
  } else if (route.name === 'production') {
    segments.push(`working on episode "${title}"`)
    segments.push(`episodeId=${episodeId}`)
    if (route.sceneId) segments.push(`sceneId=${route.sceneId}`)
    if (route.rollId) segments.push(`rollId=${route.rollId}`)
  }
  return segments.join(', ')
}
