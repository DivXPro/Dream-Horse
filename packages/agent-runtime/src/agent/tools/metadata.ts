import type { Tool } from 'ai'

/**
 * Static, serializable presentation metadata for every Agent tool. It is
 * attached to the tool definition and travels through the AI SDK UI stream as
 * each tool part's `toolMetadata` (never sent to the language model).
 *
 * Grouping rule: `read` tools may fold into a read-tool group; `write` tools
 * always render on their own so a business change is never hidden. A tool
 * without metadata is never treated as read.
 */
export type AgentToolImpact = 'read' | 'write'

export type AgentToolResource =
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

export type AgentToolMetadata = {
  impact: AgentToolImpact
  resource?: AgentToolResource
}

export const TOOL_METADATA = {
  // ── reads: adjacent calls may be collapsed ──────────────────────────────
  list_characters: { impact: 'read', resource: 'character' },
  get_character: { impact: 'read', resource: 'character' },
  list_sets: { impact: 'read', resource: 'set' },
  list_props: { impact: 'read', resource: 'prop' },
  get_prop: { impact: 'read', resource: 'prop' },
  list_worldbuilding_settings: { impact: 'read', resource: 'worldbuilding-setting' },
  get_worldbuilding_setting: { impact: 'read', resource: 'worldbuilding-setting' },
  list_assets: { impact: 'read', resource: 'asset' },
  list_image_providers: { impact: 'read', resource: 'image-job' },
  list_video_providers: { impact: 'read', resource: 'video-job' },
  get_preferences: { impact: 'read', resource: 'preference' },
  read_script: { impact: 'read', resource: 'script' },
  read_interactive_flow: { impact: 'read', resource: 'interactive-flow' },
  get_interaction_component_guide: { impact: 'read', resource: 'skill' },
  prepare_interactive_trial: { impact: 'read', resource: 'interactive-node' },
  get_shots_by_scene: { impact: 'read', resource: 'storyboard-shot' },
  get_production_rolls_by_scene: { impact: 'read', resource: 'production-roll' },
  list_session_attachments: { impact: 'read', resource: 'attachment' },
  read_attachment: { impact: 'read', resource: 'attachment' },
  read_image_attachment: { impact: 'read', resource: 'attachment' },
  load_agent_skill: { impact: 'read', resource: 'skill' },

  // ── writes: always an independent change card ───────────────────────────
  upsert_character: { impact: 'write', resource: 'character' },
  delete_character: { impact: 'write', resource: 'character' },
  upsert_set: { impact: 'write', resource: 'set' },
  delete_set: { impact: 'write', resource: 'set' },
  upsert_prop: { impact: 'write', resource: 'prop' },
  delete_prop: { impact: 'write', resource: 'prop' },
  upsert_worldbuilding_setting: { impact: 'write', resource: 'worldbuilding-setting' },
  delete_worldbuilding_setting: { impact: 'write', resource: 'worldbuilding-setting' },
  create_episode: { impact: 'write', resource: 'episode' },
  update_episode: { impact: 'write', resource: 'episode' },
  delete_episode: { impact: 'write', resource: 'episode' },
  read_episode_outlines: { impact: 'read', resource: 'episode-outline' },
  update_episode_outline: { impact: 'write', resource: 'episode-outline' },
  delete_episode_outline: { impact: 'write', resource: 'episode-outline' },
  create_interactive_flow: { impact: 'write', resource: 'interactive-flow' },
  update_interactive_flow: { impact: 'write', resource: 'interactive-flow' },
  delete_interactive_flow: { impact: 'write', resource: 'interactive-flow' },
  update_interactive_outline: { impact: 'write', resource: 'interactive-outline' },
  create_interactive_node: { impact: 'write', resource: 'interactive-node' },
  update_interactive_node: { impact: 'write', resource: 'interactive-node' },
  delete_interactive_node: { impact: 'write', resource: 'interactive-node' },
  set_interactive_entry: { impact: 'write', resource: 'interactive-node' },
  set_interactive_result_target: { impact: 'write', resource: 'interactive-edge' },
  upsert_interactive_edge: { impact: 'write', resource: 'interactive-edge' },
  delete_interactive_edge: { impact: 'write', resource: 'interactive-edge' },
  reorder_interactive_edges: { impact: 'write', resource: 'interactive-edge' },
  upsert_interactive_variable: { impact: 'write', resource: 'interactive-variable' },
  delete_interactive_variable: { impact: 'write', resource: 'interactive-variable' },
  create_scene: { impact: 'write', resource: 'scene' },
  append_blocks: { impact: 'write', resource: 'script' },
  update_block: { impact: 'write', resource: 'script' },
  update_block_range: { impact: 'write', resource: 'script' },
  delete_block: { impact: 'write', resource: 'script' },
  create_character_cue: { impact: 'write', resource: 'script' },
  set_scene_omitted: { impact: 'write', resource: 'scene' },
  move_block: { impact: 'write', resource: 'script' },
  create_storyboard_shots: { impact: 'write', resource: 'storyboard-shot' },
  move_storyboard_shot: { impact: 'write', resource: 'storyboard-shot' },
  create_production_roll: { impact: 'write', resource: 'production-roll' },
  create_production_shots: { impact: 'write', resource: 'production-roll' },
  move_production_shot: { impact: 'write', resource: 'production-roll' },
  import_production_sketches: { impact: 'write', resource: 'production-roll' },
  update_production_shot: { impact: 'write', resource: 'production-roll' },
  delete_production_shot: { impact: 'write', resource: 'production-roll' },
  update_storyboard_shot: { impact: 'write', resource: 'storyboard-shot' },
  delete_storyboard_shot: { impact: 'write', resource: 'storyboard-shot' },
  delete_storyboard_shots: { impact: 'write', resource: 'storyboard-shot' },
  generate_character_image: { impact: 'write', resource: 'image-job' },
  generate_set_image: { impact: 'write', resource: 'image-job' },
  generate_prop_image: { impact: 'write', resource: 'image-job' },
  replace_entity_image: { impact: 'write', resource: 'asset' },
  generate_storyboard_image: { impact: 'write', resource: 'image-job' },
  create_video_job: { impact: 'write', resource: 'video-job' },
  // Reading also advances the async job, so it must not fold into a read group.
  // Its resource depends on the `kind` input, which static metadata cannot see.
  get_job_status: { impact: 'write' },
  set_preference: { impact: 'write', resource: 'preference' },
  upsert_character_relation: { impact: 'write', resource: 'relationship' },
  delete_character_relation: { impact: 'write', resource: 'relationship' },
  upsert_set_relation: { impact: 'write', resource: 'relationship' },
  delete_set_relation: { impact: 'write', resource: 'relationship' },
} satisfies Record<string, AgentToolMetadata>

/**
 * Attach metadata to the standard tool set. Optional desktop tools declare
 * metadata in their own definitions and are left untouched here.
 */
export function withToolMetadata(tools: Record<string, Tool>): Record<string, Tool> {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const metadata = TOOL_METADATA[name as keyof typeof TOOL_METADATA]
      return [name, metadata ? { ...tool, metadata } : tool]
    }),
  )
}
