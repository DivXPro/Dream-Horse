import { describe, expect, it } from 'vitest'
import { createMemoryEntityStore, type Character, type Set, type Shot } from '@dreamloom/script-core'
import { assembleVideoBrief } from '../src/videogen/brief.js'

const linWan: Character = {
  id: 'char_lin',
  name: '林晚',
  color: '#f00',
  avatarAssetId: 'asset_avatar_1',
  bio: '科技公司创始人',
  appearance: '短发,黑色西装',
  look: {
    id: 'look_default_char_lin', name: '默认造型', stylingNote: '冷色调妆容', isDefault: true,
    assets: [{ assetId: 'asset_look_1', role: 'reference', sortOrder: 0 }],
  },
  age: 32,
  gender: 'female',
  occupation: 'CEO',
  createdAt: 0,
}

const zhouZheng: Character = {
  id: 'char_zhou',
  name: '周正',
  color: '#0f0',
  appearance: '高瘦,戴眼镜\n[呈现] 均匀纯色背景。头肩特写，肩颈自然露出。',
  createdAt: 0,
}

const meetingRoom: Set = {
  id: 'loc_meeting',
  name: '会议室',
  description: '落地玻璃窗,长桌',
  imageAssetId: 'asset_loc_1',
  createdAt: 0,
}

const store = createMemoryEntityStore({
  characters: { char_lin: linWan, char_zhou: zhouZheng },
  sets: { loc_meeting: meetingRoom },
  props: {
    prop_watch: { id: 'prop_watch' as never, name: '怀表', createdAt: 0 },
  },
})

const baseShot: Shot = {
  id: 'shot_1',
  episodeId: 'episode_001',
  sceneId: 'scene_001',
  order: 0,
  framing: '中景',
  angle: '平视',
  movement: '推',
  lens: '35mm',
  description: '冲进会议室',
  mentions: [
    { characterId: 'char_lin', index: 0 },
    { characterId: 'char_zhou', index: 1 },
  ],
  createdAt: 0,
}

describe('assembleVideoBrief', () => {
  it('maps mentions to characters in order with full fields', () => {
    const brief = assembleVideoBrief(baseShot, 'loc_meeting', store)
    expect(brief.shotDescription).toBe('林晚冲周正进会议室')
    expect(brief.characters).toEqual([
      {
        characterId: 'char_lin',
        name: '林晚',
        appearance: '短发,黑色西装',
        bio: '科技公司创始人',
        look: { stylingNote: '冷色调妆容', assets: [{ assetId: 'asset_look_1', role: 'reference', sortOrder: 0 }] },
        gender: 'female',
        age: 32,
        occupation: 'CEO',
        avatarAssetId: 'asset_avatar_1',
      },
      { characterId: 'char_zhou', name: '周正', appearance: '高瘦,戴眼镜' },
    ])
    expect(brief.set).toEqual({
      name: '会议室',
      description: '落地玻璃窗,长桌',
      imageAssetId: 'asset_loc_1',
    })
    expect(brief.camera).toEqual({ framing: '中景', angle: '平视', movement: '推', lens: '35mm' })
  })

  it('skips mentions whose character was deleted, keeps the rest in order', () => {
    const shot: Shot = {
      ...baseShot,
      mentions: [
        { characterId: 'char_gone', index: 0 },
        { characterId: 'char_zhou', index: 1 },
        { characterId: 'char_lin', index: 2 },
      ],
    }
    const brief = assembleVideoBrief(shot, null, store)
    expect(brief.characters.map((c) => c.name)).toEqual(['周正', '林晚'])
  })

  it('dedupes repeated mentions of the same character (first occurrence wins)', () => {
    const shot: Shot = {
      ...baseShot,
      mentions: [
        { characterId: 'char_lin', index: 0 },
        { characterId: 'char_zhou', index: 2 },
        { characterId: 'char_lin', index: 5 },
      ],
    }
    const brief = assembleVideoBrief(shot, null, store)
    expect(brief.characters.map((c) => c.name)).toEqual(['林晚', '周正'])
  })

  it('prefers the three-view sheet over a legacy styling photo in the video brief', () => {
    const character: Character = {
      ...linWan,
      id: 'char_lin_three_view',
      look: {
        ...linWan.look!,
        assets: [
          { assetId: 'asset_look_1', role: 'reference', sortOrder: 0 },
          { assetId: 'asset_three_view_1', role: 'three_view', sortOrder: 1 },
        ],
      },
    }
    const brief = assembleVideoBrief(
      { ...baseShot, mentions: [{ characterId: character.id, index: 0 }] },
      null,
      createMemoryEntityStore({ characters: { [character.id]: character } }),
    )
    expect(brief.characters[0]?.look?.assets).toEqual([
      { assetId: 'asset_three_view_1', role: 'three_view', sortOrder: 0 },
    ])
  })

  it('resolves mixed character and prop mentions in generation text without leaking ids', () => {
    const shot: Shot = {
      ...baseShot,
      description: '拿起,转身走向。',
      mentions: [
        { propId: 'prop_gone', name: '旧怀表', index: 2 },
        { characterId: 'char_lin', index: 7 },
      ],
    }
    const brief = assembleVideoBrief(shot, null, store)
    expect(brief.shotDescription).toBe('拿起旧怀表,转身走向林晚。')
    expect(brief.shotDescription).not.toContain('prop_gone')
    expect(brief.shotDescription).not.toContain('char_lin')
    expect(brief.characters.map((character) => character.characterId)).toEqual(['char_lin'])
  })

  it('skips prop mentions instead of treating them as characters', () => {
    const shot: Shot = {
      ...baseShot,
      mentions: [
        { propId: 'prop_watch', name: '怀表', index: 0 },
        { characterId: 'char_zhou', index: 1 },
      ],
    }
    const brief = assembleVideoBrief(shot, null, store)
    expect(brief.characters.map((c) => c.characterId)).toEqual(['char_zhou'])
  })

  it('resolves the set only when the id resolves to an entity', () => {
    expect(assembleVideoBrief(baseShot, 'loc_meeting', store).set?.name).toBe('会议室')
    expect(assembleVideoBrief(baseShot, null, store).set).toBeNull()
    expect(assembleVideoBrief(baseShot, 'loc_missing', store).set).toBeNull()
  })

  it('omits unset camera terms and tolerates a shot without mentions', () => {
    const shot: Shot = { ...baseShot, framing: undefined, angle: undefined, lens: undefined, mentions: undefined }
    const brief = assembleVideoBrief(shot, null, store)
    expect(brief.camera).toEqual({ movement: '推' })
    expect(brief.characters).toEqual([])
  })
})
