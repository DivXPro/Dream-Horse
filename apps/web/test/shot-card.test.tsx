import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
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

test('renders number, tags, description and placeholder without image', () => {
  render(
    <ShotCard
      shot={shot}
      number="01-01"
      imageUrl={null}
      onEdit={() => {}}
      onDelete={() => {}}
      onMoveLeft={() => {}}
      onMoveRight={() => {}}
    />,
  )
  expect(screen.getByText('SHOT 01-01')).toBeInTheDocument()
  expect(screen.getByText('中近景 (MCU)')).toBeInTheDocument()
  expect(screen.getByText('平视')).toBeInTheDocument()
  expect(screen.getByText('固定')).toBeInTheDocument()
  expect(screen.getByText('50mm')).toBeInTheDocument()
  expect(screen.getByText('50mm 固定中近景。')).toBeInTheDocument()
  expect(screen.getByText('尚无分镜图')).toBeInTheDocument()
})

test('renders the image when imageUrl is given', () => {
  render(
    <ShotCard
      shot={{ ...shot, assetId: 'asset_1' }}
      number="01-01"
      imageUrl="/api/assets/asset_1"
      onEdit={() => {}}
      onDelete={() => {}}
      onMoveLeft={() => {}}
      onMoveRight={() => {}}
    />,
  )
  const img = screen.getByRole('img', { name: 'SHOT 01-01' })
  expect(img).toHaveAttribute('src', '/api/assets/asset_1')
})

test('fires edit/delete/move callbacks and respects move-disabled', () => {
  const onEdit = vi.fn()
  const onDelete = vi.fn()
  const onMoveLeft = vi.fn()
  const onMoveRight = vi.fn()
  render(
    <ShotCard
      shot={shot}
      number="01-01"
      imageUrl={null}
      onEdit={onEdit}
      onDelete={onDelete}
      onMoveLeft={onMoveLeft}
      onMoveRight={onMoveRight}
      disableMoveLeft
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '编辑镜头' }))
  expect(onEdit).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '删除镜头' }))
  expect(onDelete).toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '左移镜头' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '右移镜头' }))
  expect(onMoveRight).toHaveBeenCalled()
  expect(onMoveLeft).not.toHaveBeenCalled()
})
