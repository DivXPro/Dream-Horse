import { render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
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
