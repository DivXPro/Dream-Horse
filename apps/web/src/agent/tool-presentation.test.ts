import { describe, expect, test } from 'vitest'
import {
  LEGACY_READ_TOOL_NAMES,
  describeToolChange,
  summarizeTool,
  toolImpactOf,
  toolLabelKey,
  toolMetadataOf,
  toolNameOf,
  type ToolPart,
} from './tool-presentation.js'

const part = (over: Partial<ToolPart> & { type: string }): ToolPart => ({
  toolCallId: 'tc1',
  state: 'output-available',
  ...over,
})

describe('tool names', () => {
  test('static and dynamic tool parts resolve the same way', () => {
    expect(toolNameOf(part({ type: 'tool-list_characters' }))).toBe('list_characters')
    expect(toolNameOf(part({ type: 'dynamic-tool', toolName: 'read_script' }))).toBe('read_script')
    expect(toolNameOf(part({ type: 'dynamic-tool' }))).toBe('unknown')
  })
})

test.each(['import_production_sketches', 'update_production_shot', 'generate_storyboard_image'])(
  '%s reports a pending image replacement',
  (name) => {
    expect(describeToolChange(part({
      type: `tool-${name}`, output: { status: 'confirmation_required' },
    }))).toMatchObject({ actionKey: 'agent.change.imageReplacementPending', failed: false })
  },
)

describe('tool impact', () => {
  test('valid metadata wins', () => {
    expect(toolImpactOf(part({ type: 'tool-list_characters', toolMetadata: { impact: 'read' } }))).toBe('read')
    expect(toolImpactOf(part({ type: 'tool-upsert_character', toolMetadata: { impact: 'write' } }))).toBe('write')
  })

  test('new metadata wins over the legacy whitelist', () => {
    expect(toolImpactOf(part({ type: 'tool-read_script', toolMetadata: { impact: 'write' } }))).toBe('write')
  })

  test('missing metadata falls back to legacy read names only', () => {
    expect(toolImpactOf(part({ type: 'tool-read_script' }))).toBe('read')
    expect(toolImpactOf(part({ type: 'tool-get_shots_by_scene' }))).toBe('read')
    expect(toolImpactOf(part({ type: 'tool-list_locations' }))).toBe('read')
    // 旧写工具与未知工具不得默认折叠成 read。
    expect(toolImpactOf(part({ type: 'tool-delete_character' }))).toBe('unknown')
    expect(toolImpactOf(part({ type: 'tool-get_job_status' }))).toBe('unknown')
    expect(toolImpactOf(part({ type: 'tool-never_seen' }))).toBe('unknown')
  })

  test('invalid metadata is unknown, never read', () => {
    expect(toolImpactOf(part({ type: 'tool-list_characters', toolMetadata: { impact: 'bogus' } }))).toBe('unknown')
    expect(toolImpactOf(part({ type: 'tool-list_characters', toolMetadata: [] as unknown as Record<string, unknown> }))).toBe('unknown')
  })

  test('invalid resource is ignored but a valid impact survives', () => {
    expect(toolMetadataOf(part({ type: 'tool-upsert_prop', toolMetadata: { impact: 'write', resource: 'nope' } }))).toEqual({
      impact: 'write',
    })
  })

  test('legacy whitelist contains only read-only tools', () => {
    expect(LEGACY_READ_TOOL_NAMES.has('list_worldbuilding_settings')).toBe(true)
    expect(LEGACY_READ_TOOL_NAMES.has('load_agent_skill')).toBe(true)
    expect(LEGACY_READ_TOOL_NAMES.has('create_scene')).toBe(false)
    expect(LEGACY_READ_TOOL_NAMES.has('get_job_status')).toBe(false)
  })
})

describe('tool labels', () => {
  test('known tools map to agent.tool keys', () => {
    expect(toolLabelKey('list_characters')).toBe('agent.tool.listCharacters')
    expect(toolLabelKey('list_worldbuilding_settings')).toBe('agent.tool.listWorldbuildingSettings')
    expect(toolLabelKey('read_attachment')).toBe('agent.tool.readAttachment')
    expect(toolLabelKey('create_production_shots')).toBe('agent.tool.createProductionShots')
    expect(toolLabelKey('move_storyboard_shot')).toBe('agent.tool.moveStoryboardShot')
    expect(toolLabelKey('move_production_shot')).toBe('agent.tool.moveProductionShot')
    expect(toolLabelKey('upsert_set_relation')).toBe('agent.tool.upsertSetRelation')
    expect(toolLabelKey('list_locations')).toBe('agent.tool.listSets')
    expect(toolLabelKey('upsert_location')).toBe('agent.tool.upsertSet')
    expect(toolLabelKey('delete_location')).toBe('agent.tool.deleteSet')
    expect(toolLabelKey('generate_location_image')).toBe('agent.tool.generateSetImage')
    expect(toolLabelKey('upsert_location_relation')).toBe('agent.tool.upsertSetRelation')
    expect(toolLabelKey('delete_location_relation')).toBe('agent.tool.deleteSetRelation')
    expect(toolLabelKey('update_episode')).toBe('script.episode.rename')
    expect(toolLabelKey('delete_episode')).toBe('script.episode.deleteThis')
    expect(toolLabelKey('read_episode_outlines')).toBe('agent.tool.readEpisodeOutlines')
    expect(toolLabelKey('read_interactive_flow')).toBe('agent.tool.readInteractiveFlow')
    expect(toolLabelKey('update_episode_outline')).toBe('agent.tool.updateEpisodeOutline')
    expect(toolLabelKey('delete_episode_outline')).toBe('agent.tool.deleteEpisodeOutline')
  })

  test('unknown tools have no label key (caller falls back to the raw name)', () => {
    expect(toolLabelKey('never_seen')).toBeUndefined()
  })

  test.each([
    ['pshot_1', 'production.nodes.genShotImage'],
    ['shot_1', 'agent.tool.generateStoryboardImage'],
  ])('uses the matching image generation label for %s', (shotId, labelKey) => {
    expect(toolLabelKey('generate_storyboard_image', { shotId })).toBe(labelKey)
  })
})

describe('tool summaries', () => {
  test('storyboard reordering reports whether the order changed', () => {
    expect(describeToolChange(part({
      type: 'tool-move_storyboard_shot',
      toolMetadata: { impact: 'write', resource: 'storyboard-shot' },
      output: { shotId: 'shot_b', sceneId: 'scene_001', moved: true, order: 0 },
    }))).toMatchObject({
      actionKey: 'agent.change.shotMoved',
      resourceKey: 'agent.change.resource.storyboardShot',
    })
    expect(describeToolChange(part({
      type: 'tool-move_storyboard_shot',
      toolMetadata: { impact: 'write', resource: 'storyboard-shot' },
      output: { shotId: 'shot_b', sceneId: 'scene_001', moved: false, order: 0 },
    }))).toMatchObject({ actionKey: 'agent.change.shotPositionUnchanged' })
  })

  test('production shot reordering reports whether the roll order changed', () => {
    expect(describeToolChange(part({
      type: 'tool-move_production_shot',
      toolMetadata: { impact: 'write', resource: 'production-roll' },
      output: { shotId: 'pshot_b', rollId: 'proll_1', sceneId: 'scene_001', moved: true, order: 0 },
    }))).toMatchObject({
      actionKey: 'agent.change.productionShotMoved',
      resourceKey: 'agent.change.resource.productionRoll',
    })
    expect(describeToolChange(part({
      type: 'tool-move_production_shot',
      toolMetadata: { impact: 'write', resource: 'production-roll' },
      output: { shotId: 'pshot_b', rollId: 'proll_1', sceneId: 'scene_001', moved: false, order: 0 },
    }))).toMatchObject({ actionKey: 'agent.change.productionShotPositionUnchanged' })
  })

  test('interactive graph changes identify the changed resource and its name', () => {
    expect(describeToolChange(part({
      type: 'tool-update_interactive_node',
      toolMetadata: { impact: 'write', resource: 'interactive-node' },
      output: { name: 'Old warehouse', updated: true },
    }))).toMatchObject({
      actionKey: 'agent.change.updated',
      resourceKey: 'agent.change.resource.interactiveNode',
      target: { key: 'agent.change.targetName', params: { name: 'Old warehouse' } },
    })
  })

  test('Camera Studio export cancellation is visible in the activity feed', () => {
    const activity = part({
      type: 'tool-export_camera_studio_still',
      toolMetadata: { impact: 'write', resource: 'camera-studio' },
      output: { type: 'exportStill', sceneId: 'scene-a', status: 'canceled' },
    })
    expect(toolLabelKey(toolNameOf(activity))).toBe('agent.tool.cameraStudioExportStill')
    expect(describeToolChange(activity)).toMatchObject({
      actionKey: 'agent.change.cameraExportCanceled',
      failed: false,
    })
  })

  test('entity name is shown without raw JSON', () => {
    expect(summarizeTool(part({ type: 'tool-upsert_prop', output: { prop: { id: 'p1', name: '青铜罗经' } } }))).toEqual({
      key: 'agent.toolSummary.entitySaved',
      params: { name: '青铜罗经' },
    })
  })

  test('legacy location outputs retain set summaries', () => {
    expect(summarizeTool(part({ type: 'tool-list_locations', output: { locations: [{}, {}] } }))).toEqual({
      key: 'agent.toolSummary.sets',
      params: { count: 2 },
    })
    expect(summarizeTool(part({ type: 'tool-upsert_location', output: { location: { name: '旧货码头' } } }))).toEqual({
      key: 'agent.toolSummary.entitySaved',
      params: { name: '旧货码头' },
    })
  })

  test('list counts for worldbuilding settings and attachments', () => {
    expect(summarizeTool(part({ type: 'tool-list_worldbuilding_settings', output: { worldbuildingSettings: [{}, {}] } }))).toEqual({
      key: 'agent.toolSummary.worldbuildingSettings',
      params: { count: 2 },
    })
    expect(summarizeTool(part({ type: 'tool-list_session_attachments', output: { attachments: [{}] } }))).toEqual({
      key: 'agent.toolSummary.attachments',
      params: { count: 1 },
    })
  })

  test('attachment read reports the returned and total character counts', () => {
    expect(summarizeTool(part({ type: 'tool-read_attachment', output: { content: '正文', returnedChars: 2, totalChars: 42 } }))).toEqual({
      key: 'agent.toolSummary.attachmentRead',
      params: { count: 2, total: 42 },
    })
  })

  test('counts Unicode characters in earlier attachment results', () => {
    expect(summarizeTool(part({ type: 'tool-read_attachment', output: { content: '甲🙂', totalChars: 42 } }))).toEqual({
      key: 'agent.toolSummary.attachmentRead',
      params: { count: 2, total: 42 },
    })
  })

  test('batch shot writes report the shot count', () => {
    expect(summarizeTool(part({ type: 'tool-create_storyboard_shots', output: { shotIds: ['a', 'b'] } }))).toEqual({
      key: 'agent.toolSummary.shotsWritten',
      params: { count: 2 },
    })
  })

  test('missing or unknown fields degrade to a safe confirmation', () => {
    expect(summarizeTool(part({ type: 'tool-create_scene', output: undefined }))).toEqual({ key: 'agent.toolSummary.done' })
    expect(summarizeTool(part({ type: 'tool-create_scene', output: { raw: '{secret}' } }))).toEqual({
      key: 'agent.toolSummary.done',
    })
  })

  test('an error-shaped output is reported as a failure, not as done', () => {
    expect(summarizeTool(part({ type: 'tool-create_character_relation', output: { error: '端点不存在:c9' } }))).toEqual({
      key: 'agent.toolSummary.failedWithMessage',
      params: { message: '端点不存在:c9' },
    })
    expect(
      summarizeTool(part({ type: 'tool-get_job_status', output: { found: true, status: 'failed', error: { code: 'E', message: 'GPU quota' } } })),
    ).toEqual({ key: 'agent.toolSummary.failedWithMessage', params: { message: 'GPU quota' } })
  })
})
