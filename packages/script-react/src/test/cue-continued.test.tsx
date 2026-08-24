import '@testing-library/jest-dom/vitest'
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { render, screen } from '@testing-library/react'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { isContinuedCue } from '../extensions/cue-continued.js'
import { ScriptEditor, createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createWorkspaceSession(seedFeatureFilm())
  return createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
}

function posOf(editor: Editor, blockId: string): number {
  let pos = -1
  editor.state.doc.forEach((node: PMNode, offset: number) => {
    if (node.attrs.blockId === blockId) pos = offset
  })
  if (pos === -1) throw new Error(`block not found: ${blockId}`)
  return pos
}

/** Append a cue right after `afterBlockId`; returns nothing (ids are fixed). */
function insertCueAfter(
  editor: Editor,
  afterBlockId: string,
  blockId: string,
  characterId: string | null,
  text = '',
) {
  const pos = posOf(editor, afterBlockId)
  let size = 0
  editor.state.doc.forEach((node: PMNode) => {
    if (node.attrs.blockId === afterBlockId) size = node.nodeSize
  })
  editor.commands.insertContentAt(pos + size, {
    type: 'characterCue',
    attrs: { blockId, characterId },
    ...(text ? { content: [{ type: 'text', text }] } : {}),
  })
}

describe('isContinuedCue', () => {
  it('the first cue of the document is not continued', async () => {
    const editor = createEditor()
    await nextTick()
    expect(isContinuedCue(editor.state.doc, posOf(editor, 'block_003'))).toBe(false)
    editor.destroy()
  })

  it('a cue by the same character right after their dialogue is continued', async () => {
    const editor = createEditor()
    await nextTick()
    insertCueAfter(editor, 'block_004', 'block_c1', 'character_001', '林萧')
    await nextTick()
    expect(isContinuedCue(editor.state.doc, posOf(editor, 'block_c1'))).toBe(true)
    editor.destroy()
  })

  it('an action beat between the two cues keeps the run alive', async () => {
    const editor = createEditor()
    await nextTick()
    insertCueAfter(editor, 'block_004', 'block_c1', 'character_001', '林萧')
    editor.commands.insertContentAt(posOf(editor, 'block_c1'), {
      type: 'action',
      attrs: { blockId: 'block_a1' },
      content: [{ type: 'text', text: '她环顾四周。' }],
    })
    await nextTick()
    expect(isContinuedCue(editor.state.doc, posOf(editor, 'block_c1'))).toBe(true)
    editor.destroy()
  })

  it('a scene heading breaks the run (fixture block_008 follows a heading)', async () => {
    const editor = createEditor()
    await nextTick()
    expect(isContinuedCue(editor.state.doc, posOf(editor, 'block_008'))).toBe(false)
    editor.destroy()
  })

  it('a different character speaking in between breaks the run', async () => {
    const editor = createEditor()
    await nextTick()
    insertCueAfter(editor, 'block_004', 'block_c1', null, '阿珍')
    insertCueAfter(editor, 'block_c1', 'block_c2', 'character_001', '林萧')
    await nextTick()
    expect(isContinuedCue(editor.state.doc, posOf(editor, 'block_c2'))).toBe(false)
    editor.destroy()
  })

  it('a blank cue (no id, no text) is never continued', async () => {
    const editor = createEditor()
    await nextTick()
    insertCueAfter(editor, 'block_004', 'block_c1', null)
    await nextTick()
    expect(isContinuedCue(editor.state.doc, posOf(editor, 'block_c1'))).toBe(false)
    editor.destroy()
  })
})

describe('cue CONT\'D marker rendering', () => {
  function renderEditor() {
    const editorRef: { current: Editor | null } = { current: null }
    const session = createWorkspaceSession(seedFeatureFilm())
    render(
      <ScriptEditor
        session={session}
        episodeId="episode_001"
        format="hollywood"
        entityDictionary={createMemoryEntityDictionary(seedFeatureFilmEntities())}
        editorRef={editorRef}
      />,
    )
    return { editorRef, session }
  }

  it("shows (CONT'D) in hollywood and （续） in asian, without touching the raw text", async () => {
    const { editorRef, session } = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!
    insertCueAfter(editor, 'block_004', 'block_c1', 'character_001', '林萧')
    await act(async () => {
      await nextTick()
    })

    const cues = document.querySelectorAll('.dl-character-cue')
    const inserted = cues[1]!
    expect(inserted.querySelector('.dl-cue-contd')?.textContent).toBe("(CONT'D)")
    // The marker is a render-time decoration: the raw cue text stays 林萧.
    let rawText = ''
    editor.state.doc.forEach((node: PMNode) => {
      if (node.attrs.blockId === 'block_c1') rawText = node.textContent
    })
    expect(rawText).toBe('林萧')

    act(() => {
      session.setPreferredFormat('asian')
    })
    await act(async () => {
      await nextTick()
    })
    expect(inserted.querySelector('.dl-cue-contd')?.textContent).toBe('（续）')
  })
})
