import { describe, expect, test } from 'vitest'
import { CHARACTER_COLOR_PRESETS, createId, createMemoryEntityStore, createDramaSession, seedFeatureFilm, seedFeatureFilmEntities } from '@dreamloom/script-core'
import type { ProductionRoll, ProductionShot } from '@dreamloom/script-core'
import type { AppRuntime } from '../runtime.js'
import { getI18n, initI18n } from '../i18n/index.js'
import { errorText, UiError } from '../i18n/ui-error.js'
import { CLIENT_TOOL_NAMES, dispatchClientToolCall } from './client-tools.js'
import { HistoryRecorder } from './history/recorder.js'
import type { HistoryBatchPayload } from './history/api.js'

function makeRuntime(withEntities = false): AppRuntime {
  return {
    dramaId: 'dreamloom',
    session: createDramaSession({ ...seedFeatureFilm(), dramaId: 'dreamloom' }),
    entityStore: createMemoryEntityStore(withEntities ? seedFeatureFilmEntities() : undefined),
    assetStore: undefined as never,
    persistence: undefined as never,
  }
}

function addProductionRoll(runtime: AppRuntime): ProductionRoll {
  const roll: ProductionRoll = {
    id: createId('proll') as ProductionRoll['id'],
    episodeId: 'episode_001' as ProductionRoll['episodeId'],
    sceneId: 'scene_001' as ProductionRoll['sceneId'],
    order: 0,
    createdAt: 1,
  }
  runtime.session.upsertProductionRoll(roll)
  return roll
}

describe('client script tools', () => {
  test('read_script projects episodes with scenes and blocks', async () => {
    const runtime = makeRuntime()
    const out = (await dispatchClientToolCall(runtime, 'read_script', {})) as {
      episodes: { episodeId: string; title: string; scenes: { sceneId: string; heading: string; omitted: boolean; blocks: { blockId: string; type: string; text: string }[] }[] }[]
    }
    expect(out.episodes.length).toBeGreaterThan(0)
    const first = out.episodes[0]!
    expect(first.title.length).toBeGreaterThan(0)
    expect(first.scenes.length).toBeGreaterThan(0)
    expect(first.scenes[0]!.heading.length).toBeGreaterThan(0)
    expect(first.scenes[0]!.omitted).toBe(false)
  })

  test('read_script resolves cue names from the entity dictionary', async () => {
    const runtime = makeRuntime(true)
    const readCueText = async () => {
      const out = (await dispatchClientToolCall(runtime, 'read_script', {})) as {
        episodes: { scenes: { blocks: { blockId: string; type: string; text: string }[] }[] }[]
      }
      return out.episodes[0]!.scenes
        .flatMap((scene) => scene.blocks)
        .find((block) => block.blockId === 'block_003')!.text
    }

    expect(await readCueText()).toBe('林萧')

    runtime.entityStore.upsertCharacter({
      id: 'character_001' as never,
      name: '沈青',
      color: 'amber',
      createdAt: 0,
    })
    expect(await readCueText()).toBe('沈青')

    runtime.entityStore.deleteCharacter('character_001' as never)
    expect(await readCueText()).toBe('未知角色')
  })

  test('create_scene then read_script shows the new scene', async () => {
    const runtime = makeRuntime()
    const before = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { episodeId: string; scenes: unknown[] }[] }
    const episodeId = before.episodes[0]!.episodeId
    const count = before.episodes[0]!.scenes.length
    const created = (await dispatchClientToolCall(runtime, 'create_scene', {
      episodeId,
      intExt: 'INT',
      timeOfDay: '夜',
      location: '仓库',
    })) as { sceneId: string }
    expect(created.sceneId.length).toBeGreaterThan(0)
    const after = (await dispatchClientToolCall(runtime, 'read_script', { episodeId })) as { episodes: { scenes: { heading: string }[] }[] }
    expect(after.episodes[0]!.scenes.length).toBe(count + 1)
    expect(after.episodes[0]!.scenes.at(-1)!.heading).toContain('仓库')
    // 地点落进场地字典并关联到场景(导入纯文本剧本后地点段不为空)。
    const location = runtime.entityStore.getLocations().find((l) => l.name === '仓库')
    expect(location).toBeDefined()
    expect(runtime.session.getScene(created.sceneId as never)?.locationId).toBe(location!.id)
  })

  test('create_storyboard_shots batch-writes shots readable via get_shots_by_scene', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { episodeId: string; scenes: { sceneId: string }[] }[] }
    const { episodeId } = read.episodes[0]!
    const { sceneId } = read.episodes[0]!.scenes[0]!
    const out = (await dispatchClientToolCall(runtime, 'create_storyboard_shots', {
      episodeId,
      sceneId,
      shots: [
        { description: '码头全景,雾中吊机剪影', framing: '远景', durationMs: 4000 },
        { description: '老周提灯穿过集装箱迷宫', framing: '中景', movement: '跟' },
      ],
    })) as { shotIds: string[] }
    expect(out.shotIds).toHaveLength(2)
    const shots = (await dispatchClientToolCall(runtime, 'get_shots_by_scene', { sceneId })) as { shots: { description: string; framing?: string }[] }
    expect(shots.shots.map((s) => s.description)).toContain('码头全景,雾中吊机剪影')
    // Agent 传的短名在入库时归一化为 canonical 选项(带景别缩写后缀),
    // 否则展示层映射不到、英文界面会露中文。
    expect(shots.shots[0]!.framing).toBe('远景 (LS)')
  })

  test('update_storyboard_shot 局部更新,未传字段原样保留', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { episodeId: string; scenes: { sceneId: string }[] }[] }
    const { episodeId } = read.episodes[0]!
    const { sceneId } = read.episodes[0]!.scenes[0]!
    const created = (await dispatchClientToolCall(runtime, 'create_storyboard_shots', {
      episodeId,
      sceneId,
      shots: [{ description: '码头全景', framing: '远景', durationMs: 4000 }],
    })) as { shotIds: string[] }
    const shotId = created.shotIds[0]!

    await dispatchClientToolCall(runtime, 'update_storyboard_shot', { shotId, framing: '特写' })
    const shot = runtime.session.getShot(shotId as never)!
    expect(shot.framing).toBe('特写 (ECU)')
    // 未传的 description/durationMs 保持不变(局部更新,不是重建)。
    expect(shot.description).toBe('码头全景')
    expect(shot.durationMs).toBe(4000)

    await expect(
      dispatchClientToolCall(runtime, 'update_storyboard_shot', { shotId: 'shot_nope', framing: '近景' }),
    ).rejects.toThrow(UiError)
  })

  test('update_storyboard_shot 返回被编辑的 shotId 供资源标签引用', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { episodeId: string; scenes: { sceneId: string }[] }[] }
    const { episodeId } = read.episodes[0]!
    const { sceneId } = read.episodes[0]!.scenes[0]!
    const created = (await dispatchClientToolCall(runtime, 'create_storyboard_shots', {
      episodeId,
      sceneId,
      shots: [{ description: '码头全景' }],
    })) as { shotIds: string[] }
    const shotId = created.shotIds[0]!

    const updated = await dispatchClientToolCall(runtime, 'update_storyboard_shot', { shotId, framing: '特写' })
    expect(updated).toEqual({ updated: true, shotId })
  })

  test('delete_storyboard_shot 删除后同场景序号重排', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { episodeId: string; scenes: { sceneId: string }[] }[] }
    const { episodeId } = read.episodes[0]!
    const { sceneId } = read.episodes[0]!.scenes[0]!
    const created = (await dispatchClientToolCall(runtime, 'create_storyboard_shots', {
      episodeId,
      sceneId,
      shots: [{ description: '镜头一' }, { description: '镜头二' }, { description: '镜头三' }],
    })) as { shotIds: string[] }

    await dispatchClientToolCall(runtime, 'delete_storyboard_shot', { shotId: created.shotIds[0]! })
    const rest = runtime.session.getShotsByScene(sceneId as never)
    expect(rest.map((s) => s.description)).toEqual(['镜头二', '镜头三'])
    expect(rest.map((s) => s.order)).toEqual([0, 1])

    await expect(
      dispatchClientToolCall(runtime, 'delete_storyboard_shot', { shotId: 'shot_nope' }),
    ).rejects.toThrow(UiError)
  })

  test('分镜描述里的 @真名 转成角色 mention,未知名字报错(先建后用)', async () => {
    const runtime = makeRuntime(true)
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { episodeId: string; scenes: { sceneId: string }[] }[] }
    const { episodeId } = read.episodes[0]!
    const { sceneId } = read.episodes[0]!.scenes[0]!

    const created = (await dispatchClientToolCall(runtime, 'create_storyboard_shots', {
      episodeId,
      sceneId,
      shots: [{ description: '@老周 提灯穿过集装箱迷宫' }],
    })) as { shotIds: string[] }
    const shot = runtime.session.getShot(created.shotIds[0]! as never)!
    // 标记从文本剥离,mention 是零宽原子(名字渲染时由字典解析)。
    expect(shot.description).toBe(' 提灯穿过集装箱迷宫')
    expect(shot.mentions).toEqual([{ characterId: 'character_002', index: 0 }])

    await expect(
      dispatchClientToolCall(runtime, 'create_storyboard_shots', {
        episodeId,
        sceneId,
        shots: [{ description: '@无名氏 推门而入' }],
      }),
    ).rejects.toMatchObject({ i18nKey: 'agent.toolError.unknownMention', params: { names: ['无名氏'] } })
  })

  test('update_storyboard_shot 传 description 时重解析 mentions', async () => {
    const runtime = makeRuntime(true)
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { episodeId: string; scenes: { sceneId: string }[] }[] }
    const { episodeId } = read.episodes[0]!
    const { sceneId } = read.episodes[0]!.scenes[0]!
    const created = (await dispatchClientToolCall(runtime, 'create_storyboard_shots', {
      episodeId,
      sceneId,
      shots: [{ description: '码头全景' }],
    })) as { shotIds: string[] }

    await dispatchClientToolCall(runtime, 'update_storyboard_shot', {
      shotId: created.shotIds[0]!,
      description: '@林萧 转身走进雾里',
      lens: '35',
    })
    const shot = runtime.session.getShot(created.shotIds[0]! as never)!
    expect(shot.description).toBe(' 转身走进雾里')
    expect(shot.mentions).toEqual([{ characterId: 'character_001', index: 0 }])
    expect(shot.lens).toBe('35')
  })

  test('delete_storyboard_shots 批量清空场景分镜,报数以回执为准', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { episodeId: string; scenes: { sceneId: string }[] }[] }
    const { episodeId } = read.episodes[0]!
    const { sceneId } = read.episodes[0]!.scenes[0]!
    await dispatchClientToolCall(runtime, 'create_storyboard_shots', {
      episodeId,
      sceneId,
      shots: [{ description: '镜头一' }, { description: '镜头二' }, { description: '镜头三' }],
    })

    const out = (await dispatchClientToolCall(runtime, 'delete_storyboard_shots', { sceneId })) as { deleted: number }
    expect(out.deleted).toBe(3)
    expect(runtime.session.getShotsByScene(sceneId as never)).toEqual([])
    // 空场景是合法 no-op;不存在的场景报错。
    const again = (await dispatchClientToolCall(runtime, 'delete_storyboard_shots', { sceneId })) as { deleted: number }
    expect(again.deleted).toBe(0)
    await expect(
      dispatchClientToolCall(runtime, 'delete_storyboard_shots', { sceneId: 'scene_nope' }),
    ).rejects.toThrow(/delete_storyboard_shots failed/)
  })

  test('set_scene_omitted updates the scene heading marker', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { scenes: { sceneId: string }[] }[] }
    const { sceneId } = read.episodes[0]!.scenes[0]!
    await dispatchClientToolCall(runtime, 'set_scene_omitted', { sceneId, omitted: true })
    expect(runtime.session.getScene(sceneId as never)?.omitted).toBe(true)
  })

  test('create_character_cue auto-assigns an unused preset color when omitted', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as {
      episodes: { scenes: { sceneId: string; blocks: { blockId: string; type: string }[] }[] }[]
    }
    const { sceneId } = read.episodes[0]!.scenes[0]!
    const appended = (await dispatchClientToolCall(runtime, 'append_blocks', {
      sceneId,
      blocks: [{ type: 'action', text: '占位' }],
    })) as { blockIds: string[] }
    const blockId = appended.blockIds[0]!

    const presetNames = new Set<string>(CHARACTER_COLOR_PRESETS.map((p) => p.name))
    const auto = (await dispatchClientToolCall(runtime, 'create_character_cue', { blockId, name: '随机色人' })) as {
      characterId: string
    }
    const autoColor = runtime.entityStore.getCharacters().find((c) => c.id === auto.characterId)?.color
    expect(autoColor).toBeDefined()
    expect(presetNames.has(autoColor!)).toBe(true)

    const explicit = (await dispatchClientToolCall(runtime, 'create_character_cue', {
      blockId,
      name: '指定色人',
      color: 'teal',
    })) as { characterId: string }
    expect(runtime.entityStore.getCharacters().find((c) => c.id === explicit.characterId)?.color).toBe('teal')
  })

  test('unknown tool rejects with a clear error', async () => {
    await expect(dispatchClientToolCall(makeRuntime(), 'nope_tool', {})).rejects.toThrow(/unknown client tool/)
  })

  test('append_blocks writes content blocks and links cue characters', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as {
      episodes: { episodeId: string; scenes: { sceneId: string; blocks: unknown[] }[] }[]
    }
    const { episodeId } = read.episodes[0]!
    const { sceneId, blocks } = read.episodes[0]!.scenes[0]!

    const out = (await dispatchClientToolCall(runtime, 'append_blocks', {
      sceneId,
      blocks: [
        { type: 'action', text: '雨敲打着窗。' },
        { type: 'characterCue', character: '老周' },
        { type: 'dialogue', text: '东西我带来了。' },
        { type: 'transition', kind: 'cut-to' },
      ],
    })) as { blockIds: string[]; characters: { characterId: string; name: string; created: boolean }[] }

    expect(out.blockIds).toHaveLength(4)
    expect(out.characters).toHaveLength(1)
    expect(out.characters[0]!).toMatchObject({ name: '老周', created: true })

    const after = (await dispatchClientToolCall(runtime, 'read_script', { episodeId })) as {
      episodes: { scenes: { sceneId: string; blocks: { type: string; text: string }[] }[] }[]
    }
    const scene = after.episodes[0]!.scenes.find((s) => s.sceneId === sceneId)!
    expect(scene.blocks.length).toBe(blocks.length + 4)
    const appended = scene.blocks.slice(-4)
    expect(appended.map((b) => b.type)).toEqual(['action', 'characterCue', 'dialogue', 'transition'])
    expect(appended[1]!.text).toBe('老周')
    // The new character is in the entity store.
    expect(runtime.entityStore.getCharacters().map((c) => c.name)).toContain('老周')
  })

  test('append_blocks rejects a missing scene with a tool error', async () => {
    await expect(
      dispatchClientToolCall(makeRuntime(), 'append_blocks', {
        sceneId: 'scene_nope',
        blocks: [{ type: 'action', text: 'x' }],
      }),
    ).rejects.toThrow(/append_blocks failed/)
  })

  test('update_block 就地改写正文并保留 blockId', async () => {
    const runtime = makeRuntime()
    await dispatchClientToolCall(runtime, 'update_block', {
      blockId: 'block_002',
      text: '雨夜，林萧提着灯穿过码头。',
    })

    expect(runtime.session.getBlockText('block_002' as never)).toBe('雨夜，林萧提着灯穿过码头。')
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as {
      episodes: { scenes: { blocks: { blockId: string; text: string }[] }[] }[]
    }
    const block = read.episodes[0]!.scenes[0]!.blocks.find((item) => item.blockId === 'block_002')
    expect(block?.text).toBe('雨夜，林萧提着灯穿过码头。')
    await expect(
      dispatchClientToolCall(runtime, 'update_block', { blockId: 'block_001', text: '改写标题' }),
    ).rejects.toThrow(/update_block failed/)
  })

  test('update_block_range 只替换选中区间并拒绝越界', async () => {
    const runtime = makeRuntime()
    const before = runtime.session.getBlockText('block_002' as never)!
    await dispatchClientToolCall(runtime, 'update_block_range', {
      blockId: 'block_002',
      from: 2,
      to: 4,
      text: '新词',
    })

    expect(runtime.session.getBlockText('block_002' as never)).toBe(
      before.slice(0, 2) + '新词' + before.slice(4),
    )
    await expect(
      dispatchClientToolCall(runtime, 'update_block_range', {
        blockId: 'block_002',
        from: 0,
        to: before.length + 1,
        text: '越界',
      }),
    ).rejects.toThrow(/update_block_range failed/)
  })

  test('delete_block 删除普通正文块并拒绝场景标题', async () => {
    const runtime = makeRuntime()
    await dispatchClientToolCall(runtime, 'delete_block', { blockId: 'block_002' })
    expect(runtime.session.getBlockText('block_002' as never)).toBeUndefined()
    await expect(
      dispatchClientToolCall(runtime, 'delete_block', { blockId: 'block_001' }),
    ).rejects.toThrow(/delete_block failed/)
    expect(runtime.session.getScene('scene_001' as never)).toBeDefined()
  })

  test('create_production_shots 向指定胶片追加并解析 @角色', async () => {
    const runtime = makeRuntime(true)
    const roll = addProductionRoll(runtime)
    const existing: ProductionShot = {
      id: createId('pshot') as ProductionShot['id'],
      episodeId: roll.episodeId,
      sceneId: roll.sceneId,
      rollId: roll.id,
      order: 0,
      text: '已有分镜',
      durationMs: 1000,
      createdAt: 1,
    }
    runtime.session.upsertProductionShot(existing)

    const out = (await dispatchClientToolCall(runtime, 'create_production_shots', {
      rollId: roll.id,
      shots: [
        { description: '@林萧 抬头望向吊机', durationMs: 2000 },
        { description: '手提灯在雾中摇晃', durationMs: 3000 },
      ],
    })) as { shotIds: string[] }
    expect(out.shotIds).toHaveLength(2)
    const shots = runtime.session.getProductionShotsByRoll(roll.id)
    expect(shots.map((shot) => shot.order)).toEqual([0, 1, 2])
    expect(shots[1]).toMatchObject({
      episodeId: roll.episodeId,
      sceneId: roll.sceneId,
      rollId: roll.id,
      text: ' 抬头望向吊机',
      durationMs: 2000,
      mentions: [{ characterId: 'character_001', index: 0 }],
    })
    expect(shots[2]?.text).toBe('手提灯在雾中摇晃')
  })

  test('create_production_shots 拒绝未知角色且不写入悬空 mention', async () => {
    const runtime = makeRuntime(true)
    const roll = addProductionRoll(runtime)
    await expect(
      dispatchClientToolCall(runtime, 'create_production_shots', {
        rollId: roll.id,
        shots: [{ description: '@无名氏 推门而入', durationMs: 1000 }],
      }),
    ).rejects.toMatchObject({ i18nKey: 'agent.toolError.unknownMention', params: { names: ['无名氏'] } })
    expect(runtime.session.getProductionShotsByRoll(roll.id)).toEqual([])
  })

  test('create_production_shots 在现有与新增总时长超过胶片预算时整批拒绝', async () => {
    const runtime = makeRuntime(true)
    const roll = addProductionRoll(runtime)
    runtime.session.upsertProductionRoll({ ...roll, budgetSec: 5 })
    runtime.session.upsertProductionShot({
      id: createId('pshot') as ProductionShot['id'],
      episodeId: roll.episodeId,
      sceneId: roll.sceneId,
      rollId: roll.id,
      order: 0,
      text: '已有四秒分镜',
      durationMs: 4000,
      createdAt: 1,
    })

    await expect(
      dispatchClientToolCall(runtime, 'create_production_shots', {
        rollId: roll.id,
        shots: [{ description: '超出预算的两秒分镜', durationMs: 2000 }],
      }),
    ).rejects.toMatchObject({ i18nKey: 'agent.toolError.rollBudgetExceeded', params: { totalSec: 6, budgetSec: 5 } })
    expect(runtime.session.getProductionShotsByRoll(roll.id)).toHaveLength(1)
  })

  test('create_production_shots 拒绝超过空胶片预算的整批分镜', async () => {
    const runtime = makeRuntime(true)
    const roll = addProductionRoll(runtime)
    await expect(
      dispatchClientToolCall(runtime, 'create_production_shots', {
        rollId: roll.id,
        shots: [{ description: '十六秒分镜', durationMs: 16000 }],
      }),
    ).rejects.toMatchObject({ i18nKey: 'agent.toolError.rollBudgetExceeded', params: { totalSec: 16, budgetSec: 15 } })
    expect(runtime.session.getProductionShotsByRoll(roll.id)).toEqual([])
  })

  test('用户可见错误抛 UiError(key+params),不内嵌任何语言文案', async () => {
    const runtime = makeRuntime(true)
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as {
      episodes: { episodeId: string; scenes: { sceneId: string }[] }[]
    }
    const { episodeId } = read.episodes[0]!
    const { sceneId } = read.episodes[0]!.scenes[0]!

    await expect(
      dispatchClientToolCall(runtime, 'create_storyboard_shots', {
        episodeId,
        sceneId,
        shots: [{ description: '@Nobody enters' }],
      }),
    ).rejects.toMatchObject({ i18nKey: 'agent.toolError.unknownMention', params: { names: ['Nobody'] } })
    await expect(
      dispatchClientToolCall(runtime, 'update_storyboard_shot', { shotId: 'shot_nope', framing: 'close-up' }),
    ).rejects.toMatchObject({ i18nKey: 'agent.toolError.shotNotFound', params: { tool: 'update_storyboard_shot' } })
    await expect(
      dispatchClientToolCall(runtime, 'delete_storyboard_shot', { shotId: 'shot_nope' }),
    ).rejects.toMatchObject({ i18nKey: 'agent.toolError.shotNotFound', params: { tool: 'delete_storyboard_shot' } })
  })

  test('errorText 按当前 UI 语言解析转录文案(zh 逐字/en 惯用)', async () => {
    localStorage.clear()
    localStorage.setItem('dreamloom-language', 'zh-CN')
    await initI18n()
    const runtime = makeRuntime(true)
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as {
      episodes: { episodeId: string; scenes: { sceneId: string }[] }[]
    }
    const { episodeId } = read.episodes[0]!
    const { sceneId } = read.episodes[0]!.scenes[0]!

    const unknownMention = await dispatchClientToolCall(runtime, 'create_storyboard_shots', {
      episodeId,
      sceneId,
      shots: [{ description: '@Nobody 推门而入' }],
    }).catch((err: unknown) => err)
    const shotNotFound = await dispatchClientToolCall(runtime, 'update_storyboard_shot', { shotId: 'shot_nope' }).catch(
      (err: unknown) => err,
    )
    const roll = addProductionRoll(runtime)
    const budgetExceeded = await dispatchClientToolCall(runtime, 'create_production_shots', {
      rollId: roll.id,
      shots: [{ description: 'sixteen-second shot', durationMs: 16000 }],
    }).catch((err: unknown) => err)

    const t = getI18n().t
    expect(errorText(unknownMention, t)).toBe(
      '分镜描述里 @Nobody 不在角色字典中——先用 append_blocks / create_character_cue 或 upsert_character 建好角色再写(先建后用)',
    )
    expect(errorText(shotNotFound, t)).toBe(
      'update_storyboard_shot failed: shot not found(先用 get_shots_by_scene 确认 shotId)',
    )
    expect(errorText(budgetExceeded, t)).toBe(
      'create_production_shots failed: 分镜总时长 16s 超过胶片预算 15s',
    )

    await getI18n().changeLanguage('en')
    expect(errorText(unknownMention, getI18n().t)).toBe(
      'Shot description mentions @Nobody, which is not in the character dictionary — create the character first with append_blocks / create_character_cue or upsert_character (create before use)',
    )
    expect(errorText(shotNotFound, getI18n().t)).toBe(
      'update_storyboard_shot failed: shot not found (use get_shots_by_scene to confirm shotId)',
    )
    expect(errorText(budgetExceeded, getI18n().t)).toBe(
      'create_production_shots failed: total shot duration 16s exceeds roll budget 15s',
    )
  })

  test('write tools tag the produced batch as an agent turn', async () => {
    const runtime = makeRuntime()
    const posted: HistoryBatchPayload[] = []
    const recorder = new HistoryRecorder({
      session: runtime.session,
      post: async (batches) => {
        posted.push(...batches)
      },
      now: () => 5000,
    })
    const stop = recorder.start()
    try {
      await dispatchClientToolCall(
        { ...runtime, history: recorder },
        'update_block',
        { blockId: 'block_002', text: '代理改写' },
        { agentMessageId: 'msg_1', instruction: '把这句话改短' },
      )
    } finally {
      stop()
    }

    // 一批写完即发:来源是 agent 回合,并带上消息 id / 指令 / 工具名。
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({
      source: 'agent',
      agentMessageId: 'msg_1',
      instruction: '把这句话改短',
      toolName: 'update_block',
    })
    expect(posted[0]!.events.map((event) => event.blockId)).toEqual(['block_002'])
  })

  test('a throwing tool still closes its turn, so later manual writes stay manual', async () => {
    const runtime = makeRuntime()
    const posted: HistoryBatchPayload[] = []
    const recorder = new HistoryRecorder({
      session: runtime.session,
      post: async (batches) => {
        posted.push(...batches)
      },
      now: () => 5000,
    })
    const stop = recorder.start()
    try {
      // 场景标题不是普通正文块:工具报错且没有任何写入。
      await expect(
        dispatchClientToolCall(
          { ...runtime, history: recorder },
          'update_block',
          { blockId: 'block_001', text: '改写标题' },
          { agentMessageId: 'msg_2' },
        ),
      ).rejects.toThrow(/update_block failed/)
      // 回合已在 finally 里关闭:无 turn 的写入标 manual。
      await dispatchClientToolCall({ ...runtime, history: recorder }, 'update_block', {
        blockId: 'block_002',
        text: '手动改写',
      })
      await recorder.flush()
    } finally {
      stop()
    }

    expect(posted.map((batch) => batch.source)).toEqual(['manual'])
    expect(posted[0]!.agentMessageId).toBeNull()
  })

  test('CLIENT_TOOL_NAMES covers exactly the fifteen client script tools', () => {
    expect([...CLIENT_TOOL_NAMES].sort()).toEqual(
      [
        'append_blocks',
        'create_character_cue',
        'create_scene',
        'create_production_shots',
        'create_storyboard_shots',
        'delete_block',
        'delete_storyboard_shot',
        'delete_storyboard_shots',
        'get_shots_by_scene',
        'move_block',
        'read_script',
        'set_scene_omitted',
        'update_block',
        'update_block_range',
        'update_storyboard_shot',
      ].sort(),
    )
  })
})
