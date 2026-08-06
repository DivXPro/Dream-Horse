import type { WorkspaceSnapshot } from './schema.js'

/**
 * Immutable, deterministic feature-film fixture shared by unit tests, the
 * Playground scenarios, and the Web product app. All IDs are fixed so tests can
 * assert against `scene_001`, `block_003`, `character_001`, and friends.
 *
 * Layout: 3 scenes, 10 blocks, 2 locations, 1 character, 1 prop.
 */
export function seedFeatureFilm(): WorkspaceSnapshot {
  return {
    workspaceId: 'workspace_fixture',
    episodes: {
      episode_001: {
        episodeId: 'episode_001',
        title: '暗河',
        blocks: [
          {
            type: 'sceneHeading',
            blockId: 'block_001',
            sceneId: 'scene_001',
            intExt: 'INT',
            locationId: 'location_001',
            timeOfDay: '夜',
            status: 'draft',
            text: '内景. 旧货码头仓库 - 夜',
          },
          {
            type: 'action',
            blockId: 'block_002',
            text: '雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。',
          },
          {
            type: 'characterCue',
            blockId: 'block_003',
            characterId: 'character_001',
            text: '林萧',
          },
          {
            type: 'dialogue',
            blockId: 'block_004',
            text: '我被跟踪了。',
          },
          {
            type: 'sceneHeading',
            blockId: 'block_005',
            sceneId: 'scene_002',
            intExt: 'EXT',
            locationId: 'location_002',
            timeOfDay: '日',
            status: 'draft',
            text: '外景. 茶馆后门 - 日',
          },
          {
            type: 'action',
            blockId: 'block_006',
            text: '一只花猫从门缝里探出头来。',
          },
          {
            type: 'sceneHeading',
            blockId: 'block_007',
            sceneId: 'scene_003',
            intExt: 'INT',
            locationId: 'location_001',
            timeOfDay: '黄昏',
            status: 'draft',
            text: '内景. 旧货码头仓库 - 黄昏',
          },
          {
            type: 'characterCue',
            blockId: 'block_008',
            characterId: 'character_001',
            text: '林萧',
          },
          {
            type: 'parenthetical',
            blockId: 'block_009',
            text: '低声',
          },
          {
            type: 'dialogue',
            blockId: 'block_010',
            text: '再会。',
          },
        ],
      },
    },
    entities: {
      characters: {
        character_001: { id: 'character_001', name: '林萧', createdAt: 0 },
      },
      locations: {
        location_001: { id: 'location_001', name: '旧货码头', createdAt: 0 },
        location_002: { id: 'location_002', name: '茶馆后门', createdAt: 0 },
      },
      props: {
        prop_001: { id: 'prop_001', name: '怀表', createdAt: 0 },
      },
    },
  }
}
