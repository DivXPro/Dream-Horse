/**
 * Presentation adapter for Agent tool parts: names, labels, result summaries
 * and the read/write classification used by the activity feed. Everything here
 * is pure — components resolve the returned i18n keys with `t()`.
 */
export type ToolPart = {
  type: string
  toolCallId: string
  /** Present on dynamic tool parts (`type: 'dynamic-tool'`). */
  toolName?: string
  state: import('ai').DynamicToolUIPart['state']
  preliminary?: boolean
  input?: unknown
  output?: unknown
  errorText?: string
  /** AI SDK propagates the tool definition's static metadata here. */
  toolMetadata?: Record<string, unknown>
}

export type ToolImpact = 'read' | 'write'

export type ToolResource =
  | 'character'
  | 'set'
  | 'prop'
  | 'worldbuilding-setting'
  | 'scene'
  | 'storyboard-shot'
  | 'production-roll'
  | 'relationship'
  | 'preference'
  | 'image-job'
  | 'video-job'
  | 'attachment'
  | 'skill'
  | 'asset'
  | 'script'
  | 'episode'
  | 'episode-outline'
  | 'interactive-flow'
  | 'interactive-outline'
  | 'interactive-node'
  | 'interactive-edge'
  | 'interactive-variable'
  | 'camera-studio'

export type ToolMetadata = {
  impact: ToolImpact
  resource?: ToolResource
}

/** 结果摘要不携带翻译后文本，只带 i18n key + 插值参数；渲染侧经 t() 展开。 */
export type LocalizedText = { key: string; params?: Record<string, string | number> }

const TOOL_RESOURCES: ReadonlySet<string> = new Set<ToolResource>([
  'character',
  'set',
  'prop',
  'worldbuilding-setting',
  'scene',
  'storyboard-shot',
  'production-roll',
  'relationship',
  'preference',
  'image-job',
  'video-job',
  'attachment',
  'skill',
  'asset',
  'script',
  'episode',
  'episode-outline',
  'interactive-flow',
  'interactive-outline',
  'interactive-node',
  'interactive-edge',
  'interactive-variable',
  'camera-studio',
])

export function toolNameOf(part: ToolPart): string {
  if (part.type === 'dynamic-tool') return part.toolName ?? 'unknown'
  return part.type.startsWith('tool-') ? part.type.slice('tool-'.length) : part.type
}

/**
 * Runtime whitelist check: malformed metadata is ignored (never interpreted
 * as read). An unknown resource is dropped while a valid impact survives.
 */
export function toolMetadataOf(part: ToolPart): ToolMetadata | null {
  const raw = part.toolMetadata
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const impact = raw['impact']
  if (impact !== 'read' && impact !== 'write') return null
  const resource = raw['resource']
  return typeof resource === 'string' && TOOL_RESOURCES.has(resource)
    ? { impact, resource: resource as ToolResource }
    : { impact }
}

/**
 * Old transcripts predate tool metadata. Only this frozen set of read-only
 * tools may fold without metadata; new tools must declare metadata instead of
 * growing the list.
 */
export const LEGACY_READ_TOOL_NAMES: ReadonlySet<string> = new Set([
  'list_characters',
  'get_character',
  'list_sets',
  'list_locations',
  'list_props',
  'get_prop',
  'list_worldbuilding_settings',
  'get_worldbuilding_setting',
  'list_assets',
  'list_image_providers',
  'list_video_providers',
  'get_preferences',
  'read_script',
  'get_shots_by_scene',
  'get_production_rolls_by_scene',
  'list_session_attachments',
  'read_attachment',
  'load_agent_skill',
])

/**
 * Server write tools report expected failures as `{ error }` / `{ error: { message } }`
 * with a normal `output-available` state, so tool state alone cannot tell success
 * from failure. This returns the message when the output is error-shaped.
 */
function errorMessageOf(output: unknown): string | null {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return null
  const error = (output as Record<string, unknown>)['error']
  if (typeof error === 'string') return error || null
  if (error && typeof error === 'object') {
    const { message, code } = error as { message?: unknown; code?: unknown }
    if (typeof message === 'string' && message) return message
    if (typeof code === 'string' && code) return code
  }
  return null
}

/** A tool failed when the call errored or its normal output carries an error. */
export function toolHasFailed(part: ToolPart): boolean {
  return part.state === 'output-error' || errorMessageOf(part.output) !== null ||
    (toolNameOf(part) === 'read_attachment' && Boolean(part.output && typeof part.output === 'object' &&
      'code' in part.output && typeof part.output.code === 'string'))
}

export function toolImpactOf(part: ToolPart): ToolImpact | 'unknown' {
  // Metadata present but malformed is a bug/forward-compat case: surface the
  // tool independently instead of silently folding it as read.
  if (part.toolMetadata !== undefined) {
    return toolMetadataOf(part)?.impact ?? 'unknown'
  }
  return LEGACY_READ_TOOL_NAMES.has(toolNameOf(part)) ? 'read' : 'unknown'
}

/** Friendly tool card names: tool name → i18n key (agent.tool.*). */
const TOOL_LABEL_KEYS: Record<string, string> = {
  list_characters: 'agent.tool.listCharacters',
  get_character: 'agent.tool.getCharacter',
  upsert_character: 'agent.tool.upsertCharacter',
  delete_character: 'agent.tool.deleteCharacter',
  list_sets: 'agent.tool.listSets',
  upsert_set: 'agent.tool.upsertSet',
  delete_set: 'agent.tool.deleteSet',
  list_locations: 'agent.tool.listSets',
  upsert_location: 'agent.tool.upsertSet',
  delete_location: 'agent.tool.deleteSet',
  list_props: 'agent.tool.listProps',
  get_prop: 'agent.tool.getProp',
  upsert_prop: 'agent.tool.upsertProp',
  delete_prop: 'agent.tool.deleteProp',
  list_worldbuilding_settings: 'agent.tool.listWorldbuildingSettings',
  get_worldbuilding_setting: 'agent.tool.getWorldbuildingSetting',
  upsert_worldbuilding_setting: 'agent.tool.upsertWorldbuildingSetting',
  delete_worldbuilding_setting: 'agent.tool.deleteWorldbuildingSetting',
  list_assets: 'agent.tool.listAssets',
  read_asset_image: 'agent.tool.readAssetImage',
  list_image_providers: 'agent.tool.listImageProviders',
  generate_character_image: 'agent.tool.generateCharacterImage',
  generate_set_image: 'agent.tool.generateSetImage',
  generate_location_image: 'agent.tool.generateSetImage',
  generate_prop_image: 'agent.tool.generatePropImage',
  replace_entity_image: 'agent.tool.replaceEntityImage',
  generate_storyboard_image: 'agent.tool.generateStoryboardImage',
  list_video_providers: 'agent.tool.listVideoProviders',
  create_video_job: 'agent.tool.createVideoJob',
  get_job_status: 'agent.tool.getJobStatus',
  get_preferences: 'agent.tool.getPreferences',
  set_preference: 'agent.tool.setPreference',
  read_script: 'agent.tool.readScript',
  read_interactive_flow: 'agent.tool.readInteractiveFlow',
  update_interactive_outline: 'agent.tool.updateInteractiveOutline',
  prepare_interactive_trial: 'agent.tool.prepareInteractiveTrial',
  create_episode: 'script.episode.create',
  update_episode: 'script.episode.rename',
  delete_episode: 'script.episode.deleteThis',
  read_episode_outlines: 'agent.tool.readEpisodeOutlines',
  update_episode_outline: 'agent.tool.updateEpisodeOutline',
  delete_episode_outline: 'agent.tool.deleteEpisodeOutline',
  create_scene: 'agent.tool.createScene',
  append_blocks: 'agent.tool.appendBlocks',
  update_block: 'agent.tool.updateBlock',
  update_block_range: 'agent.tool.updateBlockRange',
  delete_block: 'agent.tool.deleteBlock',
  create_character_cue: 'agent.tool.createCharacterCue',
  set_scene_omitted: 'agent.tool.setSceneOmitted',
  move_block: 'agent.tool.moveBlock',
  get_shots_by_scene: 'agent.tool.getShotsByScene',
  create_storyboard_shots: 'agent.tool.createStoryboardShots',
  get_production_rolls_by_scene: 'agent.tool.getProductionRollsByScene',
  create_production_roll: 'production.roll.add',
  create_production_shots: 'agent.tool.createProductionShots',
  import_production_sketches: 'shotSketch.importScript',
  update_production_shot: 'agent.tool.updateProductionShot',
  move_production_shot: 'agent.tool.moveProductionShot',
  delete_production_shot: 'agent.tool.deleteProductionShot',
  update_storyboard_shot: 'agent.tool.updateStoryboardShot',
  move_storyboard_shot: 'agent.tool.moveStoryboardShot',
  delete_storyboard_shot: 'agent.tool.deleteStoryboardShot',
  delete_storyboard_shots: 'agent.tool.deleteStoryboardShots',
  upsert_character_relation: 'agent.tool.upsertCharacterRelation',
  delete_character_relation: 'agent.tool.deleteCharacterRelation',
  upsert_set_relation: 'agent.tool.upsertSetRelation',
  delete_set_relation: 'agent.tool.deleteSetRelation',
  upsert_location_relation: 'agent.tool.upsertSetRelation',
  delete_location_relation: 'agent.tool.deleteSetRelation',
  list_session_attachments: 'agent.tool.listSessionAttachments',
  read_attachment: 'agent.tool.readAttachment',
  load_agent_skill: 'agent.tool.loadAgentSkill',
  create_camera_studio_scene: 'agent.tool.createScene',
  rename_camera_studio_scene: 'agent.tool.cameraStudioRenameScene',
  delete_camera_studio_scene: 'agent.tool.cameraStudioDeleteScene',
  list_camera_studio_scenes: 'agent.tool.cameraStudioListScenes',
  open_camera_studio_scene: 'agent.tool.cameraStudioSelectScene',
  open_camera_studio_for_roll: 'agent.tool.cameraStudioOpenForRoll',
  inspect_camera_studio_context: 'agent.tool.cameraStudioInspect',
  inspect_camera_studio_model: 'agent.tool.cameraStudioInspect',
  validate_camera_studio_pipe: 'agent.tool.cameraStudioInspect',
  inspect_camera_studio: 'agent.tool.cameraStudioInspect',
  list_camera_studio_resources: 'agent.tool.cameraStudioListResources',
  edit_camera_studio_stage: 'agent.tool.cameraStudioEditStage',
  preview_camera_studio_frames: 'agent.tool.cameraStudioPreviewFrames',
  add_camera_studio_camera: 'agent.tool.cameraStudioAdd',
  update_camera_studio_camera: 'agent.tool.cameraStudioUpdate',
  activate_camera_studio_camera: 'agent.tool.cameraStudioActivate',
  export_camera_studio_still: 'agent.tool.cameraStudioExportStill',
  export_camera_studio_video: 'agent.tool.cameraStudioExportVideo',
}

export function toolLabelKey(name: string, input?: unknown): string | undefined {
  if (name === 'generate_storyboard_image' && input && typeof input === 'object' &&
    'shotId' in input && typeof input.shotId === 'string' && input.shotId.startsWith('pshot_')) {
    return 'production.nodes.genShotImage'
  }
  return TOOL_LABEL_KEYS[name]
}

export function summarizeTool(part: ToolPart): LocalizedText | null {
  const output = part.output
  const failure = errorMessageOf(output)
  if (failure) return { key: 'agent.toolSummary.failedWithMessage', params: { message: failure } }
  if (output == null) return { key: 'agent.toolSummary.done' }
  if (typeof output !== 'object') return { key: 'agent.toolSummary.done' }
  const o = output as Record<string, unknown>
  if (Array.isArray(o['characters'])) {
    const first = (o['characters'][0] as { name?: string } | undefined)?.name
    return first
      ? { key: 'agent.toolSummary.characterList', params: { count: o['characters'].length, firstName: first } }
      : { key: 'agent.toolSummary.characterCount', params: { count: o['characters'].length } }
  }
  if (Array.isArray(o['sets'])) return { key: 'agent.toolSummary.sets', params: { count: o['sets'].length } }
  if (Array.isArray(o['locations'])) return { key: 'agent.toolSummary.sets', params: { count: o['locations'].length } }
  if (Array.isArray(o['props'])) return { key: 'agent.toolSummary.props', params: { count: o['props'].length } }
  if (Array.isArray(o['worldbuildingSettings']))
    return { key: 'agent.toolSummary.worldbuildingSettings', params: { count: o['worldbuildingSettings'].length } }
  if (Array.isArray(o['assets'])) return { key: 'agent.toolSummary.assets', params: { count: o['assets'].length } }
  if (Array.isArray(o['attachments']))
    return { key: 'agent.toolSummary.attachments', params: { count: o['attachments'].length } }
  if (Array.isArray(o['preferences']))
    return { key: 'agent.toolSummary.preferencesRead', params: { count: o['preferences'].length } }
  if (typeof o['content'] === 'string' && typeof o['totalChars'] === 'number') {
    const count = typeof o['returnedChars'] === 'number' ? o['returnedChars'] : Array.from(o['content']).length
    return { key: 'agent.toolSummary.attachmentRead', params: { count, total: o['totalChars'] } }
  }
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
  if (Array.isArray(o['shotIds']))
    return {
      key: toolNameOf(part) === 'create_production_shots'
        ? 'agent.toolSummary.productionShotsWritten'
        : 'agent.toolSummary.shotsWritten',
      params: { count: o['shotIds'].length },
    }
  if (Array.isArray(o['blockIds']))
    return { key: 'agent.toolSummary.blocksWritten', params: { count: o['blockIds'].length } }
  if (o['deleted'] === true) return { key: 'agent.toolSummary.deleted' }
  if (o['deleted'] === false) return { key: 'agent.toolSummary.notDeleted' }
  // 单个实体(角色/布景/道具/偏好条目等):尽量带出名称,否则只确认完成——
  // 刻意不展示原始 JSON,工具返回数据面向模型而非用户。
  const entity = o['character'] ?? o['set'] ?? o['location'] ?? o['prop'] ?? o['worldbuildingSetting']
  if (entity && typeof entity === 'object') {
    const name = (entity as { name?: string }).name
    if (typeof name === 'string' && name) return { key: 'agent.toolSummary.entitySaved', params: { name } }
  }
  if (typeof o['key'] === 'string') return { key: 'agent.toolSummary.keyWritten', params: { key: o['key'] } }
  return { key: 'agent.toolSummary.done' }
}

// ─── Resource changes ──────────────────────────────────────────────────────

export type ChangeView = {
  /** Action template; `resource` is resolved from `resourceKey` at render time. */
  actionKey: string
  actionParams?: Record<string, string | number>
  resourceKey?: string
  target?: LocalizedText
  details: LocalizedText[]
  failed: boolean
}

const RESOURCE_KEYS: Record<ToolResource, string> = {
  character: 'agent.change.resource.character',
  set: 'agent.change.resource.set',
  prop: 'agent.change.resource.prop',
  'worldbuilding-setting': 'agent.change.resource.worldbuildingSetting',
  scene: 'agent.change.resource.scene',
  'storyboard-shot': 'agent.change.resource.storyboardShot',
  'production-roll': 'agent.change.resource.productionRoll',
  relationship: 'agent.change.resource.relationship',
  preference: 'agent.change.resource.preference',
  'image-job': 'agent.change.resource.imageJob',
  'video-job': 'agent.change.resource.videoJob',
  attachment: 'agent.change.resource.attachment',
  skill: 'agent.change.resource.skill',
  asset: 'agent.change.resource.asset',
  script: 'agent.change.resource.script',
  episode: 'agent.change.resource.episode',
  'episode-outline': 'outline.series.title',
  'interactive-flow': 'agent.change.resource.interactiveFlow',
  'interactive-outline': 'script.view.outline',
  'interactive-node': 'agent.change.resource.interactiveNode',
  'interactive-edge': 'agent.change.resource.interactiveEdge',
  'interactive-variable': 'agent.change.resource.interactiveVariable',
  'camera-studio': 'agent.change.resource.cameraStudio',
}

// Older saved calls have no resource metadata. Only infer the subject for known reads.
const legacyReadSubjects: Record<string, ToolResource> = {
  read_script: 'script', list_characters: 'character', get_character: 'character',
  list_sets: 'set', list_locations: 'set', list_props: 'prop', get_prop: 'prop',
  list_worldbuilding_settings: 'worldbuilding-setting', get_worldbuilding_setting: 'worldbuilding-setting',
  list_assets: 'asset', get_preferences: 'preference', get_shots_by_scene: 'storyboard-shot',
  get_production_rolls_by_scene: 'production-roll', list_session_attachments: 'attachment',
  read_attachment: 'attachment', load_agent_skill: 'skill',
}

export function readSubjectKey(part: ToolPart): string | undefined {
  const subject = toolMetadataOf(part)?.resource ?? legacyReadSubjects[toolNameOf(part)]
  return subject && RESOURCE_KEYS[subject]
}

/**
 * Business-facing change summary for a write tool. It never surfaces raw
 * input/output JSON: only fields the tool output reliably provides (names,
 * counts, job status/id) become detail rows. Unknown shapes degrade to a
 * generic saved/deleted confirmation rather than guessing.
 */
export function describeToolChange(part: ToolPart): ChangeView {
  const name = toolNameOf(part)
  const metadata = toolMetadataOf(part)
  const input = part.input && typeof part.input === 'object' && !Array.isArray(part.input)
    ? part.input as Record<string, unknown>
    : null
  const queriedResource = name === 'get_job_status' && input?.['kind'] === 'image'
    ? 'image-job'
    : name === 'get_job_status' && input?.['kind'] === 'video'
      ? 'video-job'
      : metadata?.resource
  const resourceKey = queriedResource ? RESOURCE_KEYS[queriedResource] : undefined
  const failed = part.state === 'output-error'
  const running = part.state === 'input-streaming' || part.state === 'input-available'
  const output = part.output && typeof part.output === 'object' ? (part.output as Record<string, unknown>) : null
  const interactiveResource = metadata?.resource?.startsWith('interactive-')

  const details: LocalizedText[] = []
  let target: LocalizedText | undefined

  if (output?.['status'] === 'confirmation_required') {
    return { actionKey: 'agent.change.imageReplacementPending', details, failed }
  }

  if (output) {
    const entity = output['character'] ?? output['set'] ?? output['prop'] ?? output['worldbuildingSetting']
    if (entity && typeof entity === 'object') {
      const entityName = (entity as { name?: string }).name
      if (typeof entityName === 'string' && entityName) target = { key: 'agent.change.targetName', params: { name: entityName } }
    }
    if (typeof output['jobId'] === 'string') {
      if (typeof output['status'] === 'string') {
        details.push({ key: 'agent.change.jobStatus', params: { status: output['status'] } })
      }
      details.push({ key: 'agent.change.jobId', params: { jobId: output['jobId'] } })
    }
    if (typeof output['key'] === 'string' && output['key'] !== '') {
      target = { key: 'agent.change.targetName', params: { name: output['key'] } }
    }
    if (interactiveResource && typeof output['name'] === 'string' && output['name']) {
      target = { key: 'agent.change.targetName', params: { name: output['name'] } }
    }
    if ((name === 'create_episode' || name === 'update_episode' || name === 'delete_episode' ||
      name === 'update_episode_outline' || name === 'delete_episode_outline') &&
      typeof output['title'] === 'string') {
      target = { key: 'agent.change.targetName', params: { name: output['title'] } }
    }
  }

  if (failed) {
    return { actionKey: 'agent.change.failed', ...(resourceKey ? { resourceKey } : {}), details, failed }
  }
  if (running) {
    return { actionKey: 'agent.change.running', ...(resourceKey ? { resourceKey } : {}), details, failed }
  }
  // 写工具把预期失败(端点不存在、API 报错、任务失败)作为正常 output 返回,
  // 不能按状态判断成功;错误信息必须展示,而不是显示"已保存/已删除"。
  const outputError = errorMessageOf(output)
  if (outputError) {
    return {
      actionKey: 'agent.change.failed',
      ...(resourceKey ? { resourceKey } : {}),
      details: [{ key: 'agent.change.errorDetail', params: { message: outputError } }],
      failed: true,
    }
  }
  if (name === 'export_camera_studio_still' || name === 'export_camera_studio_video') {
    if (output?.['status'] === 'canceled') return { actionKey: 'agent.change.cameraExportCanceled', details, failed }
    if (output?.['status'] === 'saved' && typeof output['fileName'] === 'string') {
      return {
        actionKey: 'agent.change.cameraExportSaved',
        actionParams: { fileName: output['fileName'] },
        details,
        failed,
      }
    }
  }
  if (metadata?.resource === 'camera-studio') return { actionKey: 'agent.toolSummary.done', details, failed }
  if (name === 'delete_storyboard_shots') {
    const deleted = output?.['deleted']
    if (typeof deleted === 'number') {
      return deleted === 0
        ? { actionKey: 'agent.change.nothingCleared', details, failed }
        : { actionKey: 'agent.change.shotsCleared', actionParams: { count: deleted }, details, failed }
    }
    return { actionKey: 'agent.change.notConfirmed', ...(resourceKey ? { resourceKey } : {}), details, failed }
  }
  if (name.startsWith('delete_')) {
    const deleted = output?.['deleted']
    const actionKey =
      deleted === true ? 'agent.change.deleted' : deleted === false ? 'agent.change.notDeleted' : 'agent.change.notConfirmed'
    return {
      actionKey,
      ...(resourceKey ? { resourceKey } : {}),
      ...(target ? { target } : {}),
      details,
      failed,
    }
  }
  if (name === 'create_storyboard_shots' || name === 'create_production_shots') {
    const count = Array.isArray(output?.['shotIds']) ? output['shotIds'].length : 0
    return {
      actionKey: name === 'create_production_shots'
        ? 'agent.change.productionShotsWritten'
        : 'agent.change.shotsWritten',
      actionParams: { count },
      details,
      failed,
    }
  }
  if (name === 'move_storyboard_shot' && typeof output?.['moved'] === 'boolean') {
    return {
      actionKey: output['moved'] ? 'agent.change.shotMoved' : 'agent.change.shotPositionUnchanged',
      ...(resourceKey ? { resourceKey } : {}),
      details,
      failed,
    }
  }
  if (name === 'move_production_shot' && typeof output?.['moved'] === 'boolean') {
    return {
      actionKey: output['moved'] ? 'agent.change.productionShotMoved' : 'agent.change.productionShotPositionUnchanged',
      ...(resourceKey ? { resourceKey } : {}),
      details,
      failed,
    }
  }
  if (name === 'import_production_sketches') {
    const count = Array.isArray(output?.['shotIds']) ? output['shotIds'].length : 0
    return { actionKey: 'shotSketch.imported', actionParams: { count }, details, failed }
  }
  if (name === 'create_production_roll') {
    const name = output?.['name']
    return {
      actionKey: 'agent.toolSummary.done',
      ...(typeof name === 'string' && name ? { target: { key: 'agent.change.targetName', params: { name } } } : {}),
      details,
      failed,
    }
  }
  if (name.startsWith('generate_')) {
    return { actionKey: 'agent.change.generated', ...(resourceKey ? { resourceKey } : {}), ...(target ? { target } : {}), details, failed }
  }
  if (name === 'create_video_job') {
    return { actionKey: 'agent.change.jobSubmitted', ...(resourceKey ? { resourceKey } : {}), details, failed }
  }
  if (name === 'get_job_status') {
    if (output?.['found'] === false) return { actionKey: 'agent.change.jobMissing', details, failed }
    const status = typeof output?.['status'] === 'string' ? output['status'] : undefined
    return status
      ? { actionKey: 'agent.change.jobStatus', actionParams: { status }, details, failed }
      : { actionKey: 'agent.change.jobFound', details, failed }
  }
  if (name === 'append_blocks' && Array.isArray(output?.['blockIds'])) {
    return { actionKey: 'agent.change.blocksWritten', actionParams: { count: output['blockIds'].length }, details, failed }
  }
  if (name === 'update_episode' || name === 'update_episode_outline' || (interactiveResource && output?.['updated'] === true)) {
    return { actionKey: 'agent.change.updated', ...(resourceKey ? { resourceKey } : {}), ...(target ? { target } : {}), details, failed }
  }
  return { actionKey: 'agent.change.saved', ...(resourceKey ? { resourceKey } : {}), ...(target ? { target } : {}), details, failed }
}
