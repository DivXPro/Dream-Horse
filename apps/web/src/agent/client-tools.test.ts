import { describe, expect, test } from 'vitest'
import { CHARACTER_COLOR_PRESETS, createMemoryEntityStore, createWorkspaceSession, seedFeatureFilm } from '@dreamloom/script-core'
import type { AppRuntime } from '../runtime.js'
import { CLIENT_TOOL_NAMES, dispatchClientToolCall } from './client-tools.js'

function makeRuntime(): AppRuntime {
  return {
    session: createWorkspaceSession({ ...seedFeatureFilm(), workspaceId: 'workspace_dreamloom' }),
    entityStore: createMemoryEntityStore(),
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

  test('set_scene_status updates the scene heading status', async () => {
    const runtime = makeRuntime()
    const read = (await dispatchClientToolCall(runtime, 'read_script', {})) as { episodes: { scenes: { sceneId: string }[] }[] }
    const { sceneId } = read.episodes[0]!.scenes[0]!
    await dispatchClientToolCall(runtime, 'set_scene_status', { sceneId, status: 'final' })
    expect(runtime.session.getScene(sceneId as never)?.status).toBe('final')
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

  test('CLIENT_TOOL_NAMES covers exactly the eight client script tools', () => {
    expect([...CLIENT_TOOL_NAMES].sort()).toEqual(
      [
        'append_blocks',
        'create_character_cue',
        'create_scene',
        'create_storyboard_shots',
        'get_shots_by_scene',
        'move_block',
        'read_script',
        'set_scene_status',
      ].sort(),
    )
  })
})
