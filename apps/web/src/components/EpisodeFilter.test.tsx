import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { EpisodeFilter } from './EpisodeFilter'

describe('EpisodeFilter', () => {
  it('popup content has padding so items do not touch the container edge', () => {
    render(
      <EpisodeFilter
        episodes={[
          { id: 'ep-1', title: '第一集' },
          { id: 'ep-2', title: '第二集' },
        ]}
        value="all"
        onValueChange={() => {}}
      />,
    )

    fireEvent.click(screen.getByRole('combobox'))

    const popup = document.querySelector('[data-slot="select-content"]')
    expect(popup).not.toBeNull()
    expect(popup!.className).toContain('p-1')
  })
})
