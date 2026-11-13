import '@testing-library/jest-dom/vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TextSelection, NodeSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import {
  createMemoryEntityDictionary,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { SelectionActionBar } from '../components/SelectionActionBar.js'
import type { SelectionSnapshot } from '../components/SelectionActionBar.js'
import { registerScriptComponents } from '../component-registry.js'
import { readSelection, selectBlockRange, selectBlockRanges } from '../extensions/selection-actions.js'
import { createScriptEditor, destroyScriptEditor, ScriptEditor } from '../index.js'

const cssPath = ['packages/script-react/src/styles.css', 'src/styles.css']
  .map((path) => resolve(process.cwd(), path))
  .find(existsSync)
if (!cssPath) throw new Error('styles.css not found')
const css = readFileSync(cssPath, 'utf8')

function declarations(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`selector not found: ${selector}`)
  return css.slice(css.indexOf('{', start), css.indexOf('}', start))
}

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

const selection: SelectionSnapshot = {
  blockId: 'b1',
  blockType: 'dialogue',
  from: 0,
  to: 3,
  text: '她喊。',
  rect: { left: 10, top: 10, width: 20, height: 10 },
  wholeBlock: false,
  crossBlock: false,
  anchors: [{ blockId: 'b1', from: 0, to: 3 }],
}

const TONE_PRESETS = ['restrained', 'intense', 'colloquial', 'literary'] as const

describe('selection action bar', () => {
  it('shows the inline prompt, two primary edits and a More menu', () => {
    render(<SelectionActionBar selection={selection} onAction={() => {}} onClose={() => {}} />)
    const actions = screen.getAllByTestId(/dl-selection-action-/)
    expect(actions).toHaveLength(3)
    expect(screen.getByTestId('dl-selection-prompt')).toBeTruthy()
    expect(screen.getByTestId('dl-selection-action-polish')).toBeTruthy()
    expect(screen.getByTestId('dl-selection-action-tighten')).toBeTruthy()
    expect(screen.getByTestId('dl-selection-action-more')).toBeTruthy()
    expect(screen.queryByTestId('dl-selection-action-custom')).toBeNull()
    expect(screen.queryByTestId('dl-selection-close')).toBeNull()
    // The remaining rewrite actions live behind More, not in the pill.
    for (const action of ['expand', 'translate', 'tone']) {
      expect(screen.queryByTestId(`dl-selection-action-${action}`)).toBeNull()
    }
    expect(screen.queryByTestId('dl-selection-menu')).toBeNull()
  })

  it('opens More with the remaining rewrites, tones and AI edit, one id each', async () => {
    const onAction = vi.fn()
    render(<SelectionActionBar selection={selection} onAction={onAction} onClose={() => {}} />)

    await userEvent.click(screen.getByTestId('dl-selection-action-more'))
    expect(screen.getByTestId('dl-selection-action-more').getAttribute('aria-expanded')).toBe(
      'true',
    )
    const menu = screen.getByTestId('dl-selection-menu')
    expect(
      Array.from(menu.querySelectorAll('[role="menuitem"]')).map((item) =>
        item.getAttribute('data-testid'),
      ),
    ).toEqual([
      'dl-selection-menu-expand',
      'dl-selection-menu-translate',
      'dl-selection-menu-restrained',
      'dl-selection-menu-intense',
      'dl-selection-menu-colloquial',
      'dl-selection-menu-literary',
      'dl-selection-menu-custom',
    ])
    // Close the menu the ordering check left open: each pick starts from the trigger.
    await userEvent.click(screen.getByTestId('dl-selection-action-more'))
    expect(screen.queryByTestId('dl-selection-menu')).toBeNull()

    for (const action of ['expand', 'translate'] as const) {
      await userEvent.click(screen.getByTestId('dl-selection-action-more'))
      await userEvent.click(screen.getByTestId(`dl-selection-menu-${action}`))
      expect(onAction).toHaveBeenLastCalledWith(action, undefined)
    }
    for (const tone of TONE_PRESETS) {
      await userEvent.click(screen.getByTestId('dl-selection-action-more'))
      await userEvent.click(screen.getByTestId(`dl-selection-menu-${tone}`))
      expect(onAction).toHaveBeenLastCalledWith('tone', tone)
    }

    await userEvent.click(screen.getByTestId('dl-selection-action-more'))
    await userEvent.click(screen.getByTestId('dl-selection-menu-custom'))
    expect(onAction).toHaveBeenLastCalledWith('custom')
  })

  it('emits an inline instruction as a custom edit request', async () => {
    const onAction = vi.fn()
    render(<SelectionActionBar selection={selection} onAction={onAction} onClose={() => {}} />)
    const prompt = screen.getByTestId('dl-selection-prompt')
    await userEvent.type(prompt, '让这句话更克制')
    // The prompt owns the bar while typing: primary actions step aside for Send.
    expect(screen.queryByTestId('dl-selection-action-polish')).toBeNull()
    expect(screen.queryByTestId('dl-selection-action-more')).toBeNull()
    await userEvent.click(screen.getByTestId('dl-selection-send'))
    expect(onAction).toHaveBeenCalledWith('custom', undefined, '让这句话更克制')
  })

  it('degrades to the single custom action for a structured block', () => {
    render(
      <SelectionActionBar
        selection={{ ...selection, blockType: 'sceneHeading' }}
        onAction={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getAllByTestId(/dl-selection-action-/)).toHaveLength(1)
    expect(screen.queryByTestId('dl-selection-action-more')).toBeNull()
    expect(screen.getByTestId('dl-selection-action-custom')).toBeTruthy()
  })

  it('degrades to the single custom action for a block-spanning selection', () => {
    render(
      <SelectionActionBar
        selection={{ ...selection, crossBlock: true }}
        onAction={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getAllByTestId(/dl-selection-action-/)).toHaveLength(1)
    expect(screen.queryByTestId('dl-selection-action-more')).toBeNull()
    expect(screen.getByTestId('dl-selection-action-custom')).toBeTruthy()
  })

  it('opens the rewrite menu from the keyboard and picks with Enter', async () => {
    const onAction = vi.fn()
    render(<SelectionActionBar selection={selection} onAction={onAction} onClose={() => {}} />)
    const trigger = screen.getByTestId('dl-selection-action-more')
    trigger.focus()

    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByTestId('dl-selection-menu')).toBeTruthy()
    // Focus lands on the first item, ArrowDown moves down the list.
    expect(document.activeElement).toBe(screen.getByTestId('dl-selection-menu-expand'))
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByTestId('dl-selection-menu-translate'))
    await userEvent.keyboard('{Enter}')
    expect(onAction).toHaveBeenCalledWith('translate', undefined)
    expect(screen.queryByTestId('dl-selection-menu')).toBeNull()
  })

  it('closes the menu with Escape, keeps the bar, and returns focus to the trigger', async () => {
    const onAction = vi.fn()
    render(<SelectionActionBar selection={selection} onAction={onAction} onClose={() => {}} />)
    const trigger = screen.getByTestId('dl-selection-action-more')
    trigger.focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByTestId('dl-selection-menu-expand'))

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByTestId('dl-selection-menu')).toBeNull()
    expect(screen.getByTestId('dl-selection-bar')).toBeTruthy()
    expect(document.activeElement).toBe(trigger)
    expect(onAction).not.toHaveBeenCalled()
  })

  it('renders nothing without a selection or with only whitespace', () => {
    const { container, rerender } = render(
      <SelectionActionBar selection={null} onAction={() => {}} onClose={() => {}} />,
    )
    expect(container.firstChild).toBeNull()
    rerender(
      <SelectionActionBar
        selection={{ ...selection, text: '   ' }}
        onAction={() => {}}
        onClose={() => {}}
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('opens the custom action with Mod-J while visible', () => {
    const onAction = vi.fn()
    render(<SelectionActionBar selection={selection} onAction={onAction} onClose={() => {}} />)
    fireEvent.keyDown(document.body, { key: 'j', metaKey: true })
    expect(onAction).toHaveBeenCalledWith('custom')
  })

  it('arms no shortcut while the bar renders nothing', () => {
    const onAction = vi.fn()
    const { container } = render(
      <SelectionActionBar
        selection={{ ...selection, text: '   ' }}
        onAction={onAction}
        onClose={() => {}}
      />,
    )
    expect(container.firstChild).toBeNull()
    fireEvent.keyDown(document.body, { key: 'j', metaKey: true })
    expect(onAction).not.toHaveBeenCalled()
  })

  it('ignores Mod-J raised outside the editor', () => {
    const onAction = vi.fn()
    const editorElement = document.createElement('div')
    const input = document.createElement('input')
    document.body.append(editorElement, input)
    try {
      render(
        <SelectionActionBar
          selection={selection}
          onAction={onAction}
          onClose={() => {}}
          editorElement={editorElement}
        />,
      )
      // Another control keeps its own Cmd-J: the editor must not hijack it.
      fireEvent.keyDown(input, { key: 'j', metaKey: true })
      expect(onAction).not.toHaveBeenCalled()
      fireEvent.keyDown(editorElement, { key: 'j', metaKey: true })
      expect(onAction).toHaveBeenCalledWith('custom')
    } finally {
      editorElement.remove()
      input.remove()
    }
  })

  it('closes the rewrite menu when the selection moves on', async () => {
    const { rerender } = render(
      <SelectionActionBar selection={selection} onAction={() => {}} onClose={() => {}} />,
    )
    await userEvent.click(screen.getByTestId('dl-selection-action-more'))
    expect(screen.getByTestId('dl-selection-menu-literary')).not.toBeNull()
    rerender(
      <SelectionActionBar
        selection={{ ...selection, from: 1, to: 4 }}
        onAction={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.queryByTestId('dl-selection-menu-literary')).toBeNull()
  })

})

describe('selection snapshot', () => {
  const open: { editor: Editor; element: HTMLElement }[] = []

  async function createEditor() {
    const element = document.createElement('div')
    document.body.appendChild(element)
    const editor = await act(async () => {
      const created = createScriptEditor({
        session: createDramaSession(seedFeatureFilm()),
        episodeId: 'episode_001',
        format: 'hollywood',
        dictionary: createMemoryEntityDictionary(seedFeatureFilmEntities()),
        element,
      })
      // The episode document arrives from the Loro bridge one tick later.
      await nextTick()
      return created
    })
    open.push({ editor, element })
    return editor
  }

  afterEach(async () => {
    for (const { editor, element } of open.splice(0)) {
      await act(async () => {
        destroyScriptEditor(editor)
      })
      element.remove()
    }
  })

  function blockPos(editor: Editor, blockId: string): number {
    let found = -1
    editor.state.doc.descendants((node, pos) => {
      if (found === -1 && node.attrs.blockId === blockId) {
        found = pos
        return false
      }
      return true
    })
    if (found === -1) throw new Error(`no block ${blockId}`)
    return found
  }

  function select(editor: Editor, from: number, to: number) {
    act(() => {
      editor.commands.setTextSelection(TextSelection.create(editor.state.doc, from, to))
    })
  }

  it('reads an in-block character range in document order', async () => {
    const editor = await createEditor()
    const pos = blockPos(editor, 'block_004')
    select(editor, pos + 1, pos + 3)
    expect(readSelection(editor.view)).toMatchObject({
      blockId: 'block_004',
      blockType: 'dialogue',
      from: 0,
      to: 2,
      text: '我被',
      wholeBlock: false,
      crossBlock: false,
    })
  })

  it('counts inline atoms as zero characters', async () => {
    const editor = await createEditor()
    const pos = blockPos(editor, 'block_004')
    await act(async () => {
      editor.commands.insertContentAt(pos + 1, [
        { type: 'characterMention', attrs: { characterId: 'character_001' } },
      ])
      await nextTick()
    })
    // One extra document position (the atom) but no extra character.
    select(editor, pos + 1, pos + 4)
    expect(readSelection(editor.view)).toMatchObject({ from: 0, to: 2, text: '我被' })
  })

  it('marks a selection covering the whole block text', async () => {
    const editor = await createEditor()
    const pos = blockPos(editor, 'block_004')
    const node = editor.state.doc.nodeAt(pos)!
    select(editor, pos + 1, pos + node.nodeSize - 1)
    expect(readSelection(editor.view)).toMatchObject({
      from: 0,
      to: node.textContent.length,
      wholeBlock: true,
      crossBlock: false,
    })
  })

  it('flags a selection spanning several blocks and clamps it to the first block', async () => {
    const editor = await createEditor()
    const start = blockPos(editor, 'block_002')
    const startNode = editor.state.doc.nodeAt(start)!
    const end = blockPos(editor, 'block_004')
    select(editor, start + 1, end + 3)
    const snapshot = readSelection(editor.view)!
    expect(snapshot.blockId).toBe('block_002')
    expect(snapshot.blockType).toBe('action')
    expect(snapshot.crossBlock).toBe(true)
    expect(snapshot.from).toBe(0)
    expect(snapshot.to).toBe(startNode.textContent.length)
    expect(snapshot.text).toContain('\n')
    expect(snapshot.text.startsWith(startNode.textContent)).toBe(true)
  })

  it('reports one anchor per covered block for a cross-block selection', async () => {
    const editor = await createEditor()
    const start = blockPos(editor, 'block_002')
    const startNode = editor.state.doc.nodeAt(start)!
    const middle = blockPos(editor, 'block_003')
    const middleNode = editor.state.doc.nodeAt(middle)!
    const end = blockPos(editor, 'block_004')
    const endNode = editor.state.doc.nodeAt(end)!
    select(editor, start + 1, end + 3)
    const snapshot = readSelection(editor.view)!

    expect(snapshot.anchors).toEqual([
      { blockId: 'block_002', from: 0, to: startNode.textContent.length },
      { blockId: 'block_003', from: 0, to: middleNode.textContent.length },
      { blockId: 'block_004', from: 0, to: 2 },
    ])
    // anchors[0] repeats the single-block fields so existing consumers still work.
    expect(snapshot.anchors[0]).toEqual({
      blockId: snapshot.blockId,
      from: snapshot.from,
      to: snapshot.to,
    })
  })

  it('returns null for a bare cursor', async () => {
    const editor = await createEditor()
    const pos = blockPos(editor, 'block_004')
    select(editor, pos + 2, pos + 2)
    expect(readSelection(editor.view)).toBeNull()
  })

  it('resolves a start sitting on a block boundary into the block it selects', async () => {
    const editor = await createEditor()
    const start = blockPos(editor, 'block_002')
    const startNode = editor.state.doc.nodeAt(start)!
    const next = blockPos(editor, 'block_003')
    const nextNode = editor.state.doc.nodeAt(next)!
    const end = blockPos(editor, 'block_004')
    const endNode = editor.state.doc.nodeAt(end)!
    // A drag beginning on the last position of block_002's text selects none of
    // its characters.
    select(editor, start + startNode.nodeSize - 1, end + 3)
    const snapshot = readSelection(editor.view)!
    expect(snapshot.blockId).toBe('block_003')
    expect(snapshot.blockType).toBe(nextNode.type.name)
    expect(snapshot.from).toBe(0)
    expect(snapshot.to).toBe(nextNode.textContent.length)
    expect(snapshot.crossBlock).toBe(true)
    // No leading block separator: the text starts at the first character the
    // snapshot's offsets describe.
    expect(snapshot.text).toBe(`${nextNode.textContent}\n${endNode.textContent.slice(0, 2)}`)
  })

  it('reads a whole-block node selection as the whole block', async () => {
    const editor = await createEditor()
    const pos = blockPos(editor, 'block_004')
    const node = editor.state.doc.nodeAt(pos)!
    act(() => {
      editor.commands.setNodeSelection(pos)
    })
    expect(editor.state.selection).toBeInstanceOf(NodeSelection)
    expect(readSelection(editor.view)).toMatchObject({
      blockId: 'block_004',
      blockType: 'dialogue',
      from: 0,
      to: node.textContent.length,
      text: node.textContent,
      wholeBlock: true,
      crossBlock: false,
    })
  })

  it('returns null when the selection covers no character of the target block', async () => {
    const editor = await createEditor()
    const pos = blockPos(editor, 'block_004')
    await act(async () => {
      editor.commands.insertContentAt(pos + 1, [
        { type: 'characterMention', attrs: { characterId: 'character_001' } },
      ])
      await nextTick()
    })
    // An inline atom is a document position without a character: selecting it
    // alone leaves no text to act on.
    await act(async () => {
      editor.commands.setNodeSelection(pos + 1)
      await nextTick()
    })
    expect(readSelection(editor.view)).toBeNull()
  })

  describe('selectBlockRange', () => {
    function restore(editor: Editor, target: Parameters<typeof selectBlockRange>[1]): boolean {
      let selected = false
      act(() => {
        selected = selectBlockRange(editor, target)
      })
      return selected
    }

    it('re-selects a stored range of a plain action block', async () => {
      const editor = await createEditor()
      const pos = blockPos(editor, 'block_002')
      const node = editor.state.doc.nodeAt(pos)!
      expect(restore(editor, { blockId: 'block_002', from: 2, to: 5 })).toBe(true)
      expect(editor.state.selection).toBeInstanceOf(TextSelection)
      expect(readSelection(editor.view)).toMatchObject({
        blockId: 'block_002',
        blockType: 'action',
        from: 2,
        to: 5,
        text: node.textContent.slice(2, 5),
      })
    })

    it('maps offsets around an inline atom back to document positions', async () => {
      const editor = await createEditor()
      const pos = blockPos(editor, 'block_004')
      await act(async () => {
        editor.commands.insertContentAt(pos + 1, [
          { type: 'characterMention', attrs: { characterId: 'character_001' } },
        ])
        await nextTick()
      })
      expect(restore(editor, { blockId: 'block_004', from: 0, to: 2 })).toBe(true)
      // The atom costs a document position but no character: the range starts
      // before it and ends two characters in, i.e. pos+4 rather than pos+3.
      expect(editor.state.selection.from).toBe(pos + 1)
      expect(editor.state.selection.to).toBe(pos + 4)
      expect(readSelection(editor.view)).toMatchObject({
        blockId: 'block_004',
        from: 0,
        to: 2,
        text: '我被',
      })
    })

    it('rejects a range past the block end and leaves the selection alone', async () => {
      const editor = await createEditor()
      const pos = blockPos(editor, 'block_004')
      const node = editor.state.doc.nodeAt(pos)!
      select(editor, pos + 1, pos + 3)
      const before = editor.state.selection
      expect(
        restore(editor, { blockId: 'block_004', from: 0, to: node.textContent.length + 1 }),
      ).toBe(false)
      expect(restore(editor, { blockId: 'block_004', from: 3, to: 2 })).toBe(false)
      expect(editor.state.selection).toBe(before)
      expect(readSelection(editor.view)).toMatchObject({ from: 0, to: 2 })
    })

    it('returns false for a block that is no longer in the document', async () => {
      const editor = await createEditor()
      const before = editor.state.selection
      expect(restore(editor, { blockId: 'block_gone', from: 0, to: 1 })).toBe(false)
      expect(editor.state.selection).toBe(before)
    })
  })

  describe('selectBlockRanges', () => {
    function restoreCrossBlock(
      editor: Editor,
      targets: Parameters<typeof selectBlockRanges>[1],
    ): boolean {
      let selected = false
      act(() => {
        selected = selectBlockRanges(editor, targets)
      })
      return selected
    }

    it('selects from the first anchor to the last anchor across two blocks', async () => {
      const editor = await createEditor()
      const startNode = editor.state.doc.nodeAt(blockPos(editor, 'block_002'))!
      const middleNode = editor.state.doc.nodeAt(blockPos(editor, 'block_003'))!
      const endNode = editor.state.doc.nodeAt(blockPos(editor, 'block_004'))!
      expect(
        restoreCrossBlock(editor, [
          { blockId: 'block_002', from: 2, to: startNode.textContent.length },
          { blockId: 'block_004', from: 0, to: 2 },
        ]),
      ).toBe(true)
      // Round trip: the snapshot reads back the same span, first block to its
      // end, last block starting at 0.
      expect(readSelection(editor.view)).toMatchObject({
        blockId: 'block_002',
        from: 2,
        to: startNode.textContent.length,
        crossBlock: true,
        anchors: [
          { blockId: 'block_002', from: 2, to: startNode.textContent.length },
          { blockId: 'block_003', from: 0, to: middleNode.textContent.length },
          { blockId: 'block_004', from: 0, to: 2 },
        ],
      })
      expect(endNode.textContent.slice(0, 2)).toBe('我被')
    })

    it('returns false when the first or the last block is missing', async () => {
      const editor = await createEditor()
      const before = editor.state.selection
      expect(
        restoreCrossBlock(editor, [
          { blockId: 'block_gone', from: 0, to: 2 },
          { blockId: 'block_004', from: 0, to: 2 },
        ]),
      ).toBe(false)
      expect(
        restoreCrossBlock(editor, [
          { blockId: 'block_002', from: 0, to: 2 },
          { blockId: 'block_gone', from: 0, to: 2 },
        ]),
      ).toBe(false)
      expect(editor.state.selection).toBe(before)
    })
  })
})

describe('selection bar mount', () => {
  function renderEditor() {
    const editorRef: { current: Editor | null } = { current: null }
    render(
      <ScriptEditor
        session={createDramaSession(seedFeatureFilm())}
        episodeId="episode_001"
        format="hollywood"
        entityDictionary={createMemoryEntityDictionary(seedFeatureFilmEntities())}
        editorRef={editorRef}
      />,
    )
    return editorRef
  }

  async function selectInBlock(editor: Editor, blockId: string, from: number, to: number) {
    let pos = -1
    editor.state.doc.descendants((node, nodePos) => {
      if (pos === -1 && node.attrs.blockId === blockId) {
        pos = nodePos
        return false
      }
      return true
    })
    if (pos === -1) throw new Error(`no block ${blockId}`)
    act(() => {
      editor.commands.setTextSelection(TextSelection.create(editor.state.doc, pos + from, pos + to))
    })
    await act(async () => {
      await nextTick()
    })
    return pos
  }

  it('opens the bar for a prose selection and closes it after an action', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    // The real path: the caret lives in the editor, so the action keeps focus
    // there instead of handing it back.
    act(() => {
      editor.view.dom.focus()
    })
    await selectInBlock(editor, 'block_004', 1, 3)
    expect(await screen.findByTestId('dl-selection-bar')).not.toBeNull()
    expect(screen.getByTestId('dl-selection-action-polish')).not.toBeNull()

    fireEvent.click(screen.getByTestId('dl-selection-action-polish'))
    await act(async () => {
      await nextTick()
    })
    expect(screen.queryByTestId('dl-selection-bar')).toBeNull()
    expect(editor.isFocused).toBe(true)
  })

  it('waits for mouseup before showing the bar for a dragged selection', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    fireEvent.mouseDown(editor.view.dom)
    await selectInBlock(editor, 'block_004', 1, 3)
    expect(screen.queryByTestId('dl-selection-bar')).toBeNull()

    fireEvent.mouseUp(window)
    expect(await screen.findByTestId('dl-selection-bar')).not.toBeNull()
  })

  it('keeps a faded highlight while focus moves outside the editor', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    fireEvent.focus(editor.view.dom)
    await selectInBlock(editor, 'block_004', 1, 3)
    expect(editor.view.dom.querySelector('.dl-selection-persisted')).toBeNull()

    fireEvent.blur(editor.view.dom)
    expect(editor.view.dom.querySelector('.dl-selection-persisted')).not.toBeNull()

    fireEvent.focus(editor.view.dom)
    expect(editor.view.dom.querySelector('.dl-selection-persisted')).toBeNull()
  })

  it('hides the bar when another input takes focus without clearing the selection', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    fireEvent.focus(editor.view.dom)
    await selectInBlock(editor, 'block_004', 1, 3)
    expect(await screen.findByTestId('dl-selection-bar')).not.toBeNull()

    const input = document.createElement('textarea')
    document.body.appendChild(input)
    await act(async () => {
      input.focus()
      fireEvent.focusIn(input)
      fireEvent.blur(editor.view.dom)
      await nextTick()
    })

    expect(screen.queryByTestId('dl-selection-bar')).toBeNull()
    expect(editor.state.selection.empty).toBe(false)
    expect(editor.view.dom.querySelector('.dl-selection-persisted')).not.toBeNull()

    fireEvent.focusIn(editor.view.dom)
    fireEvent.focus(editor.view.dom)
    expect(await screen.findByTestId('dl-selection-bar')).not.toBeNull()
    input.remove()
  })

  it('keeps a registered bar mounted while hidden so its selection context survives', async () => {
    const unregister = await act(async () =>
      registerScriptComponents({
        selectionActions: ({ selection: snapshot, visible }) => (
          <output data-testid="stub-selection" data-visible={String(visible)}>
            {snapshot?.blockId ?? 'none'}
          </output>
        ),
      }),
    )
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!
    await selectInBlock(editor, 'block_004', 1, 3)

    const input = document.createElement('textarea')
    document.body.appendChild(input)
    await act(async () => {
      input.focus()
      fireEvent.focusIn(input)
      await nextTick()
    })

    const stub = screen.getByTestId('stub-selection')
    expect(stub).toHaveTextContent('block_004')
    expect(stub).toHaveAttribute('data-visible', 'false')
    input.remove()
    await act(async () => {
      unregister()
    })
  })

  it('re-measures the bar over the text when the page scrolls', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!
    const originalCoordsAtPos = editor.view.coordsAtPos
    let top = 200
    editor.view.coordsAtPos = (() => ({
      left: 100,
      right: 180,
      top,
      bottom: top + 20,
    })) as typeof editor.view.coordsAtPos

    try {
      await selectInBlock(editor, 'block_004', 1, 3)
      const bar = await screen.findByTestId('dl-selection-bar')
      expect(bar).toHaveStyle({ top: '156px', left: '100px' })

      top = 120
      act(() => {
        window.dispatchEvent(new Event('scroll'))
      })

      expect(screen.getByTestId('dl-selection-bar')).toHaveStyle({
        top: '76px',
        left: '100px',
      })
    } finally {
      editor.view.coordsAtPos = originalCoordsAtPos
    }
  })

  it('does not let the hidden bar steal another control its focus or its Cmd-J', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    await selectInBlock(editor, 'block_004', 1, 3)
    const input = document.createElement('input')
    document.body.appendChild(input)
    await act(async () => {
      input.focus()
      fireEvent.focusIn(input)
      await nextTick()
    })

    // The PM selection is still standing, the bar is hidden, and the chord
    // belongs to the focused input.
    expect(screen.queryByTestId('dl-selection-bar')).toBeNull()
    expect(fireEvent.keyDown(input, { key: 'j', metaKey: true })).toBe(true)
    expect(document.activeElement).toBe(input)
    expect(editor.isFocused).toBe(false)
    expect(editor.state.selection.empty).toBe(false)
    input.remove()
  })

  it('does not open the bar for a collapsed or whitespace selection', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    await selectInBlock(editor, 'block_004', 2, 2)
    expect(screen.queryByTestId('dl-selection-bar')).toBeNull()

    act(() => {
      editor.commands.insertContentAt(0, {
        type: 'action',
        attrs: { blockId: 'block_ws' },
        content: [{ type: 'text', text: '   ' }],
      })
    })
    await selectInBlock(editor, 'block_ws', 1, 4)
    expect(screen.queryByTestId('dl-selection-bar')).toBeNull()
  })

  it('shows only the custom action for a cross-block selection', async () => {
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    const start = await selectInBlock(editor, 'block_002', 1, 5)
    const startNode = editor.state.doc.nodeAt(start)!
    const end = start + startNode.nodeSize
    const endNode = editor.state.doc.nodeAt(end)!
    act(() => {
      editor.commands.setTextSelection(
        TextSelection.create(editor.state.doc, start + 1, end + endNode.nodeSize - 1),
      )
    })
    await act(async () => {
      await nextTick()
    })
    expect(screen.getAllByTestId(/dl-selection-action-/)).toHaveLength(1)
    expect(screen.queryByTestId('dl-selection-action-more')).toBeNull()
    expect(screen.getByTestId('dl-selection-action-custom')).not.toBeNull()
  })

  it('lets the host replace the bar through the registry', async () => {
    const unregister = await act(async () =>
      registerScriptComponents({
        selectionActions: ({ selection: snapshot }) => (
          <output data-testid="stub-selection">{snapshot?.blockId ?? 'none'}</output>
        ),
      }),
    )
    const editorRef = renderEditor()
    await screen.findByTestId('dl-script-editor')
    const editor = editorRef.current!

    await selectInBlock(editor, 'block_004', 1, 3)
    expect((await screen.findByTestId('stub-selection')).textContent).toBe('block_004')
    expect(screen.queryByTestId('dl-selection-bar')).toBeNull()
    await act(async () => {
      unregister()
    })
  })
})

describe('selection bar styles', () => {
  it('uses the Selection Actions pill shell and prompt motion tokens', () => {
    expect(declarations('.dl-selection-bar')).toContain('background: var(--popover, #fff)')
    expect(declarations('.dl-selection-bar')).toContain(
      'animation: dl-selection-bar-in 220ms',
    )
    expect(declarations('.dl-selection-bar')).toContain('border-radius: 999px')
    // The bar owns the typography; actions and their menu items inherit it so
    // trigger labels, action labels and tone presets cannot drift apart.
    expect(declarations('.dl-selection-bar')).toContain('font-size: 12.5px')
    expect(declarations('.dl-selection-bar')).toContain('font-family: var(')
    expect(declarations('.dl-selection-action')).toContain('font: inherit')
    expect(declarations('.dl-selection-action')).toContain('font-weight: 400')
    expect(declarations('.dl-selection-prompt')).toContain('width: 148px')
    expect(declarations('.dl-selection-prompt input')).toContain('background: transparent')
    expect(declarations('.dl-selection-send')).toContain(
      'background: var(--popover-foreground, #2a2f2c)',
    )
    expect(css).not.toContain('.dl-selection-action-custom')
    expect(css).not.toContain('.dl-selection-close')
    const keyframes = css.slice(css.indexOf('@keyframes dl-selection-bar-in'))
    expect(keyframes.slice(0, 300)).toContain('scale(0.97)')
    expect(declarations('.dl-selection-action:hover')).toContain('background: var(--accent')
    expect(declarations('.dl-selection-menu')).toContain('background: var(--popover, #fff)')
    expect(declarations('.dl-selection-menu')).toContain('animation: dl-selection-drop-in 180ms')
    expect(declarations('.dl-selection-persisted')).toContain(
      'background: color-mix(in srgb, Highlight 38%, transparent)',
    )
    expect(css).toContain('.ProseMirror:not(:focus) [data-text-selected]')
    expect(css).toContain('::highlight(dl-text-selection)')
  })
})
