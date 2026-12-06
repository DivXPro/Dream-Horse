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
  render(<ShotCard shot={shot} number="01-01" imageUrl={null} {...over} />)

test('the board card is just the image area with the number badge', () => {
  renderCard()
  // Number badge on the image area — the only content.
  const imageArea = screen.getByTestId('image-area')
  expect(within(imageArea).getByText('SHOT 01-01')).toBeInTheDocument()
  // No description, no camera-param pills.
  expect(screen.queryByText('50mm 固定中近景。')).not.toBeInTheDocument()
  expect(screen.queryByTestId('shot-description')).not.toBeInTheDocument()
  expect(screen.queryByText('中近景 (MCU)')).not.toBeInTheDocument()
  expect(screen.queryByText('平视')).not.toBeInTheDocument()
  // And no controls at all: read-only thumbnail, click opens the canvas.
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(screen.queryByTestId('shot-image-input')).not.toBeInTheDocument()
})

test('renders the image when imageUrl is given', () => {
  renderCard({ shot: { ...shot, assetId: 'asset_1' }, imageUrl: '/api/assets/asset_1' })
  const img = screen.getByRole('img', { name: 'SHOT 01-01' })
  expect(img).toHaveAttribute('src', '/api/assets/asset_1')
})

test('clicking the card opens it', () => {
  const onOpen = vi.fn()
  renderCard({ onOpen })
  fireEvent.click(screen.getByRole('button', { name: 'SHOT 01-01' }))
  expect(onOpen).toHaveBeenCalledTimes(1)
})
