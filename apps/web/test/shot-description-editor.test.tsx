import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryEntityStore, seedFeatureFilmEntities } from '@dreamloom/script-core'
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
  expect(document.body.querySelector('.dl-mention-popup')).toBeNull()
})
