import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { ImageArea } from '../src/components/ImageArea.js'

const renderArea = (over: Partial<Parameters<typeof ImageArea>[0]> = {}) =>
  render(<ImageArea imageUrl={null} alt="SHOT 01" {...over} />)

test('placeholder shows when there is no image; default and custom text', () => {
  const { rerender } = renderArea()
  expect(screen.getByText('尚无分镜图')).toBeInTheDocument()

  rerender(<ImageArea imageUrl={null} alt="海报" placeholder="还没有海报" />)
  expect(screen.getByText('还没有海报')).toBeInTheDocument()
})

test('renders the image with its alt text when imageUrl is given', () => {
  renderArea({ imageUrl: '/api/assets/asset_1' })
  expect(screen.getByRole('img', { name: 'SHOT 01' })).toHaveAttribute(
    'src',
    '/api/assets/asset_1',
  )
  expect(screen.queryByText('尚无分镜图')).not.toBeInTheDocument()
})

test('badge and actions slots overlay the area', () => {
  renderArea({
    badge: <span data-testid="badge-slot">SHOT 01</span>,
    actions: <button type="button" data-testid="action-slot">上传</button>,
  })
  const area = screen.getByTestId('image-area')
  expect(within(area).getByTestId('badge-slot')).toBeInTheDocument()
  expect(within(area).getByTestId('action-slot')).toBeInTheDocument()
})

test('area click forwards to onClick', () => {
  const onClick = vi.fn()
  renderArea({ onClick })
  fireEvent.click(screen.getByTestId('image-area'))
  expect(onClick).toHaveBeenCalledTimes(1)
})

test('preview button only appears when an image exists', () => {
  const { rerender } = renderArea()
  expect(screen.queryByRole('button', { name: '预览图片' })).not.toBeInTheDocument()

  rerender(<ImageArea imageUrl="/api/assets/asset_1" alt="SHOT 01" />)
  expect(screen.getByRole('button', { name: '预览图片' })).toBeInTheDocument()
})

test('preview opens a lightbox overlay; overlay click and Escape close it', () => {
  const onClick = vi.fn()
  renderArea({ imageUrl: '/api/assets/asset_1', onClick })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))

  // The preview does not count as an area click (no canvas navigation).
  expect(onClick).not.toHaveBeenCalled()
  const overlay = screen.getByTestId('image-preview-overlay')
  expect(within(overlay).getByRole('img', { name: 'SHOT 01' })).toHaveAttribute(
    'src',
    '/api/assets/asset_1',
  )

  fireEvent.click(overlay)
  expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument()
})
