import { describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
  createMemoryEntityStore,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import {
  createScriptEditor,
  DEFAULT_FORMAT_CONFIG,
  deriveSceneNumber,
  parseHeadingFields,
  renderCharacterCueText,
  renderEpisodeText,
  renderSceneHeading,
  renderSceneHeadingText,
  useScriptFormatConfig,
} from '../index.js'
import type { SceneHeadingAttrs } from '@dreamloom/script-core'

const heading = (overrides: Partial<SceneHeadingAttrs> = {}): SceneHeadingAttrs => ({
  blockId: 'block_001',
  sceneId: 'scene_001',
  intExt: 'INT',
  locationId: 'location_001',
  timeOfDay: '夜',
  status: 'draft',
  ...overrides,
})

describe('deriveSceneNumber', () => {
  it('numbers scenes sequentially from the start number', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, startSceneNumber: 3 }
    expect(deriveSceneNumber(null, { intExt: 'INT', locationId: 'location_001' }, 0, config)).toBe(3)
    expect(
      deriveSceneNumber(
        { intExt: 'INT', locationId: 'location_001' },
        { intExt: 'EXT', locationId: 'location_002' },
        1,
        config,
      ),
    ).toBe(4)
  })

  it('returns null for a continuous scene when skipIO is on', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, skipIO: true }
    const previous = { intExt: 'INT' as const, locationId: 'location_001' }
    expect(deriveSceneNumber(previous, previous, 1, config)).toBeNull()
  })

  it('ignores skipIO when the I/O or location changes', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, skipIO: true }
    const previous = { intExt: 'INT' as const, locationId: 'location_001' }
    expect(
      deriveSceneNumber(previous, { intExt: 'EXT', locationId: 'location_001' }, 1, config),
    ).toBe(2)
  })
})

describe('renderSceneHeading', () => {
  it('renders decimal numbers for hollywood when enabled', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, showSceneNumbers: true }
    expect(
      renderSceneHeading('内景. 旧货码头 - 夜', heading(), 'hollywood', config, 1),
    ).toBe('1. 内. 旧货码头 - 夜')
  })

  it('renders asian numbering style', () => {
    const config = {
      ...DEFAULT_FORMAT_CONFIG,
      showSceneNumbers: true,
      numberingStyle: 'asian' as const,
    }
    expect(
      renderSceneHeading('内景. 旧货码头 - 夜', heading(), 'hollywood', config, 2),
    ).toBe('第2场 内. 旧货码头 - 夜')
  })

  it('places the number on the right when configured', () => {
    const config = {
      ...DEFAULT_FORMAT_CONFIG,
      showSceneNumbers: true,
      sceneNumberPosition: 'right' as const,
    }
    expect(
      renderSceneHeading('内景. 旧货码头 - 夜', heading(), 'asian', config, 1),
    ).toBe('旧货码头 夜 内 1.')
  })

  it('omits the number when null and shows omittedText for omitted scenes', () => {
    expect(
      renderSceneHeading('内景. 旧货码头 - 夜', heading(), 'hollywood', DEFAULT_FORMAT_CONFIG, null),
    ).toBe('内. 旧货码头 - 夜')
    expect(
      renderSceneHeading('内景. 旧货码头 - 夜', heading({ status: 'omitted' }), 'hollywood', DEFAULT_FORMAT_CONFIG, 1),
    ).toBe('OMITTED')
  })

  it('hides the number when showSceneNumbers is false', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, showSceneNumbers: false }
    expect(
      renderSceneHeading('内景. 旧货码头 - 夜', heading(), 'hollywood', config, 1),
    ).toBe('内. 旧货码头 - 夜')
  })

  it('hides the number in minimal mode', () => {
    const config = { ...DEFAULT_FORMAT_CONFIG, minimal: true }
    expect(
      renderSceneHeading('内景. 旧货码头 - 夜', heading(), 'hollywood', config, 1),
    ).toBe('内. 旧货码头 - 夜')
  })
})

describe('renderEpisodeText', () => {
  it('renders a plain-text script with numbered headings when enabled', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
    const episode = session.exportSnapshot().episodes.episode_001!
    const config = { ...DEFAULT_FORMAT_CONFIG, showSceneNumbers: true }
    const text = renderEpisodeText(episode, 'hollywood', config, dictionary)
    expect(text).toContain('1. 内. 旧货码头 - 夜')
    expect(text).toContain('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')
  })

  it('renders headings without numbers by default', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
    const episode = session.exportSnapshot().episodes.episode_001!
    const text = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG, dictionary)
    expect(text).toContain('内. 旧货码头 - 夜')
    expect(text).not.toContain('1. 内. 旧货码头 - 夜')
  })

  it('exports the latest character name and an unknown placeholder after deletion', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
    const episode = session.exportSnapshot().episodes.episode_001!

    dictionary.upsertCharacter({
      id: 'character_001',
      name: '萧林',
      color: 'amber',
      createdAt: 0,
    })
    const renamed = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG, dictionary)
    expect(renamed).toContain('萧林')
    // The old name must be gone: a mixed old+new export would still "contain
    // 萧林" and silently pass a presence-only assertion.
    expect(renamed).not.toContain('林萧')

    dictionary.deleteCharacter('character_001')
    const exported = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG, dictionary)
    expect(exported).toContain('未知角色')
    expect(exported).not.toContain('林萧')
    expect(exported).not.toContain('萧林')
    expect(exported).toContain('我被跟踪了。')
    expect(exported).toContain('再会。')
  })

  it('reinserts character and prop names into prose blocks with mentions', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      dictionary,
      element: document.createElement('div'),
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    let actionPos = -1
    editor.state.doc.forEach((node, pos) => {
      if (actionPos === -1 && node.type.name === 'action') actionPos = pos
    })
    editor.commands.insertContentAt(actionPos + 1, [
      { type: 'text', text: '他拿出' },
      { type: 'propMention', attrs: { propId: 'prop_001', name: '怀表' } },
      { type: 'text', text: '，朝' },
      { type: 'characterMention', attrs: { characterId: 'character_001' } },
      { type: 'text', text: '晃了晃。' },
    ])
    await new Promise((resolve) => setTimeout(resolve, 0))
    const episode = session.exportSnapshot().episodes.episode_001!

    const text = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG, dictionary)
    expect(text).toContain('他拿出怀表，朝林萧晃了晃。')
    // 导出不带内部 ID。
    expect(text).not.toContain('prop_001')

    // 道具改名后导出最新名;旧名的完整片段必须消失(仅断言 contain 会被
    // "黄铜怀表" 里的子串 "怀表" 骗过)。
    dictionary.upsertProp({ id: 'prop_001', name: '黄铜怀表', createdAt: 1 })
    const renamed = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG, dictionary)
    expect(renamed).toContain('他拿出黄铜怀表，朝林萧晃了晃。')
    expect(renamed).not.toContain('他拿出怀表，')

    // 角色名同样走最新名。
    dictionary.upsertCharacter({
      id: 'character_001',
      name: '萧林',
      color: 'amber',
      createdAt: 1,
    })
    const renamedBoth = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG, dictionary)
    expect(renamedBoth).toContain('他拿出黄铜怀表，朝萧林晃了晃。')
    expect(renamedBoth).not.toContain('朝林萧晃了晃')

    // 道具删除后回退到 mention 里的 name 快照,相邻标点不变。
    dictionary.deleteProp('prop_001')
    const restored = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG, dictionary)
    expect(restored).toContain('他拿出怀表，朝萧林晃了晃。')
    expect(restored).not.toContain('prop_001')

    editor.destroy()
  })
})

describe('useScriptFormatConfig', () => {
  it('returns the session config', () => {
    const session = createDramaSession(seedFeatureFilm())
    const { result } = renderHook(() => useScriptFormatConfig(session))
    expect(result.current).toEqual(DEFAULT_FORMAT_CONFIG)
  })
})

describe('parseHeadingFields', () => {
  it('parses a standard Chinese heading', () => {
    expect(parseHeadingFields('内景. 旧货码头 - 夜')).toEqual({
      intExt: 'INT',
      location: '旧货码头',
      timeOfDay: '夜',
    })
    expect(parseHeadingFields('外景. 茶馆后门 - 日')?.intExt).toBe('EXT')
    expect(parseHeadingFields('内外景. 码头 - 夜')?.intExt).toBe('INT_EXT')
  })

  it('parses English markers too', () => {
    expect(parseHeadingFields('INT. 旧货码头 - 夜')).toEqual({
      intExt: 'INT',
      location: '旧货码头',
      timeOfDay: '夜',
    })
    expect(parseHeadingFields('EXT. 茶馆后门 - 日')?.intExt).toBe('EXT')
    expect(parseHeadingFields('INT/EXT. 码头 - 夜')?.intExt).toBe('INT_EXT')
  })

  it('parses the reversed EXT/INT marker with or without a trailing dot', () => {
    expect(parseHeadingFields('EXT/INT. 码头 - 夜')?.intExt).toBe('EXT_INT')
    expect(parseHeadingFields('INT/EXT 码头 - 夜')?.intExt).toBe('INT_EXT')
    expect(parseHeadingFields('外/内. 码头 - 夜')?.intExt).toBe('EXT_INT')
  })

  it('returns null for non-standard text', () => {
    expect(parseHeadingFields('雨下了一整夜')).toBeNull()
    expect(parseHeadingFields('')).toBeNull()
  })

  it('parses the rendered short marker form', () => {
    expect(parseHeadingFields('内. 旧货码头 - 夜')).toEqual({
      intExt: 'INT',
      location: '旧货码头',
      timeOfDay: '夜',
    })
    expect(parseHeadingFields('外. 茶馆后门 - 日')?.intExt).toBe('EXT')
    expect(parseHeadingFields('内外. 码头 - 夜')?.intExt).toBe('INT_EXT')
  })

  // 地点名允许带子地点(以连字符分隔):解析必须切在最后一个连字符,
  // 否则 "WHITE HOUSE - MASTER BEDROOM - DAY" 会被截成 "WHITE HOUSE"。
  it('parses dash-containing locations by splitting at the last separator', () => {
    expect(parseHeadingFields('INT. WHITE HOUSE - MASTER BEDROOM - DAY')).toEqual({
      intExt: 'INT',
      location: 'WHITE HOUSE - MASTER BEDROOM',
      timeOfDay: 'DAY',
    })
    expect(parseHeadingFields('内. 白宫 - 主卧室 - 日')).toEqual({
      intExt: 'INT',
      location: '白宫 - 主卧室',
      timeOfDay: '日',
    })
  })
})

describe('renderSceneHeadingText', () => {
  it('renders hollywood order with Chinese short markers', () => {
    expect(renderSceneHeadingText('内景. 旧货码头 - 夜', 'hollywood')).toBe(
      '内. 旧货码头 - 夜',
    )
    expect(renderSceneHeadingText('外景. 茶馆后门 - 日', 'hollywood')).toBe(
      '外. 茶馆后门 - 日',
    )
    // English-marker input renders the same Chinese marker.
    expect(renderSceneHeadingText('INT. 旧货码头 - 夜', 'hollywood')).toBe(
      '内. 旧货码头 - 夜',
    )
  })

  it('renders the already-rendered short marker form idempotently', () => {
    expect(renderSceneHeadingText('内. 旧货码头 - 夜', 'hollywood')).toBe(
      '内. 旧货码头 - 夜',
    )
    expect(renderSceneHeadingText('外. 茶馆后门 - 日', 'hollywood')).toBe('外. 茶馆后门 - 日')
  })

  it('renders asian order with the short I/O marker at the end', () => {
    expect(renderSceneHeadingText('内景. 旧货码头 - 夜', 'asian')).toBe(
      '旧货码头 夜 内',
    )
    expect(renderSceneHeadingText('外景. 茶馆后门 - 日', 'asian')).toBe(
      '茶馆后门 日 外',
    )
  })

  it('renders dash-containing locations without truncating them', () => {
    // 写入文档的原文是 hollywood 短标记形态;往返渲染必须保持地点全名。
    expect(
      renderSceneHeadingText('INT. WHITE HOUSE - MASTER BEDROOM - DAY', 'hollywood'),
    ).toBe('内. WHITE HOUSE - MASTER BEDROOM - DAY')
    expect(renderSceneHeadingText('内. 白宫 - 主卧室 - 日', 'hollywood')).toBe(
      '内. 白宫 - 主卧室 - 日',
    )
  })

  it('falls back to the raw text when parsing fails', () => {
    expect(renderSceneHeadingText('雨下了一整夜', 'hollywood')).toBe('雨下了一整夜')
  })
})

describe('renderCharacterCueText', () => {
  it('appends a full-width colon in asian format', () => {
    expect(renderCharacterCueText('阿纳托利', 'asian')).toBe('阿纳托利：')
    expect(renderCharacterCueText('阿纳托利', 'hollywood')).toBe('阿纳托利')
  })
})
