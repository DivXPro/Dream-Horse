import { Loader2, Wrench } from 'lucide-react'
import { IconSwap } from '@/components/ui/icon-swap'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/index.js'

/** AI SDK tool part: `type` is `tool-<name>`. */
export type ToolPart = {
  type: string
  toolCallId: string
  state: 'input-streaming' | 'input-available' | 'output-available' | 'output-error'
  input?: unknown
  output?: unknown
  errorText?: string
}

/** Friendly tool card names: tool name → i18n key(agent.tool.*)。 */
const TOOL_LABEL_KEYS: Record<string, string> = {
  list_characters: 'agent.tool.listCharacters',
  get_character: 'agent.tool.getCharacter',
  upsert_character: 'agent.tool.upsertCharacter',
  delete_character: 'agent.tool.deleteCharacter',
  list_locations: 'agent.tool.listLocations',
  upsert_location: 'agent.tool.upsertLocation',
  delete_location: 'agent.tool.deleteLocation',
  list_props: 'agent.tool.listProps',
  get_prop: 'agent.tool.getProp',
  upsert_prop: 'agent.tool.upsertProp',
  delete_prop: 'agent.tool.deleteProp',
  list_assets: 'agent.tool.listAssets',
  list_image_providers: 'agent.tool.listImageProviders',
  generate_character_image: 'agent.tool.generateCharacterImage',
  generate_location_image: 'agent.tool.generateLocationImage',
  generate_prop_image: 'agent.tool.generatePropImage',
  generate_storyboard_image: 'agent.tool.generateStoryboardImage',
  list_video_providers: 'agent.tool.listVideoProviders',
  create_video_job: 'agent.tool.createVideoJob',
  get_job_status: 'agent.tool.getJobStatus',
  get_preferences: 'agent.tool.getPreferences',
  set_preference: 'agent.tool.setPreference',
  read_script: 'agent.tool.readScript',
  create_scene: 'agent.tool.createScene',
  create_character_cue: 'agent.tool.createCharacterCue',
  set_scene_status: 'agent.tool.setSceneStatus',
  move_block: 'agent.tool.moveBlock',
  get_shots_by_scene: 'agent.tool.getShotsByScene',
  create_storyboard_shots: 'agent.tool.createStoryboardShots',
  update_storyboard_shot: 'agent.tool.updateStoryboardShot',
  delete_storyboard_shot: 'agent.tool.deleteStoryboardShot',
  delete_storyboard_shots: 'agent.tool.deleteStoryboardShots',
}

function toolNameOf(type: string): string {
  return type.startsWith('tool-') ? type.slice('tool-'.length) : type
}

/** 结果摘要不携带翻译后文本,只带 i18n key + 插值参数;渲染侧经 t() 展开。 */
type ToolSummary = { key: string; params?: Record<string, unknown> }

function summarize(output: unknown): ToolSummary {
  if (output == null) return { key: 'agent.toolSummary.done' }
  if (typeof output === 'object') {
    const o = output as Record<string, unknown>
    if (Array.isArray(o['characters'])) {
      const first = (o['characters'][0] as { name?: string } | undefined)?.name
      return first
        ? { key: 'agent.toolSummary.characterList', params: { count: o['characters'].length, firstName: first } }
        : { key: 'agent.toolSummary.characterCount', params: { count: o['characters'].length } }
    }
    if (Array.isArray(o['locations'])) return { key: 'agent.toolSummary.locations', params: { count: o['locations'].length } }
    if (Array.isArray(o['props'])) return { key: 'agent.toolSummary.props', params: { count: o['props'].length } }
    if (Array.isArray(o['assets'])) return { key: 'agent.toolSummary.assets', params: { count: o['assets'].length } }
    if (Array.isArray(o['preferences'])) return { key: 'agent.toolSummary.preferencesRead', params: { count: o['preferences'].length } }
    if (typeof o['jobId'] === 'string') {
      return typeof o['status'] === 'string'
        ? { key: 'agent.toolSummary.jobSubmittedWithStatus', params: { jobId: o['jobId'], status: o['status'] } }
        : { key: 'agent.toolSummary.jobSubmitted', params: { jobId: o['jobId'] } }
    }
    if (o['found'] === true) {
      return typeof o['status'] === 'string'
        ? { key: 'agent.toolSummary.jobStatus', params: { status: o['status'] } }
        : { key: 'agent.toolSummary.jobFound' }
    }
    if (o['found'] === false) return { key: 'agent.toolSummary.jobMissing' }
    if (Array.isArray(o['shotIds'])) return { key: 'agent.toolSummary.shotsWritten', params: { count: o['shotIds'].length } }
    if (o['deleted'] === true) return { key: 'agent.toolSummary.deleted' }
    if (o['deleted'] === false) return { key: 'agent.toolSummary.notDeleted' }
    // 单个实体(人物/场地/道具/偏好条目等):尽量带出名称,否则只确认完成——
    // 刻意不展示原始 JSON,工具返回数据面向模型而非用户。
    const entity = o['character'] ?? o['location'] ?? o['prop']
    if (entity && typeof entity === 'object') {
      const name = (entity as { name?: string }).name
      if (typeof name === 'string' && name) return { key: 'agent.toolSummary.entitySaved', params: { name } }
    }
    if (typeof o['key'] === 'string') return { key: 'agent.toolSummary.keyWritten', params: { key: o['key'] } }
  }
  return { key: 'agent.toolSummary.done' }
}

export function ToolCard({ part }: { part: ToolPart }) {
  const { t } = useTranslation()
  const name = toolNameOf(part.type)
  const labelKey = TOOL_LABEL_KEYS[name]
  const label = labelKey ? t(labelKey) : name
  const running = part.state === 'input-streaming' || part.state === 'input-available'
  const failed = part.state === 'output-error'
  const summary = part.state === 'output-available' ? summarize(part.output) : null
  return (
    <div
      className={cn(
        'my-1 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs',
        failed ? 'border-destructive/50 bg-destructive/10 text-destructive' : 'border-border bg-muted/50 text-muted-foreground',
      )}
    >
      <IconSwap
        state={running ? 'a' : 'b'}
        iconA={<Loader2 className="mt-0.5 size-3.5 animate-spin" />}
        iconB={<Wrench className="mt-0.5 size-3.5" />}
      />
      <div className="min-w-0">
        <span className="font-medium text-foreground">{label}</span>
        {running && <span className="ml-2">{t('agent.toolRunning')}</span>}
        {summary && (
          <div className="mt-0.5 break-words">{summary.params ? t(summary.key, summary.params) : t(summary.key)}</div>
        )}
        {failed && <div className="mt-0.5 break-words">{part.errorText}</div>}
      </div>
    </div>
  )
}
