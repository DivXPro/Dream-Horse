import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import {
  ParserClient,
  acceptSuggestion,
  createMemoryEntityDictionary,
  createDramaSession,
  openDramaStore,
  parseScript,
  seedFeatureFilm,
} from '../src/index.js'
import type { ParserSuggestion } from '../src/index.js'

describe('parser suggestions', () => {
  it('suggests a character cue without mutating the drama', () => {
    const suggestions = parseScript({
      dramaId: 'fixture',
      blockId: 'block_002',
      sourceVersion: 4,
      text: '林萧：（低声）\n我被跟踪了。',
    })

    expect(suggestions).toContainEqual(
      expect.objectContaining({
        kind: 'createCharacter',
        payload: { name: '林萧' },
      }),
    )
  })

  it('suggests a scene heading for 内景/外景 + location + time', () => {
    const suggestions = parseScript({
      dramaId: 'fixture',
      blockId: 'block_002',
      sourceVersion: 4,
      text: '内景. 旧货码头 - 夜',
    })

    expect(suggestions).toContainEqual(
      expect.objectContaining({
        kind: 'createSceneHeading',
        payload: { intExt: 'INT', locationName: '旧货码头', timeOfDay: '夜' },
      }),
    )
  })

  it('recognizes the reversed 外内景 marker as EXT_INT', () => {
    const suggestions = parseScript({
      dramaId: 'fixture',
      blockId: 'block_002',
      sourceVersion: 4,
      text: '外内景. 旧货码头 - 夜',
    })

    expect(suggestions).toContainEqual(
      expect.objectContaining({
        kind: 'createSceneHeading',
        payload: { intExt: 'EXT_INT', locationName: '旧货码头', timeOfDay: '夜' },
      }),
    )
  })

  // 地点名允许带子地点(以连字符分隔):解析必须切在最后一个连字符,
  // 否则 "白宫 - 主卧室 - 日" 会被截成 "白宫"。
  it('keeps a dash-containing location whole by splitting at the last separator', () => {
    const suggestions = parseScript({
      dramaId: 'fixture',
      blockId: 'block_002',
      sourceVersion: 4,
      text: '内景. 白宫 - 主卧室 - 日',
    })

    expect(suggestions).toContainEqual(
      expect.objectContaining({
        kind: 'createSceneHeading',
        payload: { intExt: 'INT', locationName: '白宫 - 主卧室', timeOfDay: '日' },
      }),
    )
  })

  it('suggests a prop for a bracketed all-caps marker', () => {
    const suggestions = parseScript({
      dramaId: 'fixture',
      blockId: 'block_002',
      sourceVersion: 4,
      text: '[怀表]',
    })

    expect(suggestions).toContainEqual(
      expect.objectContaining({
        kind: 'createProp',
        payload: { name: '怀表' },
      }),
    )
  })

  it('does not suggest anything for plain prose', () => {
    const suggestions = parseScript({
      dramaId: 'fixture',
      blockId: 'block_002',
      sourceVersion: 4,
      text: '雨下了一整夜，街灯把影子拉得很长。',
    })

    expect(suggestions).toHaveLength(0)
  })

  it('accepts a character suggestion via the atomic command and removes it from the store', async () => {
    const store = await openDramaStore('parser-accept-db')
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const client = new ParserClient(session, dictionary, store)
    const suggestions = await client.parseBlock('block_002', '陈默：（低声）\n我被跟踪了。')
    expect(suggestions).toHaveLength(1)

    const result = await acceptSuggestion(session, dictionary, suggestions[0]!, store)
    expect(result.ok).toBe(true)
    expect(dictionary.getCharacters().map((item) => item.name)).toContain('陈默')
    expect(await store.getSuggestions('fixture')).toHaveLength(0)

    // The accepted character now lives in the dictionary, so the same text no
    // longer re-suggests a duplicate.
    const again = await client.parseBlock('block_002', '陈默：（低声）\n我被跟踪了。')
    expect(again).toHaveLength(0)
  })

  it('accepts a prop suggestion via the atomic command and removes it from the store', async () => {
    const store = await openDramaStore('parser-accept-prop-db')
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const client = new ParserClient(session, dictionary, store)
    const suggestions = await client.parseBlock('block_002', '[新道具]')
    expect(suggestions).toHaveLength(1)

    const result = await acceptSuggestion(session, dictionary, suggestions[0]!, store)
    expect(result.ok).toBe(true)
    expect(dictionary.getProps().map((item) => item.name)).toContain('新道具')
    expect(await store.getSuggestions('fixture')).toHaveLength(0)

    // The accepted prop now lives in the dictionary, so the same text no longer
    // re-suggests a duplicate.
    const again = await client.parseBlock('block_002', '[新道具]')
    expect(again).toHaveLength(0)
  })

  it('does not suggest a character or prop that already exists in the dictionary', async () => {
    const store = await openDramaStore('parser-dedup-db')
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary({
      characters: { character_001: { id: 'character_001', name: '陈默', color: 'slate', createdAt: 0 } },
      props: { prop_001: { id: 'prop_001', name: '怀表', createdAt: 0 } },
    })
    const client = new ParserClient(session, dictionary, store)

    expect(await client.parseBlock('block_002', '陈默：（低声）\n我被跟踪了。')).toHaveLength(0)
    expect(await client.parseBlock('block_002', '[怀表]')).toHaveLength(0)
  })

  it('does not delete a suggestion when the acceptance command fails', async () => {
    const store = await openDramaStore('parser-fail-db')
    const session = createDramaSession(seedFeatureFilm())
    const ghost: ParserSuggestion = {
      kind: 'createCharacter',
      suggestionId: 'suggestion_missing',
      dramaId: 'fixture',
      blockId: 'block_missing',
      sourceVersion: 1,
      confidence: 0.9,
      payload: { name: '幽灵' },
    }
    await store.putSuggestion({
      dramaId: 'fixture',
      blockId: 'block_missing',
      payload: ghost,
      sourceVersion: 1,
    })

    const result = await acceptSuggestion(session, createMemoryEntityDictionary(), ghost, store)
    expect(result.ok).toBe(false)
    expect(await store.getSuggestions('fixture')).toHaveLength(1)
  })

  it('hides a suggestion once the source block text changes', async () => {
    const store = await openDramaStore('parser-stale-db')
    const session = createDramaSession(seedFeatureFilm())
    const client = new ParserClient(session, createMemoryEntityDictionary(), store)
    await client.parseBlock('block_002', '陈默：（低声）\n我被跟踪了。')
    expect((await client.listSuggestions()).length).toBe(1)

    session.transaction(() => {
      session.setBlockText('block_002', '文本已经被修改。')
    }, 'test:set-text')

    expect((await client.listSuggestions()).length).toBe(0)
  })
})
