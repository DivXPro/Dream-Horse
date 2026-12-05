import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createMemoryEntityDictionary } from '@dreamloom/script-core'
import { ShotDescriptionEditor } from './ShotDescriptionEditor.js'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('ShotDescriptionEditor dialogue highlighting', () => {
  test('highlights paired Chinese double quotes, including both quote marks', async () => {
    const dictionary = createMemoryEntityDictionary()
    const { container } = render(
      <ShotDescriptionEditor
        description="林萧低声说：“别出声。”随后转身。"
        mentions={[]}
        dictionary={dictionary}
        onCommit={() => {}}
      />,
    )

    await waitFor(() => {
      expect(container.querySelector('.dl-dialogue-highlight')).toHaveTextContent('“别出声。”')
    })
    expect(container.querySelectorAll('.dl-dialogue-highlight')).toHaveLength(1)
  })

  test('leaves unpaired quote marks unhighlighted', async () => {
    const dictionary = createMemoryEntityDictionary()
    const { container } = render(
      <ShotDescriptionEditor
        description="林萧低声说：“别出声。"
        mentions={[]}
        dictionary={dictionary}
        onCommit={() => {}}
      />,
    )

    await waitFor(() => {
      expect(container.querySelector('.shot-description-editor')).toBeInTheDocument()
    })
    expect(container.querySelector('.dl-dialogue-highlight')).not.toBeInTheDocument()
  })
})

describe('ShotDescriptionEditor commits', () => {
  test('leaves an unchanged description without committing it', () => {
    const dictionary = createMemoryEntityDictionary()
    const onCommit = vi.fn()
    render(<ShotDescriptionEditor description="旧镜头" mentions={[]} dictionary={dictionary} onCommit={onCommit} />)

    const editor = screen.getByRole('textbox')
    fireEvent.focus(editor)
    fireEvent.blur(editor)

    expect(onCommit).not.toHaveBeenCalled()
  })

  test('keeps a local edit through a rerender with equivalent description data', () => {
    const dictionary = createMemoryEntityDictionary()
    const onCommit = vi.fn()
    const { rerender } = render(
      <ShotDescriptionEditor description="" mentions={[]} dictionary={dictionary} onCommit={onCommit} />,
    )
    const editor = screen.getByRole('textbox')
    fireEvent.focus(editor)
    fireEvent.paste(editor, { clipboardData: { getData: () => '本地草稿' } })

    rerender(<ShotDescriptionEditor description="" mentions={[]} dictionary={dictionary} onCommit={onCommit} />)
    expect(editor).toHaveTextContent('本地草稿')
    expect(onCommit).not.toHaveBeenCalled()

    fireEvent.blur(editor)
    expect(onCommit).toHaveBeenCalledExactlyOnceWith('本地草稿', [])
  })

  test('replaces a focused draft when the incoming description changes', async () => {
    const dictionary = createMemoryEntityDictionary()
    const onCommit = vi.fn()
    const { rerender } = render(
      <ShotDescriptionEditor description="" mentions={[]} dictionary={dictionary} onCommit={onCommit} />,
    )
    const editor = screen.getByRole('textbox')
    fireEvent.focus(editor)
    fireEvent.paste(editor, { clipboardData: { getData: () => '本地草稿' } })
    expect(editor).toHaveTextContent('本地草稿')

    rerender(
      <ShotDescriptionEditor
        description={'新镜头\n'}
        mentions={[{ propId: 'prop_lantern', name: '提灯', index: 4 }]}
        dictionary={dictionary}
        onCommit={onCommit}
      />,
    )

    await waitFor(() => expect(editor).toHaveTextContent('提灯'))
    expect(screen.getByRole('textbox')).toBe(editor)
    expect(editor).toHaveTextContent('新镜头')
    expect(editor).not.toHaveTextContent('本地草稿')
    fireEvent.blur(editor)
    expect(onCommit).not.toHaveBeenCalled()
  })
})
