import { describe, expect, test } from 'vitest'
import { createMemoryEntityDictionary } from '@dreamloom/script-core'
import type { Character, CharacterId, Set, SetId, Prop, PropId, Shot } from '@dreamloom/script-core'
import {
  collectProductionShotReferences,
  collectRollReferences,
  collectStoryboardReferences,
  shotMentionedCharacters,
  shotPromptText,
} from './references.js'

const character = (id: string, name: string, assets: { avatar?: string; styling?: string; threeView?: string } = {}): Character => ({
  id: id as CharacterId,
  name,
  color: 'slate',
  ...(assets.avatar ? { avatarAssetId: assets.avatar } : {}),
  ...(assets.styling || assets.threeView ? {
    look: {
      id: `look_default_${id}`, name: '默认造型', isDefault: true,
      assets: [
        ...(assets.styling ? [{ assetId: assets.styling, role: 'reference' as const, sortOrder: 0 }] : []),
        ...(assets.threeView ? [{ assetId: assets.threeView, role: 'three_view' as const, sortOrder: 1 }] : []),
      ],
    },
  } : {}),
  createdAt: 1,
})

const prop = (id: string, name: string): Prop => ({
  id: id as PropId,
  name,
  createdAt: 1,
})

const set = (
  id: string,
  name: string,
  imageAssetId?: string,
  multiViewAssetId?: string,
  topViewAssetId?: string,
): Set => ({
  id: id as SetId,
  name,
  ...(imageAssetId ? { imageAssetId } : {}),
  ...(multiViewAssetId ? { multiViewAssetId } : {}),
  ...(topViewAssetId ? { topViewAssetId } : {}),
  createdAt: 1,
})

const shot = (description: string, mentions: Shot['mentions'] = []): Shot => ({
  id: 'shot_1' as Shot['id'],
  episodeId: 'episode_1' as Shot['episodeId'],
  sceneId: 'scene_1' as Shot['sceneId'],
  order: 0,
  description,
  mentions,
  createdAt: 1,
})

describe('collectStoryboardReferences', () => {
  test('布景优先,其后每角色形象图 → 定妆照,labels 与 ids 同序', () => {
    const { ids, labels } = collectStoryboardReferences(set('loc_1', '旧货码头', 'asset_loc'), [
      character('char_1', '老周', { avatar: 'asset_a1', styling: 'asset_s1' }),
      character('char_2', '阿黎', { avatar: 'asset_a2' }),
    ])
    expect(ids).toEqual(['asset_loc', 'asset_a1', 'asset_s1', 'asset_a2'])
    expect(labels).toEqual(['布景「旧货码头」堪景图', '角色「老周」形象图', '角色「老周」定妆照', '角色「阿黎」形象图'])
  })

  test('布景有俯视图时排在多视角后提交，labels 与 ids 同序', () => {
    const { ids, labels, note } = collectStoryboardReferences(
      set('loc_1', '旧货码头', 'asset_loc', 'asset_multi', 'asset_top'),
      [character('char_1', '老周', { avatar: 'asset_a1', styling: 'asset_s1' })],
    )
    expect(ids).toEqual(['asset_loc', 'asset_multi', 'asset_top', 'asset_a1', 'asset_s1'])
    expect(labels).toEqual([
      '布景「旧货码头」堪景图',
      '布景「旧货码头」多视角图(空间结构与机位关系参考)',
      '布景「旧货码头」俯视布局图(平面结构与动线参考)',
      '角色「老周」形象图',
      '角色「老周」定妆照',
    ])
    expect(note).toBe('布景多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。')
  })

  test('多视角被参考上限截掉时不添加对应说明', () => {
    const { ids, note } = collectStoryboardReferences(
      set('loc_1', '旧货码头', 'asset_loc', 'asset_multi'),
      [],
      1,
    )
    expect(ids).toEqual(['asset_loc'])
    expect(note).toBeUndefined()
  })

  test('缺图/缺布景时跳过对应槽位', () => {
    const { ids, labels } = collectStoryboardReferences(null, [character('char_1', '老周')])
    expect(ids).toEqual([])
    expect(labels).toEqual([])
  })

  test('超过 maxReferences 按优先级丢弃', () => {
    const { ids, labels } = collectStoryboardReferences(
      set('loc_1', '旧货码头', 'asset_loc'),
      [
        character('char_1', '老周', { avatar: 'asset_a1', styling: 'asset_s1' }),
        character('char_2', '阿黎', { avatar: 'asset_a2', styling: 'asset_s2' }),
      ],
      3,
    )
    expect(ids).toEqual(['asset_loc', 'asset_a1', 'asset_s1'])
    expect(labels).toHaveLength(3)
  })

  test('参考槽位不足时按主图、多视角、俯视图、角色的顺序截断', () => {
    const { ids, labels } = collectStoryboardReferences(
      set('loc_1', '旧货码头', 'asset_loc', 'asset_multi', 'asset_top'),
      [character('char_1', '老周', { avatar: 'asset_a1' })],
      3,
    )
    expect(ids).toEqual(['asset_loc', 'asset_multi', 'asset_top'])
    expect(labels).toHaveLength(3)
  })
})

describe('collectProductionShotReferences', () => {
  test('prefers the three-view over a legacy styling photo and keeps the single-character instruction', () => {
    const cast = character('char_1', '老周', { avatar: 'avatar', styling: 'front', threeView: 'three' })
    const dictionary = createMemoryEntityDictionary({ characters: { char_1: cast } })
    const references = collectProductionShotReferences({
      sets: [], mentions: [{ characterId: cast.id, index: 0 }], dictionary, maxReferences: 2,
    })
    expect(references.ids).toEqual(['avatar', 'three'])
    expect(references.labels).toEqual(['角色「老周」形象图', '角色「老周」三视图'])
    expect(references.note).toContain('每个角色在镜头画面中只出现一次')
    expect(collectRollReferences({ references: { sets: [], characters: [cast], props: [] } }).ids).toEqual(['avatar', 'three'])
  })

  test('uses the screenplay language for production storyboard references', () => {
    const dictionary = createMemoryEntityDictionary({
      props: { prop_1: { ...prop('prop_1', 'Compass'), imageAssetId: 'asset_prop' } },
    })
    const { labels, note } = collectProductionShotReferences({
      contentLanguage: 'en',
      sets: [set('set_1', 'Pier', 'asset_set', 'asset_multi')],
      mentions: [{ propId: 'prop_1' as PropId, name: 'Compass', index: 0 }],
      dictionary,
      maxReferences: 3,
    })
    expect(labels).toEqual([
      'Set scouting image for "Pier"',
      'Multi-view image of "Pier" (spatial layout and camera positions)',
      'Prop concept image for "Compass"',
    ])
    expect(note).toContain('Use the set multi-view image only as a spatial reference')
  })

  test('布景卡全部图片优先，其后按当镜 @ 位置收集角色和道具', () => {
    const dictionary = createMemoryEntityDictionary({
      characters: {
        char_1: character('char_1', '老周', { avatar: 'asset_avatar', styling: 'asset_styling' }),
        char_2: character('char_2', '阿黎', { avatar: 'asset_unmentioned' }),
      },
      props: {
        prop_1: { ...prop('prop_1', '旧怀表'), imageAssetId: 'asset_watch' },
        prop_2: { ...prop('prop_2', '雨伞'), imageAssetId: 'asset_avatar' },
      },
    })
    const mentions: Shot['mentions'] = [
      { characterId: 'char_1' as CharacterId, index: 4 },
      { propId: 'prop_1' as PropId, name: '旧名字', index: 0 },
      { characterId: 'char_1' as CharacterId, index: 2 },
      { propId: 'prop_2' as PropId, name: '雨伞', index: 5 },
      { characterId: 'char_gone' as CharacterId, index: 1 },
      { propId: 'prop_gone' as PropId, name: '已删除', index: 3 },
    ]

    expect(
      collectProductionShotReferences({
        sets: [set('set_1', '码头', 'asset_set', 'asset_set_multi', 'asset_set_top')],
        mentions,
        dictionary,
        maxReferences: 10,
      }),
    ).toEqual({
      ids: ['asset_set', 'asset_set_multi', 'asset_set_top', 'asset_watch', 'asset_avatar', 'asset_styling'],
      labels: [
        '布景「码头」堪景图',
        '布景「码头」多视角图(空间结构与机位关系参考)',
        '布景「码头」俯视布局图(平面结构与动线参考)',
        '道具「旧怀表」设定图',
        '角色「老周」形象图',
        '角色「老周」定妆照',
      ],
      characters: ['老周'],
      truncated: false,
      note: '布景多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。',
    })
  })

  test('布景卡与 @ 素材按 assetId 去重并一起截断', () => {
    const dictionary = createMemoryEntityDictionary({
      characters: {
        char_1: character('char_1', '老周', { avatar: 'asset_avatar' }),
      },
      props: {
        prop_1: { ...prop('prop_1', '旧怀表'), imageAssetId: 'asset_watch' },
      },
    })
    const result = collectProductionShotReferences({
      sets: [set('set_1', '码头', 'asset_avatar', 'asset_set_multi', 'asset_set_top')],
      mentions: [
        { characterId: 'char_1' as CharacterId, index: 0 },
        { propId: 'prop_1' as PropId, name: '旧怀表', index: 2 },
      ],
      dictionary,
      maxReferences: 3,
    })
    expect(result).toEqual({
      ids: ['asset_avatar', 'asset_set_multi', 'asset_set_top'],
      labels: [
        '布景「码头」堪景图',
        '布景「码头」多视角图(空间结构与机位关系参考)',
        '布景「码头」俯视布局图(平面结构与动线参考)',
      ],
      characters: ['老周'],
      truncated: true,
      note: '布景多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。',
    })
  })
})

describe('shotMentionedCharacters', () => {
  test('按 mention 在描述中的出现顺序去重', () => {
    const dictionary = createMemoryEntityDictionary({
      characters: {
        char_1: character('char_1', '老周'),
        char_2: character('char_2', '阿黎'),
      },
    })
    const s = shot('甲乙丙', [
      { characterId: 'char_2' as CharacterId, index: 2 },
      { characterId: 'char_1' as CharacterId, index: 0 },
      { characterId: 'char_2' as CharacterId, index: 1 },
    ])
    expect(shotMentionedCharacters(s, dictionary).map((c) => c.name)).toEqual(['老周', '阿黎'])
  })

  test('字典里已删除的角色跳过', () => {
    const dictionary = createMemoryEntityDictionary({ characters: {} })
    const s = shot('甲', [{ characterId: 'char_gone' as CharacterId, index: 0 }])
    expect(shotMentionedCharacters(s, dictionary)).toEqual([])
  })

  test('prop mentions never enter the character list', () => {
    const dictionary = createMemoryEntityDictionary({
      characters: { char_1: character('char_1', '老周') },
      props: { prop_1: prop('prop_1', '旧怀表') },
    })
    const s = shot('甲拿起乙', [
      { propId: 'prop_1' as PropId, name: '旧怀表', index: 1 },
      { characterId: 'char_1' as CharacterId, index: 0 },
    ])
    expect(shotMentionedCharacters(s, dictionary).map((c) => c.id)).toEqual(['char_1'])
  })
})

describe('shotPromptText', () => {
  test('按 mention 偏移把角色真名插回文本(零宽 mention 不占字符)', () => {
    const dictionary = createMemoryEntityDictionary({
      characters: { char_1: character('char_1', '老周') },
    })
    const s = shot('提灯穿过集装箱迷宫,回身望向码头。', [{ characterId: 'char_1' as CharacterId, index: 0 }])
    expect(shotPromptText(s, dictionary)).toBe('老周提灯穿过集装箱迷宫,回身望向码头。')
  })

  test('多个 mention 按偏移顺序插入;无 mention 原样返回', () => {
    const dictionary = createMemoryEntityDictionary({
      characters: {
        char_1: character('char_1', '老周'),
        char_2: character('char_2', '阿黎'),
      },
    })
    const s = shot('与对峙,海风卷起衣角。', [
      { characterId: 'char_2' as CharacterId, index: 1 },
      { characterId: 'char_1' as CharacterId, index: 0 },
    ])
    expect(shotPromptText(s, dictionary)).toBe('老周与阿黎对峙,海风卷起衣角。')
    expect(shotPromptText(shot('空镜:雨中的霓虹招牌。'), dictionary)).toBe('空镜:雨中的霓虹招牌。')
  })

  test('mixed mentions insert current character and prop names at zero-width offsets', () => {
    const dictionary = createMemoryEntityDictionary({
      characters: { char_1: character('char_1', '老周') },
      props: { prop_1: prop('prop_1', '黄铜罗盘') },
    })
    const s = shot('握着,看向。', [
      { propId: 'prop_1' as PropId, name: '旧快照名', index: 0 },
      { characterId: 'char_1' as CharacterId, index: 3 },
    ])
    expect(shotPromptText(s, dictionary)).toBe('黄铜罗盘握着,老周看向。')
  })

  test('a deleted prop falls back to its mention name snapshot', () => {
    const dictionary = createMemoryEntityDictionary({ props: {} })
    const s = shot('落在桌上。', [{ propId: 'prop_gone' as PropId, name: '旧怀表', index: 0 }])
    expect(shotPromptText(s, dictionary)).toBe('旧怀表落在桌上。')
  })

  test('已删除的角色插入空串(名字由参考图说明兜底)', () => {
    const dictionary = createMemoryEntityDictionary({ characters: {} })
    const s = shot('推门而入。', [{ characterId: 'char_gone' as CharacterId, index: 0 }])
    expect(shotPromptText(s, dictionary)).toBe('推门而入。')
  })
})

describe('collectRollReferences (制片显性参考)', () => {
  test('画布可见实体按 布景 → 角色 → 道具 顺序,按 assetId 去重', () => {
    const result = collectRollReferences({
      references: {
        sets: [set('loc_1', '旧货码头', 'asset_loc', 'asset_multi', 'asset_top')],
        characters: [character('char_1', '林萧', { avatar: 'asset_avatar', styling: 'asset_styling' })],
        props: [{ ...prop('prop_1', '黄铜罗盘'), imageAssetId: 'asset_prop' }],
      },
    })
    expect(result.ids).toEqual([
      'asset_loc',
      'asset_multi',
      'asset_top',
      'asset_avatar',
      'asset_styling',
      'asset_prop',
    ])
    expect(result.labels).toEqual([
      '布景「旧货码头」堪景图',
      '布景「旧货码头」多视角图(空间结构与机位关系参考)',
      '布景「旧货码头」俯视布局图(平面结构与动线参考)',
      '角色「林萧」形象图',
      '角色「林萧」定妆照',
      '道具「黄铜罗盘」设定图',
    ])
    expect(result.note).toContain('多视角图仅作空间参考')
    expect(result.truncated).toBe(false)
  })

  test('没有图片的实体不产生参考;无多视角时无 note', () => {
    const result = collectRollReferences({
      references: {
        sets: [set('loc_1', '空地')],
        characters: [character('char_1', '林萧')],
        props: [prop('prop_1', '罗盘')],
      },
    })
    expect(result.ids).toEqual([])
    expect(result.note).toBeUndefined()
  })

  test('超过上限按顺序截断并标记 truncated', () => {
    const result = collectRollReferences({
      references: {
        sets: [set('loc_1', '码头', 'asset_loc')],
        characters: [character('char_1', '林萧', { avatar: 'asset_avatar', styling: 'asset_styling' })],
        props: [],
      },
      maxReferences: 2,
    })
    expect(result.ids).toEqual(['asset_loc', 'asset_avatar'])
    expect(result.truncated).toBe(true)
  })

  test('额外图片排在实体之后,与实体去重并在截断时保持标签同序', () => {
    const result = collectRollReferences({
      references: {
        sets: [],
        characters: [character('char_1', '林萧', { avatar: 'asset_avatar' })],
        props: [{ ...prop('prop_1', '黄铜罗盘'), imageAssetId: 'asset_prop' }],
      },
      extraImages: [
        { assetId: 'asset_avatar', label: '图片 1' },
        { assetId: 'asset_extra_2', label: '图片 2' },
        { assetId: 'asset_extra_3', label: '图片 3' },
      ],
      maxReferences: 3,
    })
    expect(result.ids).toEqual(['asset_avatar', 'asset_prop', 'asset_extra_2'])
    expect(result.labels).toEqual(['角色「林萧」形象图', '道具「黄铜罗盘」设定图', '图片 2'])
    expect(result.truncated).toBe(true)
  })
})
