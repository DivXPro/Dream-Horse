import { Loader2, Wrench } from 'lucide-react'
import { cn } from '@/lib/utils'

/** AI SDK tool part: `type` is `tool-<name>`. */
export type ToolPart = {
  type: string
  toolCallId: string
  state: 'input-streaming' | 'input-available' | 'output-available' | 'output-error'
  input?: unknown
  output?: unknown
  errorText?: string
}

/** Friendly 中文 names for tool cards. */
const TOOL_LABELS: Record<string, string> = {
  list_characters: '查询人物',
  get_character: '查看人物',
  upsert_character: '保存人物',
  delete_character: '删除人物',
  list_locations: '查询场地',
  upsert_location: '保存场地',
  delete_location: '删除场地',
  list_props: '查询道具',
  get_prop: '查看道具',
  upsert_prop: '保存道具',
  delete_prop: '删除道具',
  list_assets: '查询资产',
  list_image_providers: '查询生图能力',
  generate_character_image: '生成角色形象',
  generate_location_image: '生成场地图片',
  generate_prop_image: '生成道具图片',
  generate_storyboard_image: '生成分镜画面',
  list_video_providers: '查询视频能力',
  create_video_job: '发起视频任务',
  get_job_status: '查询任务进度',
  get_preferences: '读取偏好',
  set_preference: '写入偏好',
  read_script: '读取剧本',
  create_scene: '创建场景',
  create_character_cue: '创建人物台词',
  set_scene_status: '更新场景状态',
  get_scene_deletion_impact: '查询删除影响',
  delete_scene: '删除场次',
  move_block: '移动剧本块',
  get_shots_by_scene: '查看分镜',
  create_storyboard_shots: '写入分镜',
  update_storyboard_shot: '更新分镜',
  delete_storyboard_shot: '删除分镜',
  delete_storyboard_shots: '清空分镜',
}

function toolNameOf(type: string): string {
  return type.startsWith('tool-') ? type.slice('tool-'.length) : type
}

function summarize(output: unknown): string {
  if (output == null) return '完成'
  if (typeof output === 'object') {
    const o = output as Record<string, unknown>
    if (Array.isArray(o['characters'])) return `共 ${o['characters'].length} 个人物${o['characters'][0] ? `:${(o['characters'][0] as { name?: string }).name ?? ''} 等` : ''}`
    if (Array.isArray(o['locations'])) return `共 ${o['locations'].length} 个场地`
    if (Array.isArray(o['props'])) return `共 ${o['props'].length} 个道具`
    if (Array.isArray(o['assets'])) return `共 ${o['assets'].length} 个资产`
    if (Array.isArray(o['preferences'])) return `已读取 ${o['preferences'].length} 条偏好`
    if (typeof o['jobId'] === 'string') return `任务已提交:${o['jobId']}${typeof o['status'] === 'string' ? `(${o['status']})` : ''}`
    if (o['found'] === true) return `任务状态:${typeof o['status'] === 'string' ? o['status'] : '已找到'}`
    if (o['found'] === false) return '未找到该任务'
    if (Array.isArray(o['shotIds'])) return `已写入 ${o['shotIds'].length} 个分镜`
    if (
      typeof o['sceneId'] === 'string' &&
      typeof o['shots'] === 'number' &&
      typeof o['productionShots'] === 'number' &&
      typeof o['productionRolls'] === 'number'
    ) {
      return `分镜 ${o['shots']} / 制片镜头 ${o['productionShots']} / 胶卷 ${o['productionRolls']}`
    }
    if (o['deleted'] === true) return '已删除'
    if (o['deleted'] === false) return '未找到,未删除'
    // 单个实体(人物/场地/道具/偏好条目等):尽量带出名称,否则只确认完成——
    // 刻意不展示原始 JSON,工具返回数据面向模型而非用户。
    const entity = o['character'] ?? o['location'] ?? o['prop']
    if (entity && typeof entity === 'object') {
      const name = (entity as { name?: string }).name
      if (typeof name === 'string' && name) return `已保存:${name}`
    }
    if (typeof o['key'] === 'string') return `已写入 ${o['key']}`
  }
  return '完成'
}

export function ToolCard({ part }: { part: ToolPart }) {
  const name = toolNameOf(part.type)
  const label = TOOL_LABELS[name] ?? name
  const running = part.state === 'input-streaming' || part.state === 'input-available'
  const failed = part.state === 'output-error'
  return (
    <div
      className={cn(
        'my-1 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs',
        failed ? 'border-destructive/50 bg-destructive/10 text-destructive' : 'border-border bg-muted/50 text-muted-foreground',
      )}
    >
      {running ? <Loader2 className="mt-0.5 size-3.5 animate-spin" /> : <Wrench className="mt-0.5 size-3.5" />}
      <div className="min-w-0">
        <span className="font-medium text-foreground">{label}</span>
        {running && <span className="ml-2">执行中…</span>}
        {part.state === 'output-available' && <div className="mt-0.5 break-words">{summarize(part.output)}</div>}
        {failed && <div className="mt-0.5 break-words">{part.errorText}</div>}
      </div>
    </div>
  )
}
