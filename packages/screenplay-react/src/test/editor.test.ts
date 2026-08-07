import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FORMAT_CONFIG,
  createWorkspaceSession,
  seedFeatureFilm,
  setPreferredFormat,
  setSceneStatus,
} from '@dreamloom/screenplay-core'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('screenplay editor core', () => {
  it('uses the episode-specific Loro container and preserves block IDs after format change', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const before = editor.getJSON()

    editor.commands.setScreenplayFormat('asian')

    expect(editor.getJSON()).toEqual(before)
    editor.destroy()
  })

  it('reflects a local insertion in a second editor bound to the same episode container', async () => {
    const sessionA = createWorkspaceSession(seedFeatureFilm())
    const a = createScriptEditor({
      session: sessionA,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const sessionB = createWorkspaceSession(seedFeatureFilm())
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
    const session = createWorkspaceSession(seedFeatureFilm())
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
    const session = createWorkspaceSession(seedFeatureFilm())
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
    const session = createWorkspaceSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const jsonBefore = editor.getJSON()

    const numbers = await Promise.resolve(
      Array.from(editor.view.dom.querySelectorAll('.dl-scene-no')).map((el) => el.textContent),
    )
    expect(numbers).toEqual(['1.', '2.', '3.'])

    session.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, minimal: true })
    await nextTick()
    const hidden = editor.view.dom.querySelector('.dl-scene-no') as HTMLElement | null
    expect(hidden?.hidden).toBe(true)

    session.setFormatConfig({ ...DEFAULT_FORMAT_CONFIG, numberingStyle: 'asian' })
    await nextTick()
    const asianNumbers = Array.from(editor.view.dom.querySelectorAll('.dl-scene-no')).map(
      (el) => el.textContent,
    )
    expect(asianNumbers).toEqual(['第1场', '第2场', '第3场'])

    expect(editor.getJSON()).toEqual(jsonBefore)
    editor.destroy()
  })

  it('shows the omitted text for an omitted scene', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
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

  it('shows the reordered heading when blurred and the raw text when focused', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const jsonBefore = editor.getJSON()

    // No selection inside the first heading → formatted display visible, raw text transparent.
    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    await nextTick()
    const formatted = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
    expect(formatted?.textContent).toBe('INT. 旧货码头仓库 - 夜')
    expect(formatted?.style.visibility).toBe('visible')
    // Regression lock: the raw content must never be display:none while blurred
    // (Chromium drops caret input in hidden contenteditable children).
    const blurredContent = editor.view.dom.querySelector('.dl-scene-heading-content') as HTMLElement | null
    expect(blurredContent?.hidden).toBe(false)

    // Selection inside the first heading → raw content visible (color normal).
    editor.view.dom.dispatchEvent(new FocusEvent('focus'))
    editor.commands.setTextSelection(2)
    await nextTick()
    const content = editor.view.dom.querySelector('.dl-scene-heading-content') as HTMLElement | null
    expect(content?.style.color).toBe('')
    const formattedNow = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
    expect(formattedNow?.style.visibility).toBe('hidden')

    expect(editor.getJSON()).toEqual(jsonBefore)
    editor.destroy()
  })

  it('exits heading editing mode when the editor loses focus', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    // Focused editor with the caret inside the first heading → editing view.
    editor.view.dom.dispatchEvent(new FocusEvent('focus'))
    editor.commands.setTextSelection(2)
    await nextTick()
    const content = editor.view.dom.querySelector('.dl-scene-heading-content') as HTMLElement | null
    const formatted = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
    expect(content?.style.color).toBe('')
    expect(formatted?.style.visibility).toBe('hidden')

    // A click outside the editor blurs it: the PM selection is still parked
    // inside the heading, but editing must drop back to the formatted display
    // so the heading is not stuck in the raw/editing view.
    editor.view.dom.dispatchEvent(new FocusEvent('blur'))
    await nextTick()
    expect(formatted?.style.visibility).toBe('visible')
    expect(content?.style.color).toBe('transparent')

    // Even a full-doc rebuild (Loro can recreate NodeViews) must keep the
    // heading blurred while the editor has no focus.
    editor.commands.setContent(editor.getHTML())
    await nextTick()
    const rebuilt = editor.view.dom.querySelector('.dl-scene-heading-formatted') as HTMLElement | null
    expect(rebuilt?.style.visibility).toBe('visible')

    editor.destroy()
  })

  it('switches the formatted heading when the format changes', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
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
    expect(formatted?.textContent).toBe('旧货码头仓库 夜 内')

    session.setPreferredFormat('hollywood')
    await nextTick()
    expect(formatted?.textContent).toBe('INT. 旧货码头仓库 - 夜')
    editor.destroy()
  })

  it('appends the asian colon to character cues', async () => {
    const session = createWorkspaceSession(seedFeatureFilm())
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
})
