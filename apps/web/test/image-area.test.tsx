import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

test('caller positioning overrides the default relative positioning', () => {
  renderArea({ className: 'absolute inset-0' })
  const area = screen.getByTestId('image-area')
  expect(area).toHaveClass('absolute', 'inset-0')
  expect(area).not.toHaveClass('relative')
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

test('preview button is hover-only: hidden until the area is hovered', () => {
  renderArea({ imageUrl: '/api/assets/asset_1' })
  expect(screen.getByTestId('image-area')).toHaveClass('group')
  expect(screen.getByRole('button', { name: '预览图片' })).toHaveClass(
    'opacity-0',
    'group-hover:opacity-100',
  )
})

test('preview download link does not emit a native button warning', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    renderArea({ imageUrl: '/api/assets/asset_1' })
    fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
    const nativeButtonWarnings = error.mock.calls.filter((args) =>
      args.some((value) => String(value).includes('nativeButton')),
    )
    expect(nativeButtonWarnings).toEqual([])
  } finally {
    error.mockRestore()
  }
})

test('lightbox has download and close buttons beside the image; img/toolbar clicks do not close', async () => {
  renderArea({ imageUrl: '/api/assets/asset_1' })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const overlay = screen.getByTestId('image-preview-overlay')

  const download = within(overlay).getByRole('link', { name: '下载图片' })
  expect(download).toHaveAttribute('href', '/api/assets/asset_1')
  expect(download).toHaveAttribute('download')

  // Clicks on the image itself or the toolbar never dismiss the preview.
  fireEvent.click(within(overlay).getByRole('img', { name: 'SHOT 01' }))
  fireEvent.click(download)
  expect(screen.getByTestId('image-preview-overlay')).toBeInTheDocument()

  fireEvent.click(within(overlay).getByRole('button', { name: '关闭预览' }))
  await waitFor(() =>
    expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument(),
  )
})

test('closing transitions out: image shrinks back to the card rect, overlay fades', async () => {
  const rect = (x: number, y: number, width: number, height: number) =>
    ({
      x, y, width, height,
      top: y, left: x, right: x + width, bottom: y + height,
      toJSON: () => ({}),
    }) as DOMRect
  const spy = vi
    .spyOn(HTMLImageElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLImageElement) {
      return this.closest('[data-testid="image-preview-overlay"]')
        ? rect(300, 160, 800, 450) // lightbox target
        : rect(40, 80, 320, 180) // card image
    })

  renderArea({ imageUrl: '/api/assets/asset_1' })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

  const overlay = screen.getByTestId('image-preview-overlay')
  const overlayImg = within(overlay).getByRole('img', { name: 'SHOT 01' })
  fireEvent.click(within(overlay).getByRole('button', { name: '关闭预览' }))

  // Still mounted, but transitioning back: transform heads to the card rect…
  expect(overlayImg.style.transform).toContain('translate(')
  expect(overlayImg.style.transform).toContain('scale(')
  expect(overlayImg.style.transition).toContain('transform')
  // …and the backdrop fades out.
  expect(overlay).toHaveStyle({ opacity: '0' })

  // Unmounts only after the transition has had time to play.
  await waitFor(() =>
    expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument(),
  )
  spy.mockRestore()
})

test('preview expands from the card image position (FLIP)', async () => {
  const rect = (x: number, y: number, width: number, height: number) =>
    ({
      x, y, width, height,
      top: y, left: x, right: x + width, bottom: y + height,
      toJSON: () => ({}),
    }) as DOMRect
  const spy = vi
    .spyOn(HTMLImageElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLImageElement) {
      return this.closest('[data-testid="image-preview-overlay"]')
        ? rect(300, 160, 800, 450) // lightbox target
        : rect(40, 80, 320, 180) // card image
    })

  renderArea({ imageUrl: '/api/assets/asset_1' })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const overlayImg = within(screen.getByTestId('image-preview-overlay')).getByRole('img', {
    name: 'SHOT 01',
  })

  // First frame: translated + scaled back onto the card image's rect…
  expect(overlayImg.style.transform).toContain('translate(')
  expect(overlayImg.style.transform).toContain('scale(')

  // …then transitioned to identity on the next frame.
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  expect(overlayImg.style.transform).toBe('')
  expect(overlayImg.style.transition).toContain('transform')
  spy.mockRestore()
})

test('preview opens a lightbox overlay; overlay click and Escape close it', async () => {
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
  await waitFor(() =>
    expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument(),
  )

  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() =>
    expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument(),
  )
})
