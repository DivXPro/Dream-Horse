import { describe, expect, it, afterEach } from 'vitest'
import type { Editor } from '@tiptap/core'
import {
  createMemoryEntityDictionary,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { CharacterId, SetId } from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import {
  INT_EXT_OPTIONS,
  TIME_OF_DAY_OPTIONS,
  intExtOptions,
  presetTimeOfDayFor,
  timeOfDayLabel,
  timeOfDayOptions,
} from '../extensions/heading-editor/constants.js'
import { setScriptLanguage } from '../i18n/index.js'
import {
  applyCharacterCueFields,
  applySceneHeadingFields,
} from '../extensions/heading-editor/apply-fields.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createDramaSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
  return { session, dictionary, editor }
}

function findFirstNodePos(editor: Editor, type: string): number {
  let found = -1
  editor.state.doc.descendants((node, nodePos) => {
    if (found === -1 && node.type.name === type) {
      found = nodePos
      return false
    }
    return true
  })
  if (found === -1) throw new Error(`no ${type} node found`)
  return found
}

describe('heading editing constants', () => {
  afterEach(() => setScriptLanguage('zh-CN'))

  it('defines the I/O marker options and the time-of-day choices', () => {
    expect(INT_EXT_OPTIONS).toEqual([
      { label: '内', value: 'INT' },
      { label: '外', value: 'EXT' },
      { label: '内外', value: 'INT_EXT' },
      { label: '外内', value: 'EXT_INT' },
    ])
    // 绝对时间在前,相对时间标记在后(连续/稍后/片刻之后/同时)。
    expect(TIME_OF_DAY_OPTIONS).toEqual([
      '日',
      '夜',
      '黄昏',
      '黎明',
      '清晨',
      '午后',
      '连续',
      '稍后',
      '片刻之后',
      '同时',
    ])
  })

  it('localizes the I/O markers and time-of-day values for English', () => {
    setScriptLanguage('en')
    expect(intExtOptions()).toEqual([
      { value: 'INT', label: 'INT' },
      { value: 'EXT', label: 'EXT' },
      { value: 'INT_EXT', label: 'INT/EXT' },
      { value: 'EXT_INT', label: 'EXT/INT' },
    ])
    expect(timeOfDayOptions()).toEqual([
      { value: '日', label: 'DAY' },
      { value: '夜', label: 'NIGHT' },
      { value: '黄昏', label: 'DUSK' },
      { value: '黎明', label: 'DAWN' },
      { value: '清晨', label: 'MORNING' },
      { value: '午后', label: 'AFTERNOON' },
      { value: '连续', label: 'CONTINUOUS' },
      { value: '稍后', label: 'LATER' },
      { value: '片刻之后', label: 'MOMENTS LATER' },
      { value: '同时', label: 'SAME TIME' },
    ])
  })

  it('keeps a custom time-of-day value as its own display label', () => {
    setScriptLanguage('en')
    expect(timeOfDayLabel('雨夜')).toBe('雨夜')
    expect(timeOfDayLabel('夜')).toBe('NIGHT')
  })

  it('recognizes a preset written in the drama language', () => {
    setScriptLanguage('en')
    expect(presetTimeOfDayFor('nuit', 'fr')).toBe('夜')
    expect(presetTimeOfDayFor('nuit pluvieuse', 'fr')).toBeNull()
  })

  // 场次的时段是自由文本:编辑器预设只有十个,Agent 会写「晨/昏」,英文剧本
  // 会写 NIGHT/MOMENTS LATER。展示层必须把这些同义写法都折到同一档并翻译,
  // 存储值一律不动(落库仍是原样)。
  it('translates non-preset time-of-day spellings in both directions', () => {
    setScriptLanguage('en')
    expect(timeOfDayLabel('晨')).toBe('MORNING')
    expect(timeOfDayLabel('傍晚')).toBe('DUSK')
    expect(timeOfDayLabel('凌晨')).toBe('LATE NIGHT')
    expect(timeOfDayLabel('中午')).toBe('NOON')
    expect(timeOfDayLabel('night')).toBe('NIGHT')
    expect(timeOfDayLabel('  moments   later ')).toBe('MOMENTS LATER')
    expect(timeOfDayLabel('SAME TIME')).toBe('SAME TIME')

    setScriptLanguage('zh-CN')
    expect(timeOfDayLabel('NIGHT')).toBe('夜')
    expect(timeOfDayLabel('Day')).toBe('日')
    expect(timeOfDayLabel('MORNING')).toBe('清晨')
    expect(timeOfDayLabel('EVENING')).toBe('晚上')
  })
})

describe('applySceneHeadingFields', () => {
  it('creates a new set, writes attrs/text, and upserts the dictionary', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const headingPos = findFirstNodePos(editor, 'sceneHeading')

    applySceneHeadingFields(
      editor,
      headingPos,
      { intExt: 'EXT', set: { name: '新码头' }, timeOfDay: '日' },
      dictionary,
    )
    await nextTick()

    const node = editor.state.doc.nodeAt(headingPos)
    expect(node?.attrs.intExt).toBe('EXT')
    expect(node?.attrs.timeOfDay).toBe('日')
    const setId = node?.attrs.setId as SetId
    expect(setId).toMatch(/^set_/)
    expect(setId).not.toBe('set_001')
    expect(dictionary.getSet(setId)?.name).toBe('新码头')
    expect(dictionary.getSets()).toHaveLength(3)
    expect(node?.textContent).toBe('外. 新码头 - 日')
    editor.destroy()
  })

  it('reuses an existing set id and its dictionary name', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const headingPos = findFirstNodePos(editor, 'sceneHeading')

    applySceneHeadingFields(
      editor,
      headingPos,
      { intExt: 'EXT', set: { id: 'set_001', name: '旧货码头' }, timeOfDay: '日' },
      dictionary,
    )
    await nextTick()

    const node = editor.state.doc.nodeAt(headingPos)
    expect(node?.attrs.intExt).toBe('EXT')
    expect(node?.attrs.setId).toBe('set_001')
    expect(dictionary.getSets()).toHaveLength(2)
    expect(node?.textContent).toBe('外. 旧货码头 - 日')
    editor.destroy()
  })
})

describe('applyCharacterCueFields', () => {
  it('creates a new character, writes attrs/text, and upserts the dictionary', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')

    applyCharacterCueFields(editor, cuePos, { name: '阿纳托利' }, dictionary)
    await nextTick()

    const node = editor.state.doc.nodeAt(cuePos)
    const characterId = node?.attrs.characterId as CharacterId
    expect(characterId).toMatch(/^character_/)
    expect(characterId).not.toBe('character_001')
    expect(dictionary.getCharacter(characterId)?.name).toBe('阿纳托利')
    expect(dictionary.getCharacters()).toHaveLength(3)
    expect(node?.textContent).toBe('阿纳托利')
    editor.destroy()
  })

  it('reuses an existing character id and its dictionary name', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')

    applyCharacterCueFields(editor, cuePos, { id: 'character_001' }, dictionary)
    await nextTick()

    const node = editor.state.doc.nodeAt(cuePos)
    expect(node?.attrs.characterId).toBe('character_001')
    expect(dictionary.getCharacters()).toHaveLength(2)
    expect(node?.textContent).toBe('林萧')
    editor.destroy()
  })
})
