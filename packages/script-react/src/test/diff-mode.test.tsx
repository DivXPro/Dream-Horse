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
  expect(onExit).toHaveBeenCalledTimes(1)
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0)

  rerender(<ScriptEditor session={session} episodeId={episodeId} format="hollywood" />)
  await waitFor(() => expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0))
}) 

// The press lands on a `contenteditable="false"` node, so this only verifies
// that the exit handler leaves the event uncanceled; the caret actually arrives
// on the next interaction, not on the exiting click.
test('the exiting mousedown is not canceled', async () => {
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

test('a dismissed diff does not flash back when the document is rebuilt', async () => {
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

  fireEvent.mouseDown(container.querySelector('.dl-diff-insert')!)
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0)

  // `diff` is still set: this session write rebuilds the editor document while
  // the diffed block still matches `afterText`, i.e. the one case where the
  // re-apply guard would otherwise decorate again.
  const headingId = session.getEpisodeBlocks(episodeId)[0]!.blockId
  session.transaction(() => session.setBlockText(headingId, '内 - 夜'), 'test:rebuild')
  await waitFor(() => expect(container.textContent).toContain('内 - 夜'))
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0)
  expect(onExit).toHaveBeenCalledTimes(1)
})

test('Escape on the document exits diff mode', async () => {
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
  // Read-only content never takes focus, so the keydown reaches the document
  // rather than the editor DOM; fire it where a real browser would.
  fireEvent.keyDown(document.body, { key: 'a' })
  expect(onExit).not.toHaveBeenCalled()

  fireEvent.keyDown(document.body, { key: 'Escape' })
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

test('switching rebuilt sessions does not act on the destroyed editor', async () => {
  const first = fixture()
  const second = fixture()
  const firstDiff = {
    changes: [{ blockId: first.blockId, ...CHANGE }],
    onExit: vi.fn(),
    dismissible: false,
  }
  const secondDiff = {
    changes: [{ blockId: second.blockId, ...CHANGE }],
    onExit: vi.fn(),
    dismissible: false,
  }
  const { rerender } = render(
    <ScriptEditor
      session={first.session}
      episodeId={first.episodeId}
      format="hollywood"
      diff={firstDiff}
    />,
  )
  expect(() =>
    rerender(
      <ScriptEditor
        session={second.session}
        episodeId={second.episodeId}
        format="hollywood"
        diff={secondDiff}
      />,
    ),
  ).not.toThrow()
})

test('a non-dismissible diff stays visible while the user presses or scrolls', async () => {
  const { session, episodeId, blockId } = fixture()
  const onExit = vi.fn()
  const { container } = render(
    <ScriptEditor
      session={session}
      episodeId={episodeId}
      format="hollywood"
      diff={{ changes: [{ blockId, ...CHANGE }], onExit, dismissible: false }}
    />,
  )
  await waitFor(() =>
    expect(container.querySelectorAll('.dl-diff-insert').length).toBeGreaterThan(0),
  )

  fireEvent.mouseDown(container.querySelector('.dl-diff-insert')!)
  fireEvent.keyDown(document.body, { key: 'Escape' })

  expect(onExit).not.toHaveBeenCalled()
  expect(container.querySelectorAll('.dl-diff-insert').length).toBeGreaterThan(0)
})

test('proposal mode reviews before/after without writing the document', async () => {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const blockId = session.getEpisodeBlocks(episodeId)[1]!.blockId
  session.setBlockText(blockId, '她推开窗。')
  const { container } = render(
    <ScriptEditor
      session={session}
      episodeId={episodeId}
      format="hollywood"
      diff={{
        changes: [
          {
            blockId,
            kind: 'update',
            beforeText: '她推开窗。',
            afterText: '她轻轻关上窗。',
          },
        ],
        onExit: vi.fn(),
        dismissible: false,
        mode: 'proposal',
      }}
    />,
  )

  await waitFor(() =>
    expect(container.querySelector('.dl-diff-insert')?.textContent).toBe('轻轻关上'),
  )
  expect(container.querySelector('.dl-diff-delete')?.textContent).toBe('推开')
  expect(session.getBlockText(blockId)).toBe('她推开窗。')
  expect(container.querySelector('[contenteditable]')).toHaveAttribute(
    'contenteditable',
    'false',
  )
})
