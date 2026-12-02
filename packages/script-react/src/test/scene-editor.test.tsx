import { createRef } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/core'
import { AllSelection, NodeSelection } from '@tiptap/pm/state'
import type { LoroNode } from 'loro-prosemirror'
import {
  createDramaSession,
  createMemoryEntityDictionary,
  seedFeatureFilm,
  seedFeatureFilmEntities,
  updateBlockText,
} from '@dreamloom/script-core'
import { describe, expect, it } from 'vitest'
import { ScriptEditor, ScriptScenePreview } from '../index.js'
import { moveBlockTransaction } from '../extensions/block-drag-handle.js'

const firstAction = '雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。'
const focalAction = '一只花猫从门缝里探出头来。'
const focalProps = { episodeId: 'episode_001', sceneId: 'scene_002', format: 'hollywood' } as const

function paste(editor: Editor, text: string, html = '') {
  fireEvent.paste(editor.view.dom, {
    clipboardData: { getData: (type: string) => type === 'text/html' ? html : text },
  })
}

function blockIds(editor: Editor) {
  const ids: string[] = []
  editor.state.doc.forEach((node) => ids.push(node.attrs.blockId))
  return ids
}

function outsideScene(session: ReturnType<typeof createDramaSession>) {
  return session.getEpisodeBlocks('episode_001').filter(({ blockId }) =>
    blockId !== 'block_005' && blockId !== 'block_006',
  )
}

async function mountSceneEditor(session = createDramaSession(seedFeatureFilm())) {
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const editorRef = createRef<Editor | null>()
  const host = render(
    <ScriptEditor {...focalProps} session={session} entityDictionary={dictionary} editorRef={editorRef} />,
  )
  await screen.findByText(focalAction)
  return { session, dictionary, editor: editorRef.current!, editorRef, host }
}

describe('single-scene screenplay editing', () => {
  it('opens only the requested scene and can switch scenes on the same session', async () => {
    const { host, editorRef, session, dictionary } = await mountSceneEditor()

    expect(blockIds(editorRef.current!)).toEqual(['block_005', 'block_006'])
    expect(screen.queryByText(firstAction)).not.toBeInTheDocument()
    expect(host.container.querySelector('.dl-outline')).toBeNull()

    host.rerender(
      <ScriptEditor {...focalProps} sceneId="scene_003" session={session} entityDictionary={dictionary} editorRef={editorRef} />,
    )
    await screen.findByText('再会。')
    expect(blockIds(editorRef.current!)).toEqual(['block_007', 'block_008', 'block_009', 'block_010'])
    expect(screen.queryByText(focalAction)).not.toBeInTheDocument()
  })

  it('uses the existing heading pickers to update the fixed heading in Loro', async () => {
    const { editor, session, dictionary } = await mountSceneEditor()
    const user = userEvent.setup()
    const before = outsideScene(session)
    const heading = editor.view.dom.querySelector('.dl-scene-heading')!

    await user.click(within(heading as HTMLElement).getByRole('button', { name: '外' }))
    await user.click(await screen.findByRole('option', { name: '内' }))
    await user.click(within(heading as HTMLElement).getByRole('button', { name: '茶馆后门' }))
    const setInput = await screen.findByLabelText(/搜索/)
    fireEvent.change(setInput, { target: { value: '渡轮机舱' } })
    await user.click(await screen.findByRole('option', { name: '创建「渡轮机舱」' }))
    await user.click(within(heading as HTMLElement).getByRole('button', { name: '日' }))
    await user.click(await screen.findByRole('option', { name: '夜' }))

    const set = dictionary.getSets().find(({ name }) => name === '渡轮机舱')
    expect(set).toBeDefined()
    expect(session.getEpisodeBlocks('episode_001')[4]).toMatchObject({
      type: 'sceneHeading',
      sceneId: 'scene_002',
      blockId: 'block_005',
      intExt: 'INT',
      setId: set!.id,
      timeOfDay: '夜',
      text: '内. 渡轮机舱 - 夜',
    })
    expect(blockIds(editor)).toEqual(['block_005', 'block_006'])
    expect(outsideScene(session)).toEqual(before)
  })

  it('preserves the set and omitted status of a legacy heading through editing and undo', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const { doc, containerId } = session.getEditorBinding('episode_001')
    const root = doc.getContainerById(containerId) as LoroNode
    const heading = root.get('children')?.get(4)
    const attrs = heading && 'get' in heading ? heading.get('attributes') : undefined
    if (!attrs) throw new Error('Expected the focal heading attributes')
    session.transaction(() => {
      attrs.delete('setId')
      attrs.delete('omitted')
      attrs.set('status', 'omitted')
    }, 'test:legacy-heading')
    const original = session.getEpisodeBlocks('episode_001')[4]!
    expect(original).toMatchObject({ setId: 'set_002', omitted: true })

    const { editor } = await mountSceneEditor(session)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^日$/ }))
    await user.click(await screen.findByRole('option', { name: /^夜$/ }))
    expect(session.getEpisodeBlocks('episode_001')[4]).toMatchObject({
      setId: 'set_002',
      omitted: true,
      timeOfDay: '夜',
    })
    fireEvent.keyDown(editor.view.dom, { key: 'z', ctrlKey: true })
    expect(session.getEpisodeBlocks('episode_001')[4]).toEqual(original)
  })

  it('protects the heading from deletion, conversion, clipboard replacement, and drag transactions', async () => {
    const { editor, session } = await mountSceneEditor()
    const before = session.getEpisodeBlocks('episode_001')
    const { view } = editor

    act(() => {
      editor.commands.setTextSelection(1)
      fireEvent.keyDown(view.dom, { key: 'Backspace' })
      fireEvent.keyDown(view.dom, { key: 'Tab' })
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)))
      fireEvent.keyDown(view.dom, { key: 'Delete' })
      view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)))
      paste(editor, 'Replacement for the whole document')
      editor.commands.setTextSelection(view.state.doc.content.size - 1)
      paste(editor, '', '<h2 data-block-type="scene-heading">Another location</h2>')
      editor.commands.convertBlocksToFormat('sceneHeading')
      expect(editor.commands.createScene({ intExt: 'EXT', timeOfDay: '夜' })).toBe(false)
      const move = moveBlockTransaction(view.state, 0, view.state.doc.content.size)
      expect(move).not.toBeNull()
      view.dispatch(move!)
    })

    expect(blockIds(editor)).toEqual(['block_005', 'block_006'])
    expect(session.getEpisodeBlocks('episode_001')).toEqual(before)
  })

  it('continues writing with Enter and Tab without creating another heading', async () => {
    const { editor, session } = await mountSceneEditor()
    const before = outsideScene(session)

    act(() => {
      editor.commands.setTextSelection(1)
      fireEvent.keyDown(editor.view.dom, { key: 'Enter' })
      expect(editor.state.selection.$from.parent.type.name).toBe('action')
      fireEvent.keyDown(editor.view.dom, { key: 'Tab' })
      expect(editor.state.selection.$from.parent.type.name).toBe('characterCue')
      fireEvent.keyDown(editor.view.dom, { key: 'Enter' })
      paste(editor, 'Meet me at the ferry.')
      expect(editor.state.selection.$from.parent.type.name).toBe('dialogue')
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'focal-transition' },
      })
      editor.commands.setTextSelection(editor.state.doc.content.size - 1)
      fireEvent.keyDown(editor.view.dom, { key: 'Enter' })
      expect(editor.state.selection.$from.parent.type.name).toBe('action')
    })

    expect(session.getEpisodeBlocks('episode_001').slice(4, 10).map(({ type }) => type)).toEqual([
      'sceneHeading', 'characterCue', 'dialogue', 'action', 'transition', 'action',
    ])
    expect(session.getEpisodeBlocks('episode_001')[6]?.text).toBe('Meet me at the ferry.')
    const originalIds = new Set(before.map(({ blockId }) => blockId))
    expect(session.getEpisodeBlocks('episode_001').filter(({ blockId }) => originalIds.has(blockId))).toEqual(before)
  })

  it('shows the scene preview and both mounted editors observe each other’s Loro changes', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const sceneRef = createRef<Editor | null>()
    const episodeRef = createRef<Editor | null>()
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    render(
      <>
        <div data-testid="scene">
          <ScriptEditor {...focalProps} session={session} entityDictionary={dictionary} editorRef={sceneRef} />
        </div>
        <div data-testid="episode">
          <ScriptEditor episodeId="episode_001" format="hollywood" session={session} editorRef={episodeRef} />
        </div>
        <div data-testid="preview">
          <ScriptScenePreview {...focalProps} session={session} entityDictionary={dictionary} />
        </div>
      </>,
    )
    const scoped = within(screen.getByTestId('scene'))
    const full = within(screen.getByTestId('episode'))
    const preview = screen.getByTestId('preview')
    await scoped.findByText(focalAction)
    await full.findByText(firstAction)

    expect(preview).toHaveTextContent(focalAction)
    expect(preview).not.toHaveTextContent(firstAction)
    expect(preview.querySelector('[contenteditable]')).toBeNull()

    act(() => {
      const editor = sceneRef.current!
      editor.commands.setTextSelection(editor.state.doc.content.size - 1)
      paste(editor, 'A whistle sounds.')
    })
    await full.findByText(`${focalAction}A whistle sounds.`)
    expect(preview).toHaveTextContent(`${focalAction}A whistle sounds.`)

    act(() => {
      const editor = episodeRef.current!
      editor.state.doc.forEach((node, pos) => {
        if (node.attrs.blockId === 'block_006') {
          editor.commands.insertContentAt(pos + 1, 'Outside editor: ')
        }
      })
    })
    await scoped.findByText(`Outside editor: ${focalAction}A whistle sounds.`)
  })

  it('undoes scoped edits while keeping same-scene imports and writes to other scenes', async () => {
    const { editor, session } = await mountSceneEditor()
    const replica = createDramaSession(seedFeatureFilm())
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' Local')
      updateBlockText(session, { blockId: 'block_002', text: 'Another scene is changing.' })
      replica.transaction(() => {
        const binding = replica.getEditorBinding('episode_001')
        const root = binding.doc.getContainerById(binding.containerId) as LoroNode
        const body = root.get('children')?.get(5)
        const bodyText = body && 'get' in body ? body.get('children')?.get(0) : undefined
        if (!bodyText || !('insert' in bodyText)) throw new Error('Expected the focal action text container')
        bodyText.insert(0, 'Remote ')
      }, 'test:remote-prefix')
      session.importUpdate(replica.exportUpdate())
    })
    await screen.findByText(`Remote ${focalAction} Local`)

    fireEvent.keyDown(editor.view.dom, { key: 'z', ctrlKey: true })
    await screen.findByText(`Remote ${focalAction}`)
    expect(session.getBlockText('block_002')).toBe('Another scene is changing.')
    fireEvent.keyDown(editor.view.dom, { key: 'z', ctrlKey: true, shiftKey: true })
    await screen.findByText(`Remote ${focalAction} Local`)
  })

  it('fails closed when the scene is missing', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const before = session.getEpisodeBlocks('episode_001')
    const editorRef = createRef<Editor | null>()
    render(<ScriptEditor {...focalProps} sceneId="missing" session={session} editorRef={editorRef} />)

    await waitFor(() => expect(editorRef.current?.isEditable).toBe(false))
    act(() => {
      editorRef.current?.commands.insertContent('This must not enter another scene.')
    })
    expect(session.getEpisodeBlocks('episode_001')).toEqual(before)
  })
})
