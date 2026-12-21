import { describe, expect, it } from 'vitest'
import {
  CHARACTER_COLOR_PRESETS,
  CharacterSchema,
  SetSchema,
  ProductionRollSchema,
  ShotSchema,
  DramaSnapshotSchema,
  characterColorHex,
  createId,
  pickCharacterColor,
  seedFeatureFilm,
} from '../src/index.js'

describe('script schema', () => {
  it('creates prefix-scoped stable IDs', () => {
    expect(createId('scene')).toMatch(/^scene_[a-z0-9]{12}$/)
  })

  it('accepts a seeded script without entity storage', () => {
    const snapshot = seedFeatureFilm()
    expect(DramaSnapshotSchema.parse(snapshot)).toMatchObject({
      episodes: expect.any(Object),
    })
    expect('entities' in snapshot).toBe(false)
  })

  it('rejects a scene heading without a block ID and scene ID', () => {
    expect(() => DramaSnapshotSchema.parse({ episodes: {} })).toThrow()
  })

  it('character requires color and accepts avatarAssetId', () => {
    expect(CharacterSchema.safeParse({ id: 'c1', name: '甲', createdAt: 0 }).success).toBe(false)
    const ok = CharacterSchema.safeParse({ id: 'c1', name: '甲', color: 'amber', avatarAssetId: 'asset_1', createdAt: 0 })
    expect(ok.success).toBe(true)
  })

  it('character uses the default look DTO and rejects retired styling aliases', () => {
    const look = {
      id: 'look_default_c1',
      name: '默认造型',
      stylingNote: '青色长衫',
      isDefault: true,
      assets: [{ assetId: 'asset_look_1', role: 'reference', sortOrder: 0 }],
    }
    expect(CharacterSchema.parse({ id: 'c1', name: '甲', color: 'amber', look, createdAt: 0 })).toMatchObject({ look })
    for (const field of ['stylingNote', 'stylingAssetId', 'stylingThreeViewAssetId']) {
      expect(CharacterSchema.safeParse({
        id: 'c1', name: '甲', color: 'amber', [field]: field === 'stylingNote' ? '旧字段' : 'asset_old', createdAt: 0,
      }).success).toBe(false)
    }
  })

  it('set accepts image, top-view and multi-view asset ids, rejects groupId', () => {
    const value = {
      id: 'l1', name: '码头', imageAssetId: 'a1', topViewAssetId: 'a2', multiViewAssetId: 'a3',
      groupName: '码头区', createdAt: 0,
    }
    expect(SetSchema.parse(value)).toEqual(value)
    expect(SetSchema.safeParse({ id: 'l1', name: '码头', groupId: 'g1', createdAt: 0 }).success).toBe(false)
  })

  it('normalizes a legacy scene heading locationId to setId', () => {
    const snapshot = seedFeatureFilm()
    const episode = Object.values(snapshot.episodes)[0]!
    const heading = episode.blocks.find((block) => block.type === 'sceneHeading')!
    Reflect.deleteProperty(heading, 'setId')
    Object.assign(heading, { locationId: 'location_legacy' })
    const restored = DramaSnapshotSchema.parse(snapshot)
    const restoredHeading = Object.values(restored.episodes)[0]!.blocks.find((block) => block.type === 'sceneHeading')!
    expect(restoredHeading.setId).toBe('location_legacy')
    expect(restoredHeading).not.toHaveProperty('locationId')
  })
})

describe('角色颜色色板', () => {
  it('预设名字与 hex 唯一,且每个预设都能解析出自己的颜色', () => {
    const names = CHARACTER_COLOR_PRESETS.map((p) => p.name)
    const hexes = CHARACTER_COLOR_PRESETS.map((p) => p.hex)
    expect(new Set(names).size).toBe(names.length)
    expect(new Set(hexes).size).toBe(hexes.length)
    for (const preset of CHARACTER_COLOR_PRESETS) {
      expect(characterColorHex(preset.name)).toBe(preset.hex)
    }
  })

  it('色板总数为 28——角色编辑抽屉每排 14 个,正好撑满两排', () => {
    expect(CHARACTER_COLOR_PRESETS).toHaveLength(28)
  })

  it('pickCharacterColor 优先选未占用色,全部占用时回落随机色', () => {
    const presetNames = CHARACTER_COLOR_PRESETS.map((p) => p.name)
    // 已占用 27 个 → 必定选剩下的那个
    const onlyFresh = presetNames.filter((n) => n !== 'olive')
    expect(pickCharacterColor(onlyFresh, () => 0)).toBe('olive')
    // 全部占用 → 从整个色板随机(用 rng 定位)
    expect(pickCharacterColor(presetNames, () => 0.5)).toBe(
      CHARACTER_COLOR_PRESETS[Math.floor(0.5 * CHARACTER_COLOR_PRESETS.length)]!.name,
    )
    // 返回值永远是合法预设名
    for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
      expect(presetNames).toContain(pickCharacterColor([], () => r))
    }
  })
})

describe('production roll reference schema', () => {
  it('keeps old rolls mode-less and strips legacy in-node reference assets', () => {
    const oldRoll = {
      id: 'roll_1',
      episodeId: 'episode_1',
      sceneId: 'scene_1',
      order: 0,
      createdAt: 0,
    }
    expect(ProductionRollSchema.parse(oldRoll).referenceMode).toBeUndefined()
    // 显性 = 画布可见;旧版本写入的节点内参考资源不再保留,解析时剔除。
    const parsed = ProductionRollSchema.parse({
      ...oldRoll,
      referenceMode: 'manual',
      referenceAssets: [{ assetId: 'a1', label: '角色' }],
    })
    expect(parsed).not.toHaveProperty('referenceAssets')
  })
})

describe('production roll added nodes schema', () => {
  it('round-trips manually added reference node ids and keeps old rolls unset', () => {
    const oldRoll = {
      id: 'roll_1',
      episodeId: 'episode_1',
      sceneId: 'scene_1',
      order: 0,
      createdAt: 0,
    }
    expect(ProductionRollSchema.parse(oldRoll).addedNodeIds).toBeUndefined()
    expect(
      ProductionRollSchema.parse({
        ...oldRoll,
        addedNodeIds: ['character:char_1', 'prop:prop_1', 'set:loc_1'],
      }).addedNodeIds,
    ).toEqual(['character:char_1', 'prop:prop_1', 'set:loc_1'])
  })
})

describe('production roll shoot settings schema', () => {
  it('keeps old rolls unset and round-trips independent optional shoot overrides', () => {
    const oldRoll = {
      id: 'roll_1',
      episodeId: 'episode_1',
      sceneId: 'scene_1',
      order: 0,
      createdAt: 0,
    }
    const parsedOld = ProductionRollSchema.parse(oldRoll)
    expect(parsedOld.artStyle).toBeUndefined()
    expect(parsedOld.aspectRatio).toBeUndefined()
    expect(parsedOld.resolution).toBeUndefined()
    expect(parsedOld.productionLevel).toBeUndefined()
    expect(parsedOld.useStoryboardReference).toBeUndefined()

    expect(
      ProductionRollSchema.parse({
        ...oldRoll,
        artStyle: '',
        aspectRatio: '9:16',
        resolution: '4k',
        productionLevel: 'ultra',
        useStoryboardReference: false,
      }),
    ).toMatchObject({
      artStyle: '',
      aspectRatio: '9:16',
      resolution: '4k',
      productionLevel: 'ultra',
      useStoryboardReference: false,
    })
  })
})

describe('shot schema', () => {
  it('parses a full shot and a minimal shot', () => {
    const full = ShotSchema.parse({
      id: 'shot_000000000001',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 0,
      framing: '中近景 (MCU)',
      angle: '平视',
      movement: '固定',
      lens: '50mm',
      durationMs: 4000,
      description: '50mm 固定中近景。',
      assetId: 'asset_x',
      createdAt: 0,
    })
    expect(full.framing).toBe('中近景 (MCU)')
    const minimal = ShotSchema.parse({
      id: 'shot_000000000002',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 1,
      description: '',
      createdAt: 0,
    })
    expect(minimal.assetId).toBeUndefined()
  })

  it('shot schema accepts optional character mentions', () => {
    const shot = ShotSchema.parse({
      id: 'shot_1',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 0,
      description: '雨水顺着铁皮屋顶滴落',
      mentions: [{ characterId: 'character_001', index: 2 }],
      createdAt: 0,
    })
    expect(shot.mentions).toEqual([{ characterId: 'character_001', index: 2 }])

    const minimal = ShotSchema.parse({
      id: 'shot_2',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 1,
      description: '',
      createdAt: 0,
    })
    expect(minimal.mentions).toBeUndefined()
  })

  it('shot schema accepts prop mentions with a name snapshot', () => {
    const shot = ShotSchema.parse({
      id: 'shot_1',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 0,
      description: '拿起旧怀表并看向老周',
      mentions: [{ propId: 'prop_1', name: '旧怀表', index: 2 }],
      createdAt: 0,
    })
    expect(shot.mentions).toEqual([{ propId: 'prop_1', name: '旧怀表', index: 2 }])
  })

  it('drama snapshot parses with and without shots (backward compat)', () => {
    const bare = DramaSnapshotSchema.parse(seedFeatureFilm())
    expect(bare.shots).toBeUndefined()
    const withShots = DramaSnapshotSchema.parse({
      ...seedFeatureFilm(),
      shots: {
        shot_1: {
          id: 'shot_1',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          order: 0,
          description: '',
          createdAt: 0,
        },
      },
    })
    expect(Object.keys(withShots.shots ?? {})).toEqual(['shot_1'])
  })
})
