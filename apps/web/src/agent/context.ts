import type { EpisodeId } from '@dreamloom/script-core'
import type { AppRoute } from '../router.js'
import type { AppRuntime } from '../runtime.js'

/**
 * 用户当前操作状态,作为背景提示随每次 chat 请求提交(服务端拼进 system
 * prompt 的「用户当前状态」节)。Agent 由此知道用户正在编辑哪个剧本/
 * 场景、或正在人物/场地/制片视图做什么,不必反复询问「哪一集」。
 *
 * 纯函数:由 PiChat 在每次渲染时根据路由 + WorkspaceSession 计算。
 */

const VIEW_LABELS: Record<AppRoute['name'], string> = {
  home: '首页',
  scripts: '剧本目录',
  media: '媒体集',
  settings: '设置',
  stageGlobal: '全局 3D 场景库',
  stageWorkspace: '3D 场景',
  stageEditor: '3D 场景编辑器',
  script: '写作',
  storyboard: '分镜',
  characters: '人物',
  locations: '场地',
  props: '道具',
  worldview: '世界观',
  production: '制片',
}

const STORYBOARD_TAB_LABELS: Record<string, string> = {
  board: '看板',
  canvas: '画布',
  table: '表格',
}

function sceneHeadingText(runtime: AppRuntime, episodeId: string, sceneId: string): string | undefined {
  for (const node of runtime.session.getEpisodeBlocks(episodeId as EpisodeId)) {
    if (node.type === 'sceneHeading' && node.sceneId === sceneId) return node.text
  }
  return undefined
}

/** 无剧集上下文时的兜底文案,保证 agent 拿到的上下文永远可读。 */
const FALLBACK: Record<AppRoute['name'], string> = {
  home: '用户正在首页',
  scripts: '用户正在浏览剧本目录',
  media: '用户正在浏览媒体集',
  settings: '用户正在设置 API 服务配置',
  stageGlobal: '用户正在浏览全局 3D 场景库',
  stageWorkspace: '用户正在浏览工作区 3D 场景',
  stageEditor: '用户正在编辑 3D 场景',
  script: '用户正在「写作」视图,尚未选择剧集',
  storyboard: '用户正在「分镜」视图,尚未选择剧集',
  characters: '用户正在「人物」视图浏览人物库(可维护人物、关系与形象)',
  locations: '用户正在「场地」视图浏览场地库(可维护场地与场景图)',
  props: '用户正在「道具」视图浏览道具库(可维护道具与道具图)',
  worldview: '用户正在「世界观」视图维护世界观设定(可读取、修改条目)',
  production: '用户正在「制片」视图',
}

export function buildAgentContext(runtime: AppRuntime, route: AppRoute): string {
  const view = VIEW_LABELS[route.name]
  const episodeId =
    route.name === 'script' || route.name === 'storyboard' || route.name === 'production'
      ? route.episodeId
      : undefined

  if (!episodeId) return FALLBACK[route.name]

  const title = runtime.session.getEpisodeTitle(episodeId as EpisodeId) ?? episodeId
  const segments: string[] = [`用户正在「${view}」视图`]

  if (route.name === 'script') {
    segments.push(`编辑剧本《${title}》`)
    if (route.sceneId) {
      const heading = sceneHeadingText(runtime, episodeId, route.sceneId)
      segments.push(heading ? `光标定位在场景「${heading}」` : `光标定位在场景 ${route.sceneId}`)
    }
    if (route.view === 'paged') segments.push('分页模式')
  } else if (route.name === 'storyboard') {
    const tab = STORYBOARD_TAB_LABELS[route.tab ?? 'board'] ?? '看板'
    segments.push(`处理剧集《${title}》的${tab}分镜`)
    if (route.tab === 'canvas' && route.sceneId) {
      const heading = sceneHeadingText(runtime, episodeId, route.sceneId)
      if (heading) segments.push(`当前场景「${heading}」`)
    }
  } else {
    segments.push(`处理剧集《${title}》`)
  }
  return segments.join(',')
}
