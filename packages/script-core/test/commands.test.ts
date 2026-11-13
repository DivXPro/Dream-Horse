import { describe, expect, it } from 'vitest'
import {
  CHARACTER_COLOR_PRESETS,
  appendBlocks,
  createCharacterAndAssignCue,
  createLocationAndAssignToScene,
  createMemoryEntityDictionary,
  createScene,
  createDramaSession,
  deleteBlock,
  redo,
  seedFeatureFilm,
  undo,
  updateBlockText,
  updateBlockTextRange,
} from '../src/index.js'
import type { Character, CharacterId, LocationId } from '../src/index.js'

describe('drama commands', () => {
  it('creates a location and scene reference in one observable change', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const events: number[] = []
    session.subscribe(() => events.push(1))

    const locationId = createLocationAndAssignToScene(session, dictionary, {
      sceneId: 'scene_001',
      name: '旧货码头巷道',
    })

    expect(dictionary.getLocation(locationId)?.name).toBe('旧货码头巷道')
    expect(session.getScene('scene_001')?.locationId).toBe(locationId)
    expect(events).toHaveLength(1)
  })

  it('keeps IDs unchanged when importing duplicate and out-of-order updates', () => {
    const source = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    createLocationAndAssignToScene(source, dictionary, { sceneId: 'scene_001', name: '新地点' })
    const update = source.exportUpdate()
    const replica = createDramaSession(seedFeatureFilm())
    replica.importUpdate(update)
    replica.importUpdate(update)
    expect(replica.exportSnapshot()).toEqual(source.exportSnapshot())
  })

  it('undoes a location creation and restores the same stable location ID on redo', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    // Start from a fresh scene with no location so undo truly clears the ref.
    const created = createScene(session, {
      episodeId: 'episode_001',
      afterSceneId: 'scene_001',
      heading: { intExt: 'INT', timeOfDay: '夜', text: '内景. 河畔旧宅 - 夜' },
    })
    expect(created.ok).toBe(true)
    const sceneId = created.ok ? created.value : 'scene_001'

    const locationId = createLocationAndAssignToScene(session, dictionary, {
      sceneId,
      name: '河畔旧宅',
    })
    expect(session.getScene(sceneId)?.locationId).toBe(locationId)
    expect(dictionary.getLocation(locationId)?.name).toBe('河畔旧宅')

    expect(undo(session)).toBe(true)
    // 文档引用回滚；字典不参与 undo，条目保留（孤立实体由应用层清理）
    expect(session.getScene(sceneId)?.locationId).toBeNull()
    expect(dictionary.getLocation(locationId)?.name).toBe('河畔旧宅')

    expect(redo(session)).toBe(true)
    expect(session.getScene(sceneId)?.locationId).toBe(locationId)
  })

  it('converges two replicas after importing updates in reverse order', () => {
    const a = createDramaSession(seedFeatureFilm())
    const b = createDramaSession(seedFeatureFilm())
    const dictionaryA = createMemoryEntityDictionary()
    const dictionaryB = createMemoryEntityDictionary()

    createLocationAndAssignToScene(a, dictionaryA, { sceneId: 'scene_001', name: '港口' })
    createLocationAndAssignToScene(b, dictionaryB, { sceneId: 'scene_002', name: '茶馆后门' })

    const aUpdate = a.exportUpdate()
    const bUpdate = b.exportUpdate()

    a.importUpdate(bUpdate)
    b.importUpdate(aUpdate)

    expect(a.exportSnapshot()).toEqual(b.exportSnapshot())
    // Entities are external: each dictionary is independent, references merge via Loro.
    expect(dictionaryA.getLocations().map((item) => item.name)).toContain('港口')
    expect(dictionaryB.getLocations().map((item) => item.name)).toContain('茶馆后门')
  })
})

describe('createScene location resolution', () => {
  it('links the scene to a freshly created location and writes canonical heading text', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()

    const result = createScene(session, {
      episodeId: 'episode_001',
      heading: { intExt: 'EXT', timeOfDay: '夜', location: '同福客栈门外' },
    }, dictionary)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    const scene = session.getScene(result.value)
    expect(scene?.locationId).toBeTruthy()
    expect(dictionary.getLocation(scene!.locationId!)?.name).toBe('同福客栈门外')
    const heading = session
      .getEpisodeBlocks('episode_001')
      .find((n) => n.type === 'sceneHeading' && n.sceneId === result.value)
    expect(heading?.text).toBe('外. 同福客栈门外 - 夜')
  })

  it('reuses an existing dictionary location matched by exact name', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    dictionary.upsertLocation({ id: 'location_x' as LocationId, name: '大堂', createdAt: Date.now() })

    const result = createScene(session, {
      episodeId: 'episode_001',
      heading: { intExt: 'INT', timeOfDay: '日', location: '大堂' },
    }, dictionary)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(session.getScene(result.value)?.locationId).toBe('location_x')
    expect(dictionary.getLocations().filter((l) => l.name === '大堂')).toHaveLength(1)
  })

  it('keeps legacy bare-text behavior when only text is given', () => {
    const session = createDramaSession(seedFeatureFilm())

    const result = createScene(session, {
      episodeId: 'episode_001',
      heading: { intExt: 'INT', timeOfDay: '夜', text: '内景. 河畔旧宅 - 夜' },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(session.getScene(result.value)?.locationId).toBeFalsy()
    const heading = session
      .getEpisodeBlocks('episode_001')
      .find((n) => n.type === 'sceneHeading' && n.sceneId === result.value)
    expect(heading?.text).toBe('内景. 河畔旧宅 - 夜')
  })
})

describe('appendBlocks', () => {
  it('appends content blocks at the end of a scene, before the next scene heading', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()

    const result = appendBlocks(session, dictionary, {
      sceneId: 'scene_001',
      blocks: [
        { type: 'action', text: '雨敲打着窗。' },
        { type: 'characterCue', character: '老周' },
        { type: 'parenthetical', text: '压低声音' },
        { type: 'dialogue', text: '东西我带来了。' },
        { type: 'transition', kind: 'cut-to' },
      ],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.blockIds).toHaveLength(5)
    expect(result.value.characters).toHaveLength(1)
    expect(result.value.characters[0]!.name).toBe('老周')
    expect(result.value.characters[0]!.created).toBe(true)

    // scene_001 owns block_002..block_004; block_005 is scene_002's heading.
    const nodes = session.getEpisodeBlocks('episode_001')
    const ids = nodes.map((n) => n.blockId)
    const nextHeading = ids.indexOf('block_005')
    expect(ids.slice(nextHeading - 5, nextHeading)).toEqual(result.value.blockIds)

    const appended = nodes.slice(nextHeading - 5, nextHeading)
    expect(appended.map((n) => n.type)).toEqual([
      'action',
      'characterCue',
      'parenthetical',
      'dialogue',
      'transition',
    ])
    const cue = appended[1]!
    expect(cue.type === 'characterCue' && cue.characterId).toBe(
      result.value.characters[0]!.characterId,
    )
    expect(cue.text).toBe('老周')
    const transition = appended[4]!
    expect(transition.type === 'transition' && transition.kind).toBe('cut-to')

    // The new character landed in the dictionary.
    const characterId = result.value.characters[0]!.characterId as CharacterId
    expect(dictionary.getCharacter(characterId)?.name).toBe('老周')
  })

  it('reuses an existing dictionary character matched by name', () => {
    const session = createDramaSession(seedFeatureFilm())
    const existing: Character = {
      id: 'character_001' as CharacterId,
      name: '老周',
      color: 'slate',
      createdAt: 1,
    }
    const dictionary = createMemoryEntityDictionary({ characters: { character_001: existing } })

    const result = appendBlocks(session, dictionary, {
      sceneId: 'scene_001',
      blocks: [
        { type: 'characterCue', character: '老周' },
        { type: 'dialogue', text: '又见面了。' },
      ],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.characters).toEqual([
      { characterId: 'character_001', name: '老周', created: false },
    ])
    expect(dictionary.getCharacters()).toHaveLength(1)
  })

  it('inserts after afterBlockId instead of the scene end', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()

    const result = appendBlocks(session, dictionary, {
      sceneId: 'scene_001',
      afterBlockId: 'block_002',
      blocks: [{ type: 'action', text: '插在第一段之后。' }],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    const ids = session.getEpisodeBlocks('episode_001').map((n) => n.blockId)
    expect(ids.indexOf(result.value.blockIds[0]!)).toBe(ids.indexOf('block_002') + 1)
  })

  it('rejects an afterBlockId outside the target scene', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    // block_006 belongs to scene_002.
    const result = appendBlocks(session, dictionary, {
      sceneId: 'scene_001',
      afterBlockId: 'block_006',
      blocks: [{ type: 'action', text: 'x' }],
    })
    expect(result).toEqual({ ok: false, code: 'INVALID_INPUT' })
  })

  it('rejects a missing scene, empty batch, and blank text', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()

    expect(
      appendBlocks(session, dictionary, {
        sceneId: 'scene_nope' as never,
        blocks: [{ type: 'action', text: 'x' }],
      }),
    ).toEqual({ ok: false, code: 'NOT_FOUND' })

    expect(
      appendBlocks(session, dictionary, { sceneId: 'scene_001', blocks: [] }),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' })

    expect(
      appendBlocks(session, dictionary, {
        sceneId: 'scene_001',
        blocks: [{ type: 'dialogue', text: '   ' }],
      }),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' })

    expect(
      appendBlocks(session, dictionary, {
        sceneId: 'scene_001',
        blocks: [{ type: 'characterCue', character: ' ' }],
      }),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' })

    // A transition needs a kind or raw text.
    expect(
      appendBlocks(session, dictionary, {
        sceneId: 'scene_001',
        blocks: [{ type: 'transition' }],
      }),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' })
  })

  it('undoes the whole batch as a single step', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const before = session.getEpisodeBlocks('episode_001').length

    const result = appendBlocks(session, dictionary, {
      sceneId: 'scene_001',
      blocks: [
        { type: 'action', text: '甲。' },
        { type: 'action', text: '乙。' },
        { type: 'action', text: '丙。' },
      ],
    })
    expect(result.ok).toBe(true)
    expect(session.getEpisodeBlocks('episode_001')).toHaveLength(before + 3)

    expect(undo(session)).toBe(true)
    expect(session.getEpisodeBlocks('episode_001')).toHaveLength(before)

    expect(redo(session)).toBe(true)
    const ids = session.getEpisodeBlocks('episode_001').map((n) => n.blockId)
    for (const blockId of result.ok ? result.value.blockIds : []) {
      expect(ids).toContain(blockId)
    }
  })
})

describe('createCharacterAndAssignCue color', () => {
  it('stores the explicit color and falls back to the default preset', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const appended = appendBlocks(session, dictionary, {
      sceneId: 'scene_001',
      blocks: [{ type: 'action', text: '占位' }],
    })
    expect(appended.ok).toBe(true)
    if (!appended.ok) return
    const blockId = appended.value.blockIds[0]!

    const withColor = createCharacterAndAssignCue(session, dictionary, {
      blockId,
      name: '显色人',
      color: 'crimson',
    })
    expect(withColor.ok).toBe(true)
    if (withColor.ok) {
      expect(dictionary.getCharacter(withColor.value)?.color).toBe('crimson')
    }

    const withoutColor = createCharacterAndAssignCue(session, dictionary, {
      blockId,
      name: '默认人',
    })
    expect(withoutColor.ok).toBe(true)
    if (withoutColor.ok) {
      expect(dictionary.getCharacter(withoutColor.value)?.color).toBe('slate')
    }
  })
})

describe('block editing commands', () => {
  it('updates ordinary block text in one transaction without changing its ID', () => {
    const session = createDramaSession(seedFeatureFilm())
    const events: number[] = []
    session.subscribe(() => events.push(1))

    expect(updateBlockText(session, { blockId: 'block_002', text: '雨夜，林萧走进码头。' }))
      .toEqual({ ok: true, value: undefined })
    expect(session.getBlockText('block_002')).toBe('雨夜，林萧走进码头。')
    expect(session.getEpisodeBlocks('episode_001').some((node) => node.blockId === 'block_002')).toBe(true)
    expect(events).toHaveLength(1)

    expect(updateBlockText(session, { blockId: 'block_002', text: '   ' }))
      .toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(updateBlockText(session, { blockId: 'block_001', text: '改写标题' }))
      .toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(updateBlockText(session, { blockId: 'block_nope' as never, text: '不存在' }))
      .toEqual({ ok: false, code: 'NOT_FOUND' })
  })

  it('replaces the whole text of a block that holds an inline mention', () => {
    // A mention splits a block into `[run, atom, run]`; replacing only the first
    // run left the tail behind, so the block read back as `newText + oldTail`.
    const snapshot = seedFeatureFilm()
    const action = snapshot.episodes.episode_001!.blocks.find(
      (block) => block.type === 'action',
    )!
    action.mentions = [{ characterId: 'character_001', index: 2 }]
    const session = createDramaSession(snapshot)
    const original = session.getBlockText('block_002')!
    expect(original.startsWith('雨水')).toBe(true)

    expect(updateBlockText(session, { blockId: 'block_002', text: '她凝视着走远了。' })).toEqual({
      ok: true,
      value: undefined,
    })

    expect(session.getBlockText('block_002')).toBe('她凝视着走远了。')
    expect(session.getBlockNodeName('block_002')).toBe('action')
    // The atoms cannot survive a whole-text write: they are dropped, not left at
    // stale offsets.
    const written = session
      .exportSnapshot()
      .episodes.episode_001!.blocks.find((block) => block.blockId === 'block_002')!
    expect('mentions' in written).toBe(false)
  })

  it('replaces only the requested range and preserves mentions outside it', () => {
    const snapshot = seedFeatureFilm()
    const action = snapshot.episodes.episode_001!.blocks.find(
      (block) => block.type === 'action',
    )!
    action.text = '甲乙丙丁戊己'
    action.mentions = [
      { characterId: 'character_001', index: 1 },
      { characterId: 'character_002', index: 2 },
      { propId: 'prop_001' as never, name: '灯', index: 4 },
    ]
    const session = createDramaSession(snapshot)
    const events: number[] = []
    session.subscribe(() => events.push(1))

    expect(
      updateBlockTextRange(session, {
        blockId: 'block_002',
        from: 2,
        to: 4,
        text: '新文字',
      }),
    ).toEqual({ ok: true, value: undefined })

    expect(session.getBlockText('block_002')).toBe('甲乙新文字戊己')
    const written = session
      .exportSnapshot()
      .episodes.episode_001!.blocks.find((block) => block.blockId === 'block_002')!
    expect('mentions' in written && written.mentions).toEqual([
      { characterId: 'character_001', index: 1 },
      { propId: 'prop_001', name: '灯', index: 5 },
    ])
    expect(events).toHaveLength(1)
  })

  it('rejects out-of-range replacements without writing', () => {
    const session = createDramaSession(seedFeatureFilm())
    const before = session.getBlockText('block_002')
    const events: number[] = []
    session.subscribe(() => events.push(1))

    expect(
      updateBlockTextRange(session, {
        blockId: 'block_002',
        from: 0,
        to: (before?.length ?? 0) + 1,
        text: '越界',
      }),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(
      updateBlockTextRange(session, {
        blockId: 'block_002',
        from: 3,
        to: 2,
        text: '逆序',
      }),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(
      updateBlockTextRange(session, {
        blockId: 'block_001',
        from: 0,
        to: 1,
        text: '标题',
      }),
    ).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(
      updateBlockTextRange(session, {
        blockId: 'block_nope' as never,
        from: 0,
        to: 1,
        text: '不存在',
      }),
    ).toEqual({ ok: false, code: 'NOT_FOUND' })
    expect(session.getBlockText('block_002')).toBe(before)
    expect(events).toHaveLength(0)
  })

  it('deletes an ordinary block and rejects scene headings or missing blocks', () => {
    const session = createDramaSession(seedFeatureFilm())
    const before = session.getEpisodeBlocks('episode_001').map((node) => node.blockId)

    expect(deleteBlock(session, 'block_002')).toEqual({ ok: true, value: undefined })
    const after = session.getEpisodeBlocks('episode_001').map((node) => node.blockId)
    expect(after).toEqual(before.filter((blockId) => blockId !== 'block_002'))
    expect(deleteBlock(session, 'block_002')).toEqual({ ok: false, code: 'NOT_FOUND' })
    expect(deleteBlock(session, 'block_001')).toEqual({ ok: false, code: 'INVALID_INPUT' })
    expect(session.getScene('scene_001')).toBeDefined()
  })
})

describe('appendBlocks auto-created character color', () => {
  it('assigns a valid preset color instead of the old fixed default', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const result = appendBlocks(session, dictionary, {
      sceneId: 'scene_001',
      blocks: [
        { type: 'characterCue', character: '甲' },
        { type: 'dialogue', text: '一' },
        { type: 'characterCue', character: '乙' },
        { type: 'dialogue', text: '二' },
      ],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const presetNames = new Set<string>(CHARACTER_COLOR_PRESETS.map((p) => p.name))
    for (const entry of result.value.characters) {
      const color = dictionary.getCharacter(entry.characterId)?.color
      expect(color).toBeDefined()
      expect(presetNames.has(color!)).toBe(true)
    }
  })
})
