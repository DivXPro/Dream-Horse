import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FORMAT_CONFIG,
  createWorkspaceSession,
  seedFeatureFilm,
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
})
