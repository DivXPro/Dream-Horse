import { describe, expect, test } from 'vitest'
import { asSchema } from 'ai'
import { CHARACTER_COLOR_PRESETS, createEpisode, createId, createMemoryEntityStore, createDramaSession, productionShotImageState, seedFeatureFilm, seedFeatureFilmEntities } from '@dreamloom/script-core'
import type { DramaSession, EntityStore, ProductionImageNodeId, ProductionRoll, ProductionShot } from '@dreamloom/script-core'
import { executeScriptCommand, ScriptCommandError } from '@dreamloom/agent-runtime/agent/script-commands'
import { scriptTools } from '@dreamloom/agent-runtime/agent/tools/script'
import type { ScriptCommandName } from '@dreamloom/agent-runtime/agent/tools/script'
import type { AgentLocale } from '@dreamloom/agent-runtime/i18n/locale'

type CommandFixture = { session: DramaSession; entityStore: EntityStore }

async function dispatchClientToolCall(runtime: CommandFixture, name: ScriptCommandName, input: unknown, locale: AgentLocale = 'zh-CN') {
  return executeScriptCommand({ session: runtime.session, dictionary: runtime.entityStore, locale }, name, input)
}

function makeRuntime(withEntities = false): CommandFixture {
  return {
    session: createDramaSession({ ...seedFeatureFilm(), dramaId: 'dreamloom' }),
    entityStore: createMemoryEntityStore(withEntities ? seedFeatureFilmEntities() : undefined),
  }
}

function addProductionRoll(runtime: CommandFixture): ProductionRoll {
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

describe('server script commands', () => {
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
      set: '仓库',
    })) as { sceneId: string }
    expect(created.sceneId.length).toBeGreaterThan(0)
    const after = (await dispatchClientToolCall(runtime, 'read_script', { episodeId })) as { episodes: { scenes: { heading: string }[] }[] }
    expect(after.episodes[0]!.scenes.length).toBe(count + 1)
    expect(after.episodes[0]!.scenes.at(-1)!.heading).toContain('仓库')
    // 布景落进布景字典并关联到场景(导入纯文本剧本后布景段不为空)。
    const set = runtime.entityStore.getSets().find((l) => l.name === '仓库')
    expect(set).toBeDefined()
    expect(runtime.session.getScene(created.sceneId as never)?.setId).toBe(set!.id)
  })

  test('生成新集的第一场时原位填入初始标题和动作块', async () => {
    const runtime = makeRuntime()
    const episodeId = createEpisode(runtime.session, { title: '新一集' })
    const [heading, action] = runtime.session.getEpisodeBlocks(episodeId)
    if (heading?.type !== 'sceneHeading' || action?.type !== 'action') throw new Error('missing initial blocks')

    const created = await dispatchClientToolCall(runtime, 'create_scene', {
      episodeId, intExt: 'EXT', timeOfDay: '夜', set: '码头',
    })
    expect(created).toEqual({ sceneId: heading.sceneId })
    await dispatchClientToolCall(runtime, 'append_blocks', {
      sceneId: heading.sceneId,
      blocks: [{ type: 'action', text: '雾从水面升起。' }, { type: 'action', text: '灯塔闪亮。' }],
    })

    const [first, second, third] = runtime.session.getEpisodeBlocks(episodeId)
    expect(first).toMatchObject({ blockId: heading.blockId, intExt: 'EXT', timeOfDay: '夜', text: '外. 码头 - 夜' })
    expect(first).toHaveProperty('setId', runtime.entityStore.getSets().find(({ name }) => name === '码头')?.id)
    expect(second).toMatchObject({ blockId: action.blockId, text: '雾从水面升起。' })
    expect(third).toMatchObject({ text: '灯塔闪亮。' })
    expect(runtime.session.getEpisodeBlocks(episodeId)).toHaveLength(3)
  })

  test('以对白开场时移除占位动作块并保留角色和台词顺序', async () => {
    const runtime = makeRuntime()
    const episodeId = createEpisode(runtime.session, { title: '对白' })
    const [heading] = runtime.session.getEpisodeBlocks(episodeId)
    if (heading?.type !== 'sceneHeading') throw new Error('missing initial heading')

    await dispatchClientToolCall(runtime, 'append_blocks', {
      sceneId: heading.sceneId,
      blocks: [{ type: 'characterCue', character: '小白' }, { type: 'dialogue', text: '要下雨了。' }],
    })
    expect(runtime.session.getEpisodeBlocks(episodeId).map(({ type }) => type))
      .toEqual(['sceneHeading', 'characterCue', 'dialogue'])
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
    ).rejects.toThrow(ScriptCommandError)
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
    ).rejects.toThrow(ScriptCommandError)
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
        shots: [{ description: '仓库空镜' }, { description: '@无名氏 推门而入' }],
      }),
    ).rejects.toThrow('@无名氏 不在角色字典中')
    expect(runtime.session.getShotsByScene(sceneId as never).map(({ id }) => id)).toEqual(created.shotIds)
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

  test('导入到空镜头时同时带入截图和成图，仅有截图时用截图作为起幅', async () => {
    const runtime = makeRuntime()
    const { session } = runtime
    const roll = addProductionRoll(runtime)
    const common = { sceneId: roll.sceneId, episodeId: roll.episodeId, createdAt: 1 }
    session.upsertShot({ ...common, id: 'shot_both', order: 0, description: '正面', assetId: 'rendered', stageReferenceAssetId: 'front' })
    session.upsertShot({ ...common, id: 'shot_still', order: 1, description: '反打', stageReferenceAssetId: 'reverse' })
    session.upsertProductionShot({ ...common, id: 'pshot_blank', rollId: roll.id, order: 0, text: '' })
    session.setShotStageReference('pshot_blank', { stageReferenceAssetId: null })
    const input = { rollId: roll.id, sketches: [
      { sourceShotId: 'shot_both', productionShotId: 'pshot_blank' }, { sourceShotId: 'shot_still' },
    ] }
    await dispatchClientToolCall(runtime, 'import_production_sketches', input)
    await dispatchClientToolCall(runtime, 'import_production_sketches', input)
    session.upsertShot({ ...session.getShot('shot_still')!, assetId: 'later-render' })
    await expect(dispatchClientToolCall(runtime, 'get_production_rolls_by_scene', { sceneId: roll.sceneId })).resolves.toMatchObject({
      rolls: [{ shots: [
        { id: 'pshot_blank', text: '正面', stageReferenceAssetId: 'front', renderedImageAssetId: 'rendered', openingImageAssetId: 'rendered' },
        { text: '反打', stageReferenceAssetId: 'reverse', renderedImageAssetId: null, openingImageAssetId: 'reverse' },
      ] }],
    })
  })

  test('import_production_sketches 只导入 Agent 指定的草图，保留已有文字并支持重试', async () => {
    const runtime = makeRuntime()
    const { session } = runtime
    const otherRoll = addProductionRoll(runtime)
    const roll = addProductionRoll(runtime)
    const [first, second, third] = [0, 1, 2].map((order) => ({
      id: createId('shot') as Parameters<DramaSession['upsertShot']>[0]['id'],
      sceneId: roll.sceneId, episodeId: roll.episodeId, order, createdAt: 1,
      description: `剧本镜头 ${order}`, assetId: `asset_${order}`,
    }))
    for (const shot of [first!, second!, third!]) session.upsertShot(shot)
    const target: ProductionShot = {
      id: createId('pshot') as ProductionShot['id'], rollId: roll.id,
      sceneId: roll.sceneId, episodeId: roll.episodeId, order: 0, createdAt: 1,
      text: '已有制片描述', durationMs: 2000,
    }
    const protectedShot: ProductionShot = {
      ...target, id: createId('pshot') as ProductionShot['id'], order: 1,
      sketchSource: { kind: 'canvas', nodeId: 'pimage_pending' as ProductionImageNodeId },
    }
    const otherShot: ProductionShot = { ...target, id: createId('pshot') as ProductionShot['id'], rollId: otherRoll.id }
    session.upsertProductionShots([target, protectedShot, otherShot])

    const input = { rollId: roll.id, sketches: [
      { sourceShotId: second!.id, productionShotId: target.id },
      { sourceShotId: third!.id },
    ] }
    await expect(dispatchClientToolCall(runtime, 'import_production_sketches', {
      ...input, sketches: [...input.sketches, { sourceShotId: first!.id, productionShotId: protectedShot.id }],
    })).resolves.toMatchObject({
      status: 'confirmation_required',
      replacements: [{ shotId: protectedShot.id, sourceShotId: first!.id, imageRevision: expect.any(String) }],
    })
    expect(session.getProductionShotsByRoll(roll.id)).toEqual([target, protectedShot])
    await expect(dispatchClientToolCall(runtime, 'import_production_sketches', {
      ...input, sketches: [{ sourceShotId: second!.id, productionShotId: otherShot.id }],
    })).rejects.toThrow('shot not found in roll')

    expect(await dispatchClientToolCall(runtime, 'import_production_sketches', input)).toMatchObject({
      rollId: roll.id, shotIds: [target.id, expect.any(String)],
    })
    const imported = session.getProductionShotsByRoll(roll.id)
    expect(imported).toMatchObject([
      { ...target, sourceShotId: second!.id, referenceFrameNodeIds: [expect.any(String)] },
      protectedShot,
      { sourceShotId: third!.id, referenceFrameNodeIds: [expect.any(String)], text: '剧本镜头 2', order: 2 },
    ])
    expect([imported[0]!, imported[2]!].map((shot) => productionShotImageState(session, shot).assetId))
      .toEqual(['asset_1', 'asset_2'])
    expect(imported[2]).not.toHaveProperty('durationMs')
    expect(session.getProductionShotsByRoll(otherRoll.id)).toEqual([otherShot])
    await dispatchClientToolCall(runtime, 'import_production_sketches', input)
    expect(session.getProductionShotsByRoll(roll.id)).toEqual(imported)
    session.setShotStageReference(third!.id, { stageReferenceAssetId: 'new-still' })
    await dispatchClientToolCall(runtime, 'import_production_sketches', input)
    expect(session.getProductionShotsByRoll(roll.id)[2]).toEqual({ ...imported[2], stageReferenceAssetId: 'new-still' })

    const replacement = { rollId: roll.id, sketches: [{ sourceShotId: first!.id, productionShotId: target.id }] }
    const pending = await dispatchClientToolCall(runtime, 'import_production_sketches', replacement) as {
      status: string
      replacements: { imageRevision: string }[]
    }
    expect(pending).toMatchObject({
      status: 'confirmation_required',
      replacements: [{ shotId: target.id, sourceShotId: first!.id, currentAssetId: 'asset_1' }],
    })
    expect(productionShotImageState(session, session.getProductionShot(target.id)!).assetId).toBe('asset_1')
    const confirmedImageRevision = pending.replacements[0]!.imageRevision
    await dispatchClientToolCall(runtime, 'import_production_sketches', {
      ...replacement, sketches: [{ ...replacement.sketches[0]!, confirmedImageRevision }],
    })
    expect(session.getProductionShot(target.id)).toMatchObject({
      ...target, sourceShotId: first!.id, referenceFrameNodeIds: [expect.any(String)],
    })
    expect(productionShotImageState(session, session.getProductionShot(target.id)!).assetId).toBe('asset_0')
    await expect(dispatchClientToolCall(runtime, 'import_production_sketches', {
      rollId: roll.id,
      sketches: [{ sourceShotId: second!.id, productionShotId: target.id, confirmedImageRevision }],
    })).resolves.toMatchObject({ status: 'confirmation_required' })
    expect(productionShotImageState(session, session.getProductionShot(target.id)!).assetId).toBe('asset_0')
  })

  test('update_production_shot 保护旧快照继承的图，确认后可以原位换图', async () => {
    const runtime = makeRuntime()
    const { session } = runtime
    const roll = addProductionRoll(runtime)
    const sourceShotId = createId('shot') as Parameters<DramaSession['upsertShot']>[0]['id']
    const source = {
      id: sourceShotId, sceneId: roll.sceneId, episodeId: roll.episodeId, order: 0,
      description: '原画面', assetId: 'asset_inherited', createdAt: 1,
    }
    session.upsertShot(source)
    const target: ProductionShot = {
      id: createId('pshot') as ProductionShot['id'], rollId: roll.id, episodeId: roll.episodeId,
      sceneId: roll.sceneId, order: 0, text: '保留文字', sourceShotId, createdAt: 1, durationMs: 2000,
    }
    session.upsertProductionShot(target)
    const input = { shotId: target.id, imageAssetId: 'asset_replacement' }
    const request = await dispatchClientToolCall(runtime, 'update_production_shot', input) as {
      replacements: { imageRevision: string }[]
    }
    expect(request).toMatchObject({
      status: 'confirmation_required',
      replacements: [{ shotId: target.id, currentAssetId: 'asset_inherited' }],
    })
    expect(session.getProductionShot(target.id)).toEqual(target)

    session.upsertShot({ ...source, assetId: 'asset_newer' })
    const stale = await dispatchClientToolCall(runtime, 'update_production_shot', {
      ...input, confirmedImageRevision: request.replacements[0]!.imageRevision,
    }) as typeof request
    expect(stale).toMatchObject({
      status: 'confirmation_required',
      replacements: [{ shotId: target.id, currentAssetId: 'asset_newer' }],
    })
    expect(session.getProductionShot(target.id)).toEqual(target)
    await expect(dispatchClientToolCall(runtime, 'update_production_shot', {
      ...input, confirmedImageRevision: stale.replacements[0]!.imageRevision,
    })).resolves.toMatchObject({ updated: true, shotId: target.id, imageAssetId: 'asset_replacement' })
    expect(session.getProductionShot(target.id)).toEqual({
      ...target, referenceFrameNodeIds: [expect.any(String)],
    })
    expect(productionShotImageState(session, session.getProductionShot(target.id)!).assetId).toBe('asset_replacement')
  })

  test('create_production_shots 拒绝未知角色且不写入悬空 mention', async () => {
    const runtime = makeRuntime(true)
    const roll = addProductionRoll(runtime)
    await expect(
      dispatchClientToolCall(runtime, 'create_production_shots', {
        rollId: roll.id,
        shots: [{ description: '@无名氏 推门而入', durationMs: 1000 }],
      }),
    ).rejects.toThrow('@无名氏 不在角色字典中')
    expect(runtime.session.getProductionShotsByRoll(roll.id)).toEqual([])
  })

  test('智能分镜复用初始空镜，预算只计复用后的时长', async () => {
    const runtime = makeRuntime(true)
    const roll = addProductionRoll(runtime)
    const placeholderId = createId('pshot') as ProductionShot['id']
    runtime.session.upsertProductionShot({
      id: placeholderId, episodeId: roll.episodeId, sceneId: roll.sceneId, rollId: roll.id,
      order: 0, text: '', durationMs: 5000, createdAt: 1,
    })

    const result = await dispatchClientToolCall(runtime, 'create_production_shots', {
      rollId: roll.id,
      shots: [{ description: '@林萧 提灯', durationMs: 8000 }, { description: '灯火熄灭', durationMs: 7000 }],
    }) as { shotIds: string[] }
    expect(result.shotIds[0]).toBe(placeholderId)
    expect(runtime.session.getProductionShotsByRoll(roll.id)).toMatchObject([
      { id: placeholderId, order: 0, text: ' 提灯', mentions: [{ characterId: 'character_001', index: 0 }], durationMs: 8000 },
      { id: result.shotIds[1], order: 1, text: '灯火熄灭', durationMs: 7000 },
    ])
  })

  test('制片分镜按场次查询，删除只作用于目标胶片并重排序号', async () => {
    const runtime = makeRuntime()
    const roll = addProductionRoll(runtime)
    const other = addProductionRoll(runtime)
    const [first, second] = [0, 1].map((order) => {
      const shot: ProductionShot = {
        id: createId('pshot') as ProductionShot['id'], episodeId: roll.episodeId,
        sceneId: roll.sceneId, rollId: roll.id, order, text: `镜头 ${order}`, createdAt: 1,
      }
      runtime.session.upsertProductionShot(shot)
      return shot
    })
    expect(await dispatchClientToolCall(runtime, 'get_production_rolls_by_scene', { sceneId: roll.sceneId }))
      .toMatchObject({
        rolls: expect.arrayContaining([{
          rollId: roll.id,
          order: 0,
          budgetSec: 15,
          shots: [first, second].map((shot) => ({ ...shot, renderedImageAssetId: null, openingImageAssetId: null })),
        }]),
      })
    await expect(dispatchClientToolCall(runtime, 'delete_production_shot', { rollId: other.id, shotId: first!.id }))
      .rejects.toThrow(/shot not found/)
    await expect(dispatchClientToolCall(runtime, 'delete_production_shot', { rollId: roll.id, shotId: first!.id }))
      .resolves.toEqual({ shotId: first!.id, deleted: true })
    expect(runtime.session.getProductionShotsByRoll(roll.id)).toEqual([{ ...second, order: 0 }])
  })

  test('查询目标胶片时返回相邻卷的末镜和首镜，跳过空镜', async () => {
    const runtime = makeRuntime()
    const { session } = runtime
    const sceneId = 'scene_001' as ProductionRoll['sceneId']
    const previous = session.addProductionRoll(sceneId)!
    const target = session.addProductionRoll(sceneId)!
    const next = session.addProductionRoll(sceneId)!
    const tail = session.getProductionShotsByRoll(previous.id)[0]!
    session.upsertProductionShot({ ...tail, text: '桌上原位置已空，手机留在人物右手。' })
    session.upsertProductionShot({ ...tail, id: createId('pshot') as ProductionShot['id'], order: 1, text: '' })
    const nextPlaceholder = session.getProductionShotsByRoll(next.id)[0]!
    const head = {
      ...nextPlaceholder,
      sketchSource: { kind: 'canvas' as const, nodeId: 'canvas_phone' as ProductionImageNodeId },
    }
    session.upsertProductionShot(head)
    session.upsertProductionShot({
      ...head, id: createId('pshot') as ProductionShot['id'], order: 1, text: '把手机放入口袋。',
    })

    const tools = scriptTools((name, input) => {
      if (name !== 'get_production_rolls_by_scene') throw new Error(`Unexpected command: ${name}`)
      return dispatchClientToolCall(runtime, name, input)
    }, 'zh-CN')
    const tool = tools.get_production_rolls_by_scene
    const input = await asSchema(tool.inputSchema).validate!({ sceneId, rollId: target.id })
    if (!input.success) throw input.error
    await expect(tool.execute!(input.value, { toolCallId: 'roll-boundaries', messages: [], context: {} }))
      .resolves.toMatchObject({
        rolls: [{ rollId: target.id, shots: [{ text: '' }] }],
        continuity: {
          previousRoll: { rollId: previous.id, lastShot: { id: tail.id, text: '桌上原位置已空，手机留在人物右手。' } },
          nextRoll: { rollId: next.id, firstShot: head },
        },
      })
  })

  test('相邻胶片为空时保留胶片归属，不跨过它借用别卷镜头', async () => {
    const runtime = makeRuntime()
    const { session } = runtime
    const sceneId = 'scene_001' as ProductionRoll['sceneId']
    const earlier = session.addProductionRoll(sceneId)!
    const empty = session.addProductionRoll(sceneId)!
    const target = session.addProductionRoll(sceneId)!
    const earlierShot = session.getProductionShotsByRoll(earlier.id)[0]!
    session.upsertProductionShot({ ...earlierShot, text: '人物尚在屋外。' })

    await expect(dispatchClientToolCall(runtime, 'get_production_rolls_by_scene', { sceneId, rollId: target.id }))
      .resolves.toMatchObject({
        continuity: { previousRoll: { rollId: empty.id, lastShot: null }, nextRoll: null },
      })
    await expect(dispatchClientToolCall(runtime, 'get_production_rolls_by_scene', { sceneId, rollId: 'proll_missing' }))
      .rejects.toThrow(/roll not found in scene/)
  })

  test('update_production_shot 拒绝更新其他胶片的镜头或写入未知角色', async () => {
    const runtime = makeRuntime()
    const roll = addProductionRoll(runtime)
    const other = addProductionRoll(runtime)
    const shot: ProductionShot = {
      id: createId('pshot') as ProductionShot['id'], episodeId: roll.episodeId,
      sceneId: roll.sceneId, rollId: roll.id, order: 0, text: '已有分镜', createdAt: 1,
    }
    runtime.session.upsertProductionShot(shot)

    await expect(dispatchClientToolCall(runtime, 'update_production_shot', {
      rollId: other.id, shotId: shot.id, description: '新描述',
    })).rejects.toThrow(/shot not found in roll/)
    await expect(dispatchClientToolCall(runtime, 'update_production_shot', {
      rollId: roll.id, shotId: shot.id, description: '@不存在的人物 走向门口',
    })).rejects.toThrow(/不在角色字典中/)
    expect(runtime.session.getProductionShot(shot.id)).toEqual(shot)
  })

  test('update_production_shot 可只凭 pshot_ 更新文本，并兼容场次工具的误路由', async () => {
    const runtime = makeRuntime()
    const roll = addProductionRoll(runtime)
    const shot: ProductionShot = {
      id: createId('pshot') as ProductionShot['id'], episodeId: roll.episodeId,
      sceneId: roll.sceneId, rollId: roll.id, order: 0, text: '旧提示词',
      durationMs: 3000, imageAssetId: 'shot-image', createdAt: 1,
    }
    runtime.session.upsertProductionShot(shot)

    await expect(dispatchClientToolCall(runtime, 'update_production_shot', {
      shotId: shot.id, description: '新提示词',
    })).resolves.toEqual({ updated: true, shotId: shot.id })
    expect(runtime.session.getProductionShot(shot.id)).toEqual({
      ...shot, text: '新提示词', mentions: [],
    })

    await expect(dispatchClientToolCall(runtime, 'update_storyboard_shot', {
      shotId: shot.id, description: '兼容路由后的提示词',
    })).resolves.toEqual({ updated: true, shotId: shot.id })
    expect(runtime.session.getProductionShot(shot.id)).toMatchObject({
      text: '兼容路由后的提示词',
      durationMs: 3000,
      imageAssetId: 'shot-image',
      order: 0,
    })

    await expect(dispatchClientToolCall(runtime, 'update_storyboard_shot', {
      shotId: shot.id, framing: '特写',
    })).rejects.toThrow(/pshot_.*制片胶片分镜/)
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
    ).rejects.toThrow('分镜总时长 6s 超过胶片预算 5s')
    expect(runtime.session.getProductionShotsByRoll(roll.id)).toHaveLength(1)
  })

  test('create_production_shots 拒绝超过空胶片预算的整批分镜', async () => {
    const runtime = makeRuntime(true)
    const roll = addProductionRoll(runtime)
    await expect(
      dispatchClientToolCall(runtime, 'create_production_shots', {
        rollId: roll.id,
        shots: [
          { description: '第一段八秒分镜', durationMs: 8000 },
          { description: '第二段八秒分镜', durationMs: 8000 },
        ],
      }),
    ).rejects.toThrow('分镜总时长 16s 超过胶片预算 15s')
    expect(runtime.session.getProductionShotsByRoll(roll.id)).toEqual([])
  })

  test('formats errors using the request locale', async () => {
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
      }, 'en'),
    ).rejects.toThrow('Shot description mentions @Nobody, which is not in the character dictionary')
    await expect(
      dispatchClientToolCall(runtime, 'update_storyboard_shot', { shotId: 'shot_nope', framing: 'close-up' }),
    ).rejects.toThrow('先用 get_shots_by_scene 确认 shotId')
    await expect(
      dispatchClientToolCall(runtime, 'delete_storyboard_shot', { shotId: 'shot_nope' }, 'en'),
    ).rejects.toThrow('use get_shots_by_scene to confirm shotId')
  })

  test.each([['zh-CN', '@甲、@乙'], ['en', '@甲, @乙']] as const)('joins unknown mention names for %s', async (locale, names) => {
    const runtime = makeRuntime(true)
    await expect(dispatchClientToolCall(runtime, 'create_storyboard_shots', {
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      shots: [{ description: '@甲 和 @乙 出场' }],
    }, locale)).rejects.toThrow(names)
  })
})
