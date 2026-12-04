import { useTranslation } from '../i18n/index.js'

const english = {
  source: 'Video source',
  choose: 'Choose video',
  replace: 'Change video',
  reset: 'Use automatic video',
  selected: 'Selected video',
  selectedTake: 'Selected production take',
  automatic: 'Automatic production video',
  legacy: 'Legacy video',
  emptyHint: 'Choose from project production or media sets',
  project: 'Project production',
  library: 'Media sets',
  preview: 'Video preview',
  previewFailed: 'This video could not be previewed.',
  description: 'Preview a video before using it for this node.',
  search: 'Search videos',
  noMatches: 'No matching videos.',
  emptyProject: 'This project has no production videos yet.',
  emptyLibrary: 'There are no videos in media sets.',
  projectLoading: 'Loading production takes…',
  projectError: 'Could not load generated takes.',
  loading: 'Loading media set videos…',
  error: 'Could not load media set videos.',
  retry: 'Retry',
  cancel: 'Cancel',
  confirm: 'Use this video',
  roll: (number: number) => `Roll ${number}`,
}

const chinese: typeof english = {
  source: '视频来源',
  choose: '选择视频',
  replace: '更换视频',
  reset: '恢复自动选片',
  selected: '已选择视频',
  selectedTake: '已选定成片',
  automatic: '自动使用制片视频',
  legacy: '旧版手动视频',
  emptyHint: '从本项目制片或媒体集选择',
  project: '本项目制片',
  library: '媒体集',
  preview: '视频预览',
  previewFailed: '无法预览此视频。',
  description: '预览视频后，可将其用于此节点。',
  search: '搜索视频',
  noMatches: '没有匹配的视频。',
  emptyProject: '此项目暂无制片视频。',
  emptyLibrary: '媒体集中暂无视频。',
  projectLoading: '正在加载制片成片…',
  projectError: '无法加载生成的成片。',
  loading: '正在加载媒体集视频…',
  error: '无法加载媒体集视频。',
  retry: '重试',
  cancel: '取消',
  confirm: '使用此视频',
  roll: (number) => `胶卷 ${number}`,
}

export function useInteractiveVideoLabels() {
  const { i18n } = useTranslation()
  return i18n.resolvedLanguage?.startsWith('zh') ? chinese : english
}
