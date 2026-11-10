import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FORMAT_CONFIG,
  createDramaSession,
  seedFeatureFilm,
  setPreferredFormat,
  setSceneStatus,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('script editor core', () => {
  it('uses the episode-specific Loro container and preserves block IDs after format change', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const before = editor.getJSON()

    editor.commands.setScriptFormat('asian')

    expect(editor.getJSON()).toEqual(before)
    editor.destroy()
  })

  it('drops associated rows when a scene block is deleted in normal editing', async () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertShot({
      id: 'shot_cascade',
      episodeId: 'episode_001',
      sceneId: 'scene_002',
      order: 0,
      description: '一只花猫从门缝里探出头来。',
      createdAt: 0,
    })
    session.upsertProductionRoll({
      id: 'roll_cascade',
      episodeId: 'episode_001',
      sceneId: 'scene_002',
      order: 0,
      createdAt: 0,
    })
    session.upsertProductionShot({
      id: 'pshot_cascade',
      episodeId: 'episode_001',
      sceneId: 'scene_002',
      rollId: 'roll_cascade',
      order: 0,
      text: '花猫探头。',
      createdAt: 0,
    })
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const sceneIds = () =>
      (editor.getJSON().content ?? [])
        .filter((node) => node.type === 'sceneHeading')
        .map((node) => node.attrs?.['sceneId'])
    expect(sceneIds()).toEqual(['scene_001', 'scene_002', 'scene_003'])

    let from = -1
    let to = -1
    editor.state.doc.forEach((node, offset) => {
      if (node.type.name !== 'sceneHeading') return
      if (from === -1 && node.attrs['sceneId'] === 'scene_002') from = offset
      else if (from !== -1 && to === -1) to = offset
    })
    if (to === -1) to = editor.state.doc.content.size
    editor.chain().focus().deleteRange({ from, to }).run()
    await nextTick()

    expect(sceneIds()).toEqual(['scene_001', 'scene_003'])
    expect(session.getScene('scene_002')).toBeUndefined()
    expect(session.getShotsByScene('scene_002')).toEqual([])
    expect(session.getProductionShotsByScene('scene_002')).toEqual([])
    expect(session.getProductionRollsByScene('scene_002')).toEqual([])
    editor.destroy()
  })

  it('reflects a local insertion in a second editor bound to the same episode container', async () => {
    const sessionA = createDramaSession(seedFeatureFilm())
    const a = createScriptEditor({
      session: sessionA,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const sessionB = createDramaSession(seedFeatureFilm())
    const b = createScriptEditor({
      session: sessionB,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    a.commands.insertContent({
      type: 'action',
      attrs: { blockId: 'block_new' },
      content: [{ type: 'text', text: '新段落' }],
    })
    sessionB.importUpdate(sessionA.exportUpdate())
    await nextTick()

    expect(b.getJSON()).toEqual(a.getJSON())
    a.destroy()
    b.destroy()
  })

  it('undoes only the local insertion', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const before = editor.getJSON()

    editor.commands.insertContent({
      type: 'action',
      attrs: { blockId: 'block_undo' },
      content: [{ type: 'text', text: '待撤销' }],
    })
    editor.commands.undo()
    await nextTick()

    expect(editor.getJSON()).toEqual(before)
    editor.destroy()
  })

  it('parses and serializes custom nodes with their stable ID attributes', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const jsonBefore = editor.getJSON()

    const html = editor.getHTML()
    editor.commands.setContent(html)

    expect(editor.getJSON()).toEqual(jsonBefore)
    editor.destroy()
  })

  it('renders scene numbers in the editor without touching getJSON', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const jsonBefore = editor.getJSON()

    // Hidden by default: the span stays mounted but carries the hidden flag.
    const initiallyHidden = editor.view.dom.querySelector('.dl-scene-no') as HTMLElement | null
    expect(initiallyHidden?.hidden).toBe(true)

    session.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, showSceneNumbers: true })
    await nextTick()
    const numbers = await Promise.resolve(
      Array.from(editor.view.dom.querySelectorAll('.dl-scene-no')).map((el) => el.textContent),
    )
    expect(numbers).toEqual(['1.', '2.', '3.'])

    session.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, minimal: true })
    await nextTick()
    const hidden = editor.view.dom.querySelector('.dl-scene-no') as HTMLElement | null
    expect(hidden?.hidden).toBe(true)

    session.setFormatConfig({
      ...DEFAULT_FORMAT_CONFIG,
      showSceneNumbers: true,
      numberingStyle: 'asian',
    })
    await nextTick()
    const asianNumbers = Array.from(editor.view.dom.querySelectorAll('.dl-scene-no')).map(
      (el) => el.textContent,
    )
    expect(asianNumbers).toEqual(['第1场', '第2场', '第3场'])

    expect(editor.getJSON()).toEqual(jsonBefore)
    editor.destroy()
  })

  it('shows the omitted text for an omitted scene', async () => {
    const session = createDramaSession(seedFeatureFilm())
    session.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, showSceneNumbers: true })
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    setSceneStatus(session, { sceneId: 'scene_002', status: 'omitted' })
    await nextTick()

    const numbers = Array.from(editor.view.dom.querySelectorAll('.dl-scene-no'))
    expect(numbers[1]?.textContent).toBe('OMITTED')
    editor.destroy()
  })

  it('renders the heading as editable segments with the raw content kept in layout', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const jsonBefore = editor.getJSON()

    const formatted = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
    expect(formatted?.textContent).toBe('内. 旧货码头 - 夜')
    expect(formatted?.querySelectorAll('.dl-heading-segment')).toHaveLength(3)
    // Regression lock: the raw content must never be display:none while blurred
    // (Chromium drops caret input in hidden contenteditable children); it stays
    // transparent but in the layout.
    const blurredContent = editor.view.dom.querySelector('.dl-scene-heading-content') as HTMLElement | null
    expect(blurredContent?.hidden).toBe(false)
    expect(blurredContent?.style.color).toBe('transparent')

    expect(editor.getJSON()).toEqual(jsonBefore)
    editor.destroy()
  })

  it('keeps the formatted segments visible regardless of editor focus', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    // The segments are always the display; focus toggles only whether a segment
    // is being edited, never the whole heading's visibility.
    editor.view.dom.dispatchEvent(new FocusEvent('focus'))
    editor.commands.setTextSelection(2)
    await nextTick()
    const formatted = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
    expect(formatted?.textContent).toBe('内. 旧货码头 - 夜')

    editor.view.dom.dispatchEvent(new FocusEvent('blur'))
    await nextTick()
    expect(formatted?.textContent).toBe('内. 旧货码头 - 夜')
    const content = editor.view.dom.querySelector('.dl-scene-heading-content') as HTMLElement | null
    expect(content?.style.color).toBe('transparent')

    // A full-doc rebuild keeps the segment display.
    editor.commands.setContent(editor.getHTML())
    await nextTick()
    const rebuilt = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
    expect(rebuilt?.textContent).toBe('内. 旧货码头 - 夜')

    editor.destroy()
  })

  it('switches the formatted heading when the format changes', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    await nextTick()

    session.setPreferredFormat('asian')
    await nextTick()
    const formatted = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
    expect(formatted?.textContent).toBe('旧货码头 夜 内')

    session.setPreferredFormat('hollywood')
    await nextTick()
    expect(formatted?.textContent).toBe('内. 旧货码头 - 夜')
    editor.destroy()
  })

  it('appends the asian colon to character cues', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    const colon = editor.view.dom.querySelector('.dl-cue-colon') as HTMLElement | null
    expect(colon?.hidden).toBe(true)

    session.setPreferredFormat('asian')
    await nextTick()
    expect(colon?.hidden).toBe(false)
    editor.destroy()
  })

  // 删除唯一剩余的空白块会清空文档,ProseMirror 按 schema 注册顺序用首个
  // 块类型填充空文档;若填出无稳定 id 的 sceneHeading,绑定层会把它写进
  // Loro,严格导出当场报「sceneHeading 缺少稳定 id」。
  it('fills an emptied document without an id-less sceneHeading', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    editor.view.dispatch(editor.state.tr.delete(0, editor.state.doc.content.size))
    const first = editor.state.doc.firstChild
    expect(first?.type.name).toBe('action')

    // 绑定已把填充块同步进 Loro;严格导出不能再报错。
    expect(() => session.exportSnapshot()).not.toThrow()
    editor.destroy()
  })
})
