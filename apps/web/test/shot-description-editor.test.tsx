import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryEntityStore, seedFeatureFilmEntities } from '@dreamloom/script-core'
import type { InlineMention, PropId } from '@dreamloom/script-core'
import { ShotDescriptionEditor } from '../src/components/ShotDescriptionEditor.js'

const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())

test('renders initial text and a character mention tag', async () => {
  render(
    <ShotDescriptionEditor
      description="雨水顺着铁皮屋顶滴落"
      mentions={[{ characterId: 'character_001', index: 2 }]}
      dictionary={dictionary}
      onCommit={() => {}}
    />,
  )
  // getByText reads an element's DIRECT text-node children joined; the two
  // text runs flank the mention atom inside the same <p>, so `exact: false`
  // matches each run on the paragraph element itself.
  expect(screen.getByText('雨水', { exact: false })).toBeInTheDocument()
  expect(screen.getByText('顺着铁皮屋顶滴落', { exact: false })).toBeInTheDocument()
  // The mention atom renders the dictionary-resolved name (async node view).
  await waitFor(() => {
    expect(screen.getByText('林萧')).toBeInTheDocument()
  })
})

test('renders mixed character/prop mentions and round-trips zero-width offsets across a newline', async () => {
  const onCommit = vi.fn()
  const mentions: InlineMention[] = [
    { characterId: 'character_001', index: 0 },
    { propId: 'prop_001', name: '怀表', index: 5 },
  ]
  render(
    <ShotDescriptionEditor
      description={'开场\n拿出'}
      mentions={mentions}
      dictionary={dictionary}
      onCommit={onCommit}
    />,
  )
  await waitFor(() => {
    expect(screen.getByText('林萧')).toBeInTheDocument()
    expect(screen.getByText('怀表')).toBeInTheDocument()
  })
  const editor = screen.getByRole('textbox')
  expect(editor.querySelector('br')).not.toBeNull()
  // The trailing prop receives a caret host, but neither atoms nor that host
  // may change the stored plain text or UTF-16 mention indexes.
  await waitFor(() => {
    expect(editor.querySelector('p')!.textContent).toContain('﻿')
  })
  editor.focus()
  placeCaret(editor.querySelector('br')!.nextSibling!, 1)
  fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true })
  fireEvent.blur(editor)
  expect(onCommit).toHaveBeenCalledWith('开场\n拿\n出', [
    mentions[0], { ...mentions[1], index: 6 },
  ])
})

test('shows the placeholder when description is empty', () => {
  render(
    <ShotDescriptionEditor
      description=""
      mentions={[]}
      dictionary={dictionary}
      onCommit={() => {}}
    />,
  )
  const paragraph = screen.getByRole('textbox').querySelector('p')!
  expect(paragraph).toHaveAttribute('data-placeholder', '填写镜头描述…')
  expect(paragraph).toHaveClass('is-editor-empty')
})

test('typing @ opens the character picker and Enter inserts a mention', async () => {
  const onCommit = vi.fn()
  render(
    <ShotDescriptionEditor
      description=""
      mentions={[]}
      dictionary={dictionary}
      onCommit={onCommit}
    />,
  )
  const editor = screen.getByRole('textbox')
  fireEvent.focus(editor)
  // jsdom cannot type into a contenteditable; mutate the DOM, place the caret
  // after the query, and let ProseMirror's DOM observer read the change back
  // on the input event.
  const paragraph = editor.querySelector('p')!
  paragraph.textContent = '@林'
  const range = document.createRange()
  range.setStart(paragraph.firstChild!, 2)
  range.collapse(true)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  fireEvent.input(editor)

  // The picker lists the matching character (popup portals to document.body).
  await waitFor(() => {
    expect(document.body.querySelector('.dl-mention-popup')).not.toBeNull()
  })
  expect(screen.getByText('林萧')).toBeInTheDocument()

  // Enter commits the highlighted entry: the mention tag replaces the query.
  fireEvent.keyDown(editor, { key: 'Enter' })
  await waitFor(() => {
    expect(editor.querySelector('.dl-character-mention')?.textContent).toBe('林萧')
  })
  expect(document.body.querySelector('.dl-mention-popup:not([data-closed])')).toBeNull()
})

test('typing @ inserts a prop mention and blur commits its id, snapshot and offset', async () => {
  const onCommit = vi.fn()
  render(
    <ShotDescriptionEditor
      description=""
      mentions={[]}
      dictionary={dictionary}
      onCommit={onCommit}
    />,
  )
  const editor = screen.getByRole('textbox')
  fireEvent.focus(editor)
  const paragraph = editor.querySelector('p')!
  paragraph.textContent = '@怀'
  placeCaret(paragraph.firstChild!, 2)
  fireEvent.input(editor)

  await waitFor(() => {
    expect(document.body.querySelector('.dl-mention-popup')).not.toBeNull()
  })
  expect(screen.getByText('怀表')).toBeInTheDocument()
  fireEvent.keyDown(editor, { key: 'Enter' })
  await waitFor(() => {
    expect(editor.querySelector('.dl-prop-mention')?.textContent).toBe('怀表')
  })

  fireEvent.blur(editor)
  expect(onCommit).toHaveBeenLastCalledWith(' ', [
    { propId: 'prop_001', name: '怀表', index: 0 },
  ])
})

test('a multi-line description renders with a br and round-trips on blur', () => {
  const onCommit = vi.fn()
  render(
    <ShotDescriptionEditor
      description={'第一行\n第二行'}
      mentions={[]}
      dictionary={dictionary}
      onCommit={onCommit}
    />,
  )
  const editor = screen.getByRole('textbox')
  expect(editor.querySelector('br')).not.toBeNull()
  expect(screen.getByText('第一行', { exact: false })).toBeInTheDocument()
  expect(screen.getByText('第二行', { exact: false })).toBeInTheDocument()

  editor.focus()
  placeCaret(editor.querySelector('br')!.nextSibling!, 1)
  fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true })
  fireEvent.blur(editor)
  expect(onCommit).toHaveBeenCalledWith('第一行\n第\n二行', [])
})

test('Shift+Enter inserts a line break at the caret', () => {
  const onCommit = vi.fn()
  render(
    <ShotDescriptionEditor description="AB" mentions={[]} dictionary={dictionary} onCommit={onCommit} />,
  )
  const editor = screen.getByRole('textbox')
  editor.focus()
  // Caret between A and B.
  const paragraph = editor.querySelector('p')!
  const range = document.createRange()
  range.setStart(paragraph.firstChild!, 1)
  range.collapse(true)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  // jsdom does not fire selectionchange itself; let ProseMirror's DOM
  // observer read the caret back into the editor state.
  document.dispatchEvent(new Event('selectionchange'))

  fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true })
  expect(editor.querySelector('br')).not.toBeNull()

  fireEvent.blur(editor)
  expect(onCommit).toHaveBeenLastCalledWith('A\nB', [])
})

test('plain Enter blurs the editor without rewriting unmodified text', () => {
  const onCommit = vi.fn()
  render(
    <ShotDescriptionEditor description="AB" mentions={[]} dictionary={dictionary} onCommit={onCommit} />,
  )
  const editor = screen.getByRole('textbox')
  editor.focus()
  expect(document.activeElement).toBe(editor)

  fireEvent.keyDown(editor, { key: 'Enter' })

  expect(document.activeElement).not.toBe(editor)
  expect(onCommit).not.toHaveBeenCalled()
})

test('a mention after a newline counts the newline as one character', async () => {
  const onCommit = vi.fn()
  render(
    <ShotDescriptionEditor
      description={'行一\n出现'}
      mentions={[{ characterId: 'character_001', index: 3 }]}
      dictionary={dictionary}
      onCommit={onCommit}
    />,
  )
  // The mention atom resolves its name asynchronously (node view portal).
  await waitFor(() => {
    expect(screen.getByText('林萧')).toBeInTheDocument()
  })
  const editor = screen.getByRole('textbox')
  editor.focus()
  placeCaret(lastTextNode(editor), 1)
  fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true })
  fireEvent.blur(editor)
  expect(onCommit).toHaveBeenCalledWith('行一\n出\n现', [{ characterId: 'character_001', index: 3 }])
})

// ─── trailing-mention caret host (ZWSP guard) ───────────────────────────────
// Chromium paints a collapsed caret at a block-end atom boundary inside the
// tag's border; the guard appends a zero-width space text node behind a
// paragraph-final mention so the caret always lands in real text.

/** Place the DOM caret and let ProseMirror read it back (jsdom shim). */
function placeCaret(node: Node, offset: number) {
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
}

/** Last text node inside a block (ProseMirror may append a <br> after a trailing space). */
function lastTextNode(block: Element): Node {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  let last: Node | null = null
  while (walker.nextNode()) last = walker.currentNode
  if (!last) throw new Error('no text node found')
  return last
}

test('a trailing mention gets a zero-width caret host behind the tag', async () => {
  render(
    <ShotDescriptionEditor
      description="找"
      mentions={[{ characterId: 'character_001', index: 1 }]}
      dictionary={dictionary}
      onCommit={() => {}}
    />,
  )
  const editor = screen.getByRole('textbox')
  const paragraph = editor.querySelector('p')!
  await waitFor(() => {
    expect(paragraph.textContent).toBe('找林萧\uFEFF')
  })
})

test('a mention with text after it gets no caret host', async () => {
  render(
    <ShotDescriptionEditor
      description="甲乙"
      mentions={[{ characterId: 'character_001', index: 1 }]}
      dictionary={dictionary}
      onCommit={() => {}}
    />,
  )
  const editor = screen.getByRole('textbox')
  const paragraph = editor.querySelector('p')!
  await waitFor(() => {
    expect(paragraph.textContent).toBe('甲林萧乙')
  })
  expect(paragraph.textContent).not.toContain('\uFEFF')
})

test('blur commit strips the caret host and keeps the mention offset', async () => {
  const onCommit = vi.fn()
  render(
    <ShotDescriptionEditor
      description="找"
      mentions={[{ characterId: 'character_001', index: 1 }]}
      dictionary={dictionary}
      onCommit={onCommit}
    />,
  )
  const editor = screen.getByRole('textbox')
  await waitFor(() => {
    expect(editor.querySelector('p')!.textContent).toContain('\uFEFF')
  })
  editor.focus()
  placeCaret(editor.querySelector('p')!.firstChild!, 0)
  fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true })
  fireEvent.blur(editor)
  expect(onCommit).toHaveBeenCalledWith('\n找', [{ characterId: 'character_001', index: 2 }])
})

test('typing behind a trailing mention drops the caret host', async () => {
  render(
    <ShotDescriptionEditor
      description="找"
      mentions={[{ characterId: 'character_001', index: 1 }]}
      dictionary={dictionary}
      onCommit={() => {}}
    />,
  )
  const editor = screen.getByRole('textbox')
  const paragraph = editor.querySelector('p')!
  await waitFor(() => {
    expect(paragraph.textContent).toBe('找林萧\uFEFF')
  })
  // jsdom cannot type into a contenteditable: append the character to the host
  // text node, place the caret after it, and let the DOM observer read it back.
  const hostNode = paragraph.lastChild!
  hostNode.textContent = '\uFEFFx'
  placeCaret(hostNode, 2)
  fireEvent.input(editor)
  await waitFor(() => {
    expect(paragraph.textContent).toBe('找林萧x')
  })
})

test('Backspace right behind a trailing mention deletes the tag and its host', async () => {
  const onCommit = vi.fn()
  render(
    <ShotDescriptionEditor
      description="找"
      mentions={[{ characterId: 'character_001', index: 1 }]}
      dictionary={dictionary}
      onCommit={onCommit}
    />,
  )
  const editor = screen.getByRole('textbox')
  const paragraph = editor.querySelector('p')!
  await waitFor(() => {
    expect(paragraph.textContent).toBe('找林萧\uFEFF')
  })
  editor.focus()
  // Caret after the host (paragraph end), then Backspace.
  placeCaret(paragraph.lastChild!, 1)
  fireEvent.keyDown(editor, { key: 'Backspace' })
  await waitFor(() => {
    expect(editor.querySelector('.dl-character-mention')).toBeNull()
  })
  expect(paragraph.textContent).toBe('找')
  fireEvent.blur(editor)
  expect(onCommit).toHaveBeenLastCalledWith('找', [])
})

test('backspacing the trailing space behind a mention moves the caret past the new host', async () => {
  render(
    <ShotDescriptionEditor
      description="找 "
      mentions={[{ characterId: 'character_001', index: 1 }]}
      dictionary={dictionary}
      onCommit={() => {}}
    />,
  )
  const editor = screen.getByRole('textbox')
  const paragraph = editor.querySelector('p')!
  await waitFor(() => {
    expect(paragraph.textContent).toBe('找林萧 ')
  })
  editor.focus()
  // jsdom has no native editing: Backspace does not delete a character by
  // itself. Simulate the DOM mutation a browser would produce (space gone,
  // caret right behind the tag) and let ProseMirror's observer read it back —
  // the guard should insert the host and move the caret into it (after the tag).
  const spaceNode = lastTextNode(paragraph)
  spaceNode.textContent = ''
  placeCaret(spaceNode, 0)
  fireEvent.input(editor)
  await waitFor(() => {
    expect(paragraph.textContent).toBe('找林萧\uFEFF')
  })
  const selection = window.getSelection()!
  expect(selection.anchorNode).toBe(paragraph.lastChild)
  expect(selection.anchorOffset).toBe(1)
})

test('a trailing prop gets a caret host; first Backspace selects it and the second deletes it', async () => {
  const onCommit = vi.fn()
  render(
    <ShotDescriptionEditor
      description="拿"
      mentions={[{ propId: 'prop_001', name: '怀表', index: 1 }]}
      dictionary={dictionary}
      onCommit={onCommit}
    />,
  )
  const editor = screen.getByRole('textbox')
  const paragraph = editor.querySelector('p')!
  await waitFor(() => {
    expect(paragraph.textContent).toBe('拿怀表﻿')
  })
  editor.focus()
  placeCaret(paragraph.lastChild!, 1)

  fireEvent.keyDown(editor, { key: 'Backspace' })
  expect(editor.querySelector('.dl-prop-mention')?.textContent).toBe('怀表')
  expect(paragraph.textContent).toBe('拿怀表﻿')

  fireEvent.keyDown(editor, { key: 'Backspace' })
  await waitFor(() => {
    expect(editor.querySelector('.dl-prop-mention')).toBeNull()
  })
  expect(paragraph.textContent).toBe('拿')
  fireEvent.blur(editor)
  expect(onCommit).toHaveBeenLastCalledWith('拿', [])
})

test('local undo/redo restores prop insertion and deletion', async () => {
  const localDictionary = createMemoryEntityStore({
    characters: {},
    sets: {},
    props: {
      prop_001: { id: 'prop_001' as PropId, name: '怀表', createdAt: 0 },
    },
  })
  // 插入撤销/重做:走 @ 弹窗真实路径。
  render(
    <ShotDescriptionEditor
      description=""
      mentions={[]}
      dictionary={localDictionary}
      onCommit={() => {}}
    />,
  )
  const editor = screen.getByRole('textbox')
  const paragraph = editor.querySelector('p')!
  const tag = () => editor.querySelector('.dl-prop-mention')
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }
  const undo = () => fireEvent.keyDown(editor, { key: 'z', ...mod })
  const redo = () => fireEvent.keyDown(editor, { key: 'z', shiftKey: true, ...mod })

  fireEvent.focus(editor)
  paragraph.textContent = '@怀'
  placeCaret(paragraph.firstChild!, 2)
  fireEvent.input(editor)
  await waitFor(() => {
    expect(screen.getByText('怀表')).toBeInTheDocument()
  })
  fireEvent.keyDown(editor, { key: 'Enter' })
  await waitFor(() => {
    expect(tag()?.textContent).toBe('怀表')
  })

  undo()
  await waitFor(() => expect(tag()).toBeNull())
  redo()
  await waitFor(() => expect(tag()?.textContent).toBe('怀表'))
})

test('local undo/redo restores two-stage Backspace deletion of a trailing prop', async () => {
  const localDictionary = createMemoryEntityStore({
    characters: {},
    sets: {},
    props: {
      prop_001: { id: 'prop_001' as PropId, name: '怀表', createdAt: 0 },
    },
  })
  // 段末 mention 自带 caret host:第一次 Backspace 整体选中,第二次删除。
  render(
    <ShotDescriptionEditor
      description="他拿出"
      mentions={[{ propId: 'prop_001', name: '怀表', index: 3 }]}
      dictionary={localDictionary}
      onCommit={() => {}}
    />,
  )
  const editor = screen.getByRole('textbox')
  const paragraph = editor.querySelector('p')!
  const tag = () => editor.querySelector('.dl-prop-mention')
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }
  const undo = () => fireEvent.keyDown(editor, { key: 'z', ...mod })
  const redo = () => fireEvent.keyDown(editor, { key: 'z', shiftKey: true, ...mod })

  await waitFor(() => expect(tag()?.textContent).toBe('怀表'))
  editor.focus()
  placeCaret(paragraph.lastChild!, 1)
  fireEvent.keyDown(editor, { key: 'Backspace' })
  await waitFor(() => expect(tag()).not.toBeNull())
  fireEvent.keyDown(editor, { key: 'Backspace' })
  await waitFor(() => expect(tag()).toBeNull())

  undo()
  await waitFor(() => expect(tag()?.textContent).toBe('怀表'))
  redo()
  await waitFor(() => expect(tag()).toBeNull())
})
