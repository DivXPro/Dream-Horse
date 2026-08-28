import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
      editing={false}
      onEditingChange={() => {}}
      onUpdate={() => {}}
      onUploadImage={() => {}}
      onDelete={() => {}}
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

test('placeholder without image offers upload; a present image clicks through to open', () => {
  const onOpen = vi.fn()
  const { rerender } = render(
    <ShotCard
      shot={shot}
      number="01-01"
      imageUrl={null}
      editing={false}
      onEditingChange={() => {}}
      onUpdate={() => {}}
      onUploadImage={() => {}}
      onDelete={() => {}}
      onMoveLeft={() => {}}
      onMoveRight={() => {}}
      onOpen={onOpen}
    />,
  )
  // Placeholder: the upload affordance is there and 打开 is not wired to it.
  expect(screen.getByTestId('shot-image-upload')).toBeInTheDocument()
  fireEvent.click(screen.getByTestId('shot-image-upload'))
  expect(onOpen).not.toHaveBeenCalled()

  rerender(
    <ShotCard
      shot={{ ...shot, assetId: 'asset_1' }}
      number="01-01"
      imageUrl="/api/assets/asset_1"
      editing={false}
      onEditingChange={() => {}}
      onUpdate={() => {}}
      onUploadImage={() => {}}
      onDelete={() => {}}
      onMoveLeft={() => {}}
      onMoveRight={() => {}}
      onOpen={onOpen}
    />,
  )
  fireEvent.click(screen.getByTestId('shot-image'))
  expect(onOpen).toHaveBeenCalledTimes(1)
})

test('choosing a file uploads straight onto the card', () => {
  const onUploadImage = vi.fn()
  renderCard({ onUploadImage })
  const input = screen.getByTestId('shot-image-input')
  fireEvent.change(input, { target: { files: [new File(['x'], 'shot.png', { type: 'image/png' })] } })
  expect(onUploadImage).toHaveBeenCalledTimes(1)
})

test('editing the description inline: blur commits trimmed text', () => {
  const onUpdate = vi.fn()
  const onEditingChange = vi.fn()
  renderCard({ editing: true, onUpdate, onEditingChange })
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '  新描述  ' } })
  fireEvent.blur(textarea)
  expect(onUpdate).toHaveBeenCalledWith({ ...shot, description: '新描述' })
  expect(onEditingChange).toHaveBeenCalledWith(false)
})

test('Escape cancels the inline edit without saving', () => {
  const onUpdate = vi.fn()
  const onEditingChange = vi.fn()
  renderCard({ editing: true, onUpdate, onEditingChange })
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '改了一半' } })
  fireEvent.keyDown(textarea, { key: 'Escape' })
  expect(onUpdate).not.toHaveBeenCalled()
  expect(onEditingChange).toHaveBeenCalledWith(false)
})

test('clicking the description asks the parent to enter editing', () => {
  const onEditingChange = vi.fn()
  renderCard({ onEditingChange })
  fireEvent.click(screen.getByTestId('shot-description'))
  expect(onEditingChange).toHaveBeenCalledWith(true)
})

test('empty description shows a muted prompt', () => {
  renderCard({ shot: { ...shot, description: '' } })
  expect(screen.getByText('添加镜头描述…')).toBeInTheDocument()
})

test('settings popover commits camera params on close', async () => {
  const onUpdate = vi.fn()
  renderCard({ shot: { ...shot, framing: undefined, angle: undefined, movement: undefined, lens: undefined }, onUpdate })
  fireEvent.click(screen.getByRole('button', { name: '镜头设置' }))
  const popover = await screen.findByTestId('shot-settings-popover')
  fireEvent.change(within(popover).getByLabelText('景别'), { target: { value: '近景 (CU)' } })
  fireEvent.change(within(popover).getByLabelText('焦距'), { target: { value: '85mm' } })
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => {
    expect(screen.queryByTestId('shot-settings-popover')).not.toBeInTheDocument()
  })
  expect(onUpdate).toHaveBeenCalledTimes(1)
  const next = onUpdate.mock.calls[0]![0] as Shot
  expect(next.framing).toBe('近景 (CU)')
  expect(next.lens).toBe('85mm')
  expect(next.angle).toBeUndefined()
  expect(next.movement).toBeUndefined()
})

test('closing the popover without changes does not save', async () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  fireEvent.click(screen.getByRole('button', { name: '镜头设置' }))
  await screen.findByTestId('shot-settings-popover')
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => {
    expect(screen.queryByTestId('shot-settings-popover')).not.toBeInTheDocument()
  })
  expect(onUpdate).not.toHaveBeenCalled()
})

test('delete lives in the settings popover behind a confirm dialog', async () => {
  const onDelete = vi.fn()
  renderCard({ onDelete })
  fireEvent.click(screen.getByRole('button', { name: '镜头设置' }))
  fireEvent.click(await screen.findByRole('button', { name: '删除镜头' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  expect(onDelete).toHaveBeenCalledTimes(1)
})

test('move buttons respect disabled state', () => {
  const onMoveLeft = vi.fn()
  const onMoveRight = vi.fn()
  renderCard({ onMoveLeft, onMoveRight, disableMoveLeft: true })
  expect(screen.getByRole('button', { name: '左移镜头' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '右移镜头' }))
  expect(onMoveRight).toHaveBeenCalled()
  expect(onMoveLeft).not.toHaveBeenCalled()
})
