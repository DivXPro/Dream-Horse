import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { EpisodeId } from '@dreamloom/script-core'
import {
  ALL_EPISODES,
  EpisodeFilter,
  type EpisodeFilterOption,
} from '../src/components/EpisodeFilter.js'

const EPISODES: EpisodeFilterOption[] = [
  { id: 'episode_001' as EpisodeId, title: '暗河' },
  { id: 'episode_002' as EpisodeId, title: '归途' },
]

test('默认展示全部剧集并列出各集选项', async () => {
  render(<EpisodeFilter episodes={EPISODES} value={ALL_EPISODES} onValueChange={() => {}} />)

  const trigger = screen.getByRole('combobox', { name: '按剧集筛选' })
  expect(trigger).toHaveTextContent('全部剧集')

  fireEvent.click(trigger)
  expect(await screen.findByRole('option', { name: '全部剧集' })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: '暗河' })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: '归途' })).toBeInTheDocument()
})

test('选中某集时回调集 id，并展示当前集标题', async () => {
  const onValueChange = vi.fn()
  render(
    <EpisodeFilter
      episodes={EPISODES}
      value={'episode_002' as EpisodeId}
      onValueChange={onValueChange}
    />,
  )

  expect(screen.getByRole('combobox', { name: '按剧集筛选' })).toHaveTextContent('归途')

  fireEvent.click(screen.getByRole('combobox', { name: '按剧集筛选' }))
  const option = await screen.findByRole('option', { name: '暗河' })
  fireEvent.mouseMove(option)
  fireEvent.click(option)

  expect(onValueChange).toHaveBeenCalledWith('episode_001')
})

test('没有剧集时不渲染筛选器', () => {
  const { container } = render(
    <EpisodeFilter episodes={[]} value={ALL_EPISODES} onValueChange={() => {}} />,
  )
  expect(container).toBeEmptyDOMElement()
})
