import '@testing-library/jest-dom/vitest'
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { CONVERTIBLE_BLOCK_TYPES } from '../extensions/block-convert.js'
import { ScriptEditor } from '../index.js'
import { registerScriptComponents } from '../component-registry.js'
import type { FormatPanelProps } from '../components/FormatPanel.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function renderEditor() {
  const editorRef: { current: Editor | null } = { current: null }
  render(
    <ScriptEditor
      session={createWorkspaceSession(seedFeatureFilm())}
      episodeId="episode_001"
      format="hollywood"
      entityDictionary={createMemoryEntityDictionary(seedFeatureFilmEntities())}
      editorRef={editorRef}
    />,
  )
  return editorRef
}

/** Focus the editor and select across the first two blocks. */
async function focusAndSelect(editor: Editor) {
  const pm = editor.view.dom
  fireEvent.focus(pm)
  const first = editor.state.doc.child(0)
  const second = editor.state.doc.child(1)
  const from = 1
  const to = first.nodeSize + second.nodeSize - 1
  act(() => {
    editor.commands.setTextSelection(TextSelection.create(editor.state.doc, from, to))
  })
  await act(async () => {
    await nextTick()
  })
}

describe('format panel', () => {
  it('renders the registered panel instead of the built-in one', async () => {
    const Stub = ({ blockTypes, current, convert }: FormatPanelProps) => (
      <button type="button" data-testid="stub-panel" onClick={() => convert('dialogue')}>
        stub:{blockTypes.length}:{current ?? 'mixed'}
      </button>
    )
    const unregister = registerScriptComponents({ formatPanel: Stub })
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    await focusAndSelect(editor)
    const stub = await screen.findByTestId('stub-panel')
    // Two covered blocks of different types read as mixed.
    expect(stub.textContent).toBe('stub:2:mixed')
    // The built-in chrome is fully replaced.
    expect(screen.queryByTestId('dl-format-panel-dialogue')).toBeNull()

    // The injected convert callback runs the real conversion.
    fireEvent.click(stub)
    await nextTick()
    expect(editor.state.doc.child(0).type.name).toBe('dialogue')
    expect(editor.state.doc.child(1).type.name).toBe('dialogue')
    unregister()
  })

  it('falls back to the built-in panel when nothing is registered', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    await focusAndSelect(editorRef.current!)
    // The shell anchors the panel; the built-in horizontal buttons render inside.
    expect(await screen.findByTestId('dl-format-panel')).not.toBeNull()
    // One button per convertible type; mixed selection highlights none.
    for (const type of CONVERTIBLE_BLOCK_TYPES) {
      const button = screen.getByTestId(`dl-format-panel-${type}`)
      expect(button).not.toHaveAttribute('data-selected')
    }
    expect(screen.getByTestId('dl-format-panel').textContent).toContain('2 块')
  })
})
