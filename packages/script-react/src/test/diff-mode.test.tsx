import { fireEvent, render, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createDramaSession } from '@dreamloom/script-core'
import { ScriptEditor } from '../components/ScriptEditor.js'

function fixture() {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const blockId = session.getEpisodeBlocks(episodeId)[1]!.blockId
  session.setBlockText(blockId, '她轻轻推开窗。')
  return { session, episodeId, blockId }
}

const CHANGE = { kind: 'update' as const, beforeText: '她推开窗。', afterText: '她轻轻推开窗。' }

test('diff mode makes the editor read-only and exits on mousedown', async () => {
  const { session, episodeId, blockId } = fixture()
  const onExit = vi.fn()
  const { container, rerender } = render(
    <ScriptEditor
      session={session}
      episodeId={episodeId}
      format="hollywood"
      diff={{ changes: [{ blockId, ...CHANGE }], onExit }}
    />,
  )
  const editable = container.querySelector('[contenteditable]')
  await waitFor(() => expect(editable?.getAttribute('contenteditable')).toBe('false'))

  fireEvent.mouseDown(container.querySelector('.dl-diff-insert') ?? editable!)
  expect(onExit).toHaveBeenCalled()

  rerender(<ScriptEditor session={session} episodeId={episodeId} format="hollywood" />)
  await waitFor(() => expect(editable?.getAttribute('contenteditable')).toBe('true'))
})

test('decorates the change once the episode document is decoded, and drops it on exit', async () => {
  const { session, episodeId, blockId } = fixture()
  const onExit = vi.fn()
  const { container, rerender } = render(
    <ScriptEditor
      session={session}
      episodeId={episodeId}
      format="hollywood"
      diff={{ changes: [{ blockId, ...CHANGE }], onExit }}
    />,
  )
  // The document is decoded from the session after the effect that applies the
  // change set, so the decorations only exist after that tick.
  await waitFor(() =>
    expect(container.querySelectorAll('.dl-diff-insert').length).toBeGreaterThan(0),
  )
  const insert = container.querySelector('.dl-diff-insert')
  expect(insert).not.toBeNull()

  fireEvent.mouseDown(insert!)
  expect(onExit).toHaveBeenCalledTimes(1)
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0)

  // The parent has not cleared `diff` yet: no second exit on further presses,
  // the decorations stay gone.
  fireEvent.mouseDown(container.querySelector('[contenteditable]')!)
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0)

  rerender(<ScriptEditor session={session} episodeId={episodeId} format="hollywood" />)
  await waitFor(() => expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0))
}) 

test('the exiting mousedown does not preventDefault, so the same click can place the caret', async () => {
  const { session, episodeId, blockId } = fixture()
  const { container } = render(
    <ScriptEditor
      session={session}
      episodeId={episodeId}
      format="hollywood"
      diff={{ changes: [{ blockId, ...CHANGE }], onExit: vi.fn() }}
    />,
  )
  await waitFor(() =>
    expect(container.querySelectorAll('.dl-diff-insert').length).toBeGreaterThan(0),
  )
  const editable = container.querySelector('[contenteditable]') as HTMLElement
  const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
  editable.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
})

test('Escape exits diff mode', async () => {
  const { session, episodeId, blockId } = fixture()
  const onExit = vi.fn()
  const { container } = render(
    <ScriptEditor
      session={session}
      episodeId={episodeId}
      format="hollywood"
      diff={{ changes: [{ blockId, ...CHANGE }], onExit }}
    />,
  )
  await waitFor(() =>
    expect(container.querySelectorAll('.dl-diff-insert').length).toBeGreaterThan(0),
  )
  const editable = container.querySelector('[contenteditable]') as HTMLElement

  fireEvent.keyDown(editable, { key: 'a' })
  expect(onExit).not.toHaveBeenCalled()

  fireEvent.keyDown(editable, { key: 'Escape' })
  expect(onExit).toHaveBeenCalledTimes(1)
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0)
})

test('leaving diff mode removes the exit listeners', async () => {
  const { session, episodeId, blockId } = fixture()
  const onExit = vi.fn()
  const diff = { changes: [{ blockId, ...CHANGE }], onExit }
  const { container, rerender } = render(
    <ScriptEditor session={session} episodeId={episodeId} format="hollywood" diff={diff} />,
  )
  await waitFor(() => expect(container.querySelector('.dl-diff-insert')).not.toBeNull())

  rerender(<ScriptEditor session={session} episodeId={episodeId} format="hollywood" />)
  await waitFor(() =>
    expect(
      (container.querySelector('[contenteditable]') as HTMLElement).getAttribute('contenteditable'),
    ).toBe('true'),
  )
  fireEvent.mouseDown(container.querySelector('[contenteditable]')!)
  expect(onExit).not.toHaveBeenCalled()
})
