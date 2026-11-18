import { describe, expect, it } from 'vitest'
import { createMemoryEntityStore, DEFAULT_PRODUCTION_SETTINGS } from '@dreamloom/script-core'
import type {
  Character,
  Location,
  ProductionSettings,
  SceneProjection,
  Shot,
} from '@dreamloom/script-core'
import { assembleRollBrief } from '../src/videogen/brief.js'

const linWan: Character = {
  id: 'char_lin',
  name: '林晚',
  color: '#f00',
  avatarAssetId: 'asset_avatar_1',
  appearance: '短发,黑色西装',
  createdAt: 0,
}

const zhouZheng: Character = {
  id: 'char_zhou',
  name: '周正',
  color: '#0f0',
  look: {
    id: 'look_default_char_zhou', name: '默认造型', isDefault: true,
    assets: [{ assetId: 'asset_look_zhou', role: 'reference', sortOrder: 0 }],
  },
  createdAt: 0,
}

const dock: Location = {
  id: 'loc_dock',
  name: '旧货码头',
  description: '铁皮屋顶,昏黄灯泡',
  imageAssetId: 'asset_dock_1',
  createdAt: 0,
}

const store = createMemoryEntityStore({
  characters: { char_lin: linWan, char_zhou: zhouZheng },
  locations: { loc_dock: dock },
})

const scene: SceneProjection = {
  sceneId: 'scene_001' as SceneProjection['sceneId'],
  episodeId: 'episode_001' as SceneProjection['episodeId'],
  headingBlockId: 'block_001' as SceneProjection['headingBlockId'],
  headingText: '内景. 旧货码头 - 夜',
  order: 0,
  intExt: 'INT',
  locationId: 'loc_dock' as SceneProjection['locationId'],
  locationName: '旧货码头',
  timeOfDay: '夜',
  blockIds: [],
  omitted: false,
  warnings: [],
}

function shot(over: Partial<Shot> & Pick<Shot, 'id' | 'order'>): Shot {
  return {
    episodeId: 'episode_001',
    sceneId: 'scene_001',
    description: '',
    createdAt: 0,
    ...over,
  } as Shot
}

const settings: ProductionSettings = { ...DEFAULT_PRODUCTION_SETTINGS, artStyle: '黑色电影' }

describe('assembleRollBrief', () => {
  it('unions mentioned characters across shots, deduped in first-occurrence order', () => {
    const shots = [
      shot({
        id: 'shot_1',
        order: 0,
        description: '林晚冲进码头',
        durationMs: 5000,
        mentions: [
          { characterId: 'char_lin', index: 0 },
          { characterId: 'char_zhou', index: 3 },
        ],
      }),
      shot({
        id: 'shot_2',
        order: 1,
        description: '林晚回头,老周出现',
        durationMs: 4000,
        // 林晚 again (dup) + a deleted entity (skipped).
        mentions: [
          { characterId: 'char_lin', index: 0 },
          { characterId: 'char_gone', index: 5 },
        ],
      }),
    ]
    const brief = assembleRollBrief(scene, shots, store, settings)
    expect(brief.characters).toEqual([
      { characterId: 'char_lin', name: '林晚', appearance: '短发,黑色西装', avatarAssetId: 'asset_avatar_1' },
      { characterId: 'char_zhou', name: '周正', look: { assets: [{ assetId: 'asset_look_zhou', role: 'reference', sortOrder: 0 }] } },
    ])
  })

  it('resolves mixed mentions in the roll timeline, including deleted prop snapshots', () => {
    const mentionStore = createMemoryEntityStore({
      characters: { char_lin: linWan },
      props: {
        prop_compass: { id: 'prop_compass' as never, name: '黄铜罗盘', createdAt: 0 },
      },
    })
    const shots = [
      shot({
        id: 'shot_1',
        order: 0,
        description: '举起,再握住,看向。',
        durationMs: 5000,
        mentions: [
          { propId: 'prop_compass' as never, name: '旧罗盘', index: 2 },
          { propId: 'prop_gone' as never, name: '旧怀表', index: 6 },
          { characterId: 'char_lin', index: 9 },
        ],
      }),
    ]
    const brief = assembleRollBrief(scene, shots, mentionStore, settings)
    expect(brief.shots).toEqual([
      { text: '举起黄铜罗盘,再握住旧怀表,看向林晚。', durationSec: 5, shotId: 'shot_1' },
    ])
    expect(brief.shots?.[0]?.text).not.toContain('prop_compass')
    expect(brief.shots?.[0]?.text).not.toContain('prop_gone')
    expect(brief.shots?.[0]?.text).not.toContain('char_lin')
    expect(brief.characters.map((character) => character.characterId)).toEqual(['char_lin'])
  })

  it('builds the shot timeline (order-sorted text + durationSec + shotId)', () => {
    const shots = [
      shot({ id: 'shot_b', order: 1, description: '第二镜', durationMs: 6500 }),
      shot({ id: 'shot_a', order: 0, description: '第一镜', durationMs: 8500 }),
    ].sort((a, b) => a.order - b.order)
    const brief = assembleRollBrief(scene, shots, store, DEFAULT_PRODUCTION_SETTINGS)
    expect(brief.shots).toEqual([
      { text: '第一镜', durationSec: 8.5, shotId: 'shot_a' },
      { text: '第二镜', durationSec: 6.5, shotId: 'shot_b' },
    ])
  })

  it('carries artStyle only when the production settings set it', () => {
    const shots = [shot({ id: 'shot_1', order: 0, description: '镜', durationMs: 1000 })]
    expect(assembleRollBrief(scene, shots, store, settings).artStyle).toBe('黑色电影')
    expect(
      assembleRollBrief(scene, shots, store, DEFAULT_PRODUCTION_SETTINGS),
    ).not.toHaveProperty('artStyle')
  })

  it('summarizes the scene by its heading and resolves the location when the id resolves', () => {
    const shots = [shot({ id: 'shot_1', order: 0 })]
    const brief = assembleRollBrief(scene, shots, store, DEFAULT_PRODUCTION_SETTINGS)
    expect(brief.shotDescription).toBe('内景. 旧货码头 - 夜')
    expect(brief.location).toEqual({
      name: '旧货码头',
      description: '铁皮屋顶,昏黄灯泡',
      imageAssetId: 'asset_dock_1',
    })
    const orphan = { ...scene, locationId: 'loc_missing' as SceneProjection['locationId'] }
    expect(assembleRollBrief(orphan, shots, store, DEFAULT_PRODUCTION_SETTINGS).location).toBeNull()
    const unbound = { ...scene, locationId: null }
    expect(assembleRollBrief(unbound, shots, store, DEFAULT_PRODUCTION_SETTINGS).location).toBeNull()
  })

  it('treats an unset durationMs as 0 seconds in the timeline', () => {
    const shots = [shot({ id: 'shot_1', order: 0, description: '无时长' })]
    const brief = assembleRollBrief(scene, shots, store, DEFAULT_PRODUCTION_SETTINGS)
    expect(brief.shots?.[0]).toEqual({ text: '无时长', durationSec: 0, shotId: 'shot_1' })
  })
})
