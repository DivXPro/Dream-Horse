import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ShotCard } from '../src/components/ShotCard.js'
import type { Shot } from '@dreamloom/script-core'

const shot: Shot = {
  id: 'shot_1',
  episodeId: 'episode_001',
  sceneId: 'scene_001',
  order: 0,
  framing: '中近景 (MCU)',
  angle: '平视',
  movement: '固定',
  lens: '50mm',
  description: '50mm 固定中近景。',
  createdAt: 0,
}

const renderCard = (over: Partial<Parameters<typeof ShotCard>[0]> = {}) =>
  render(
    <ShotCard
      shot={shot}
      number="01-01"
      imageUrl={null}
      onMoveLeft={() => {}}
      onMoveRight={() => {}}
      {...over}
    />,
  )

test('number badge overlays the image area; camera params render as pills', () => {
  renderCard()
  const imageArea = screen.getByTestId('shot-image')
  expect(within(imageArea).getByText('SHOT 01-01')).toBeInTheDocument()
  expect(screen.getByText('中近景 (MCU)')).toBeInTheDocument()
  expect(screen.getByText('平视')).toBeInTheDocument()
  expect(screen.getByText('固定')).toBeInTheDocument()
  expect(screen.getByText('50mm')).toBeInTheDocument()
  expect(screen.getByText('50mm 固定中近景。')).toBeInTheDocument()
})

test('renders the image when imageUrl is given', () => {
  renderCard({ shot: { ...shot, assetId: 'asset_1' }, imageUrl: '/api/assets/asset_1' })
  const img = screen.getByRole('img', { name: 'SHOT 01-01' })
  expect(img).toHaveAttribute('src', '/api/assets/asset_1')
})

test('the board card is read-only: no textarea, no file input, no settings button', () => {
  renderCard({ onOpen: () => {} })
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(screen.queryByTestId('shot-image-input')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '镜头设置' })).not.toBeInTheDocument()
})

test('clicking anywhere on the card opens it (image area and description alike)', () => {
  const onOpen = vi.fn()
  renderCard({ onOpen })
  fireEvent.click(screen.getByTestId('shot-description'))
  expect(onOpen).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByTestId('shot-image'))
  expect(onOpen).toHaveBeenCalledTimes(2)
})

test('empty description shows a muted prompt', () => {
  renderCard({ shot: { ...shot, description: '' } })
  expect(screen.getByText('添加镜头描述…')).toBeInTheDocument()
})

test('move buttons reorder without triggering open', () => {
  const onOpen = vi.fn()
  const onMoveLeft = vi.fn()
  const onMoveRight = vi.fn()
  renderCard({ onOpen, onMoveLeft, onMoveRight })
  fireEvent.click(screen.getByRole('button', { name: '右移镜头' }))
  expect(onMoveRight).toHaveBeenCalledTimes(1)
  expect(onOpen).not.toHaveBeenCalled()
})

test('move buttons respect disabled state', () => {
  const onMoveLeft = vi.fn()
  renderCard({ onMoveLeft, disableMoveLeft: true })
  expect(screen.getByRole('button', { name: '左移镜头' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '左移镜头' }))
  expect(onMoveLeft).not.toHaveBeenCalled()
})
