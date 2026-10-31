import { describe, expect, test } from 'vitest'
import { CHARACTER_COLOR_PRESETS, createMemoryEntityStore, createWorkspaceSession, seedFeatureFilm, seedFeatureFilmEntities } from '@dreamloom/script-core'
import type { AppRuntime } from '../runtime.js'
import { CLIENT_TOOL_NAMES, dispatchClientToolCall } from './client-tools.js'

function makeRuntime(withEntities = false): AppRuntime {
  return {
    workspaceId: 'workspace_dreamloom',
    session: createWorkspaceSession({ ...seedFeatureFilm(), workspaceId: 'workspace_dreamloom' }),
    entityStore: createMemoryEntityStore(withEntities ? seedFeatureFilmEntities() : undefined),
    assetStore: undefined as never,
    persistence: undefined as never,
  }
}

describe('client script tools', () => {
  test('read_script projects episodes with scenes and blocks', async () => {
    const runtime = makeRuntime()
    const out = (await dispatchClientToolCall(runtime, 'read_script', {})) as {
      episodes: { episodeId: string; title: string; scenes: { sceneId: string; heading: string; blocks: { blockId: string; type: string; text: string }[] }[] }[]
    }
    expect(out.episodes.length).toBeGreaterThan(0)
    const first = out.episodes[0]!
    expect(first.title.length).toBeGreaterThan(0)
    expect(first.scenes.length).toBeGreaterThan(0)
    expect(first.scenes[0]!.heading.length).toBeGreaterThan(0)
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
    expect(shots.shots[0]!.framing).toBe('远景')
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
    expect(shot.framing).toBe('特写')
    // 未传的 description/durationMs 保持不变(局部更新,不是重建)。
    expect(shot.description).toBe('码头全景')
    expect(shot.durationMs).toBe(4000)

    await expect(
      dispatchClientToolCall(runtime, 'update_storyboard_shot', { shotId: 'shot_nope', framing: '近景' }),
    ).rejects.toThrow(/update_storyboard_shot failed/)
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
    ).rejects.toThrow(/delete_storyboard_shot failed/)
  })

  test('分镜描述里的 @真名 转成人物 mention,未知名字报错(先建后用)', async () => {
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
    ).rejects.toThrow(/不在人物字典中/)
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

  test('set_scene_status updates the scene heading status', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { scenes: { sceneId: string }[] }[] }
    const { sceneId } = read.episodes[0]!.scenes[0]!
    await dispatchClientToolCall(runtime, 'set_scene_status', { sceneId, status: 'final' })
    expect(runtime.session.getScene(sceneId as never)?.status).toBe('final')
  })

  test('delete_scene requires cascade confirmation and removes shots with cascade', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as {
      episodes: { episodeId: string; scenes: { sceneId: string }[] }[]
    }
    const { episodeId } = read.episodes[0]!
    const sceneId = read.episodes[0]!.scenes[1]!.sceneId

    await dispatchClientToolCall(runtime, 'create_storyboard_shots', {
      episodeId,
      sceneId,
      shots: [{ description: '镜头一' }, { description: '镜头二' }],
    })

    const impact = (await dispatchClientToolCall(runtime, 'get_scene_deletion_impact', {
      sceneId,
    })) as { sceneId: string; shots: number; productionShots: number; productionRolls: number }
    expect(impact).toEqual({ sceneId, shots: 2, productionShots: 0, productionRolls: 0 })

    await expect(
      dispatchClientToolCall(runtime, 'delete_scene', { sceneId }),
    ).rejects.toThrow(/needs confirmation.*2 个分镜/)
    expect(runtime.session.getScene(sceneId as never)).toBeDefined()

    const deleted = (await dispatchClientToolCall(runtime, 'delete_scene', {
      sceneId,
      cascadeShots: true,
    })) as { sceneId: string; shots: number; productionShots: number; productionRolls: number }
    expect(deleted).toEqual({ sceneId, shots: 2, productionShots: 0, productionRolls: 0 })
    expect(runtime.session.getScene(sceneId as never)).toBeUndefined()
    expect(runtime.session.getShotsByScene(sceneId as never)).toEqual([])
  })

  test('delete_scene rejects a missing scene with a tool error', async () => {
    await expect(
      dispatchClientToolCall(makeRuntime(), 'delete_scene', { sceneId: 'scene_nope' }),
    ).rejects.toThrow(/delete_scene failed/)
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

  test('CLIENT_TOOL_NAMES covers exactly the thirteen client script tools', () => {
    expect([...CLIENT_TOOL_NAMES].sort()).toEqual(
      [
        'append_blocks',
        'create_character_cue',
        'create_scene',
        'create_storyboard_shots',
        'delete_scene',
        'delete_storyboard_shot',
        'delete_storyboard_shots',
        'get_scene_deletion_impact',
        'get_shots_by_scene',
        'move_block',
        'read_script',
        'set_scene_status',
        'update_storyboard_shot',
      ].sort(),
    )
  })
})
