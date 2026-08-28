import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { CanvasShotCard } from '../src/components/CanvasShotCard.js'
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
  description: '旧描述',
  createdAt: 0,
}

const renderCard = (over: Partial<Parameters<typeof CanvasShotCard>[0]> = {}) =>
  render(
    <CanvasShotCard
      shot={shot}
      number="01"
      imageUrl={null}
      onUpdate={() => {}}
      onDelete={() => {}}
      onUpload={() => {}}
      onDragHandleDown={() => {}}
      {...over}
    />,
  )

test('renders 分镜/镜头 labels, tags, placeholder and disabled AI button', () => {
  renderCard()
  expect(screen.getByText('分镜')).toBeInTheDocument()
  expect(screen.getByText('镜头')).toBeInTheDocument()
  expect(screen.getByText('SHOT 01')).toBeInTheDocument()
  expect(screen.getByText('中近景 (MCU)')).toBeInTheDocument()
  expect(screen.getByText('尚无分镜图')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '生成' })).toBeDisabled()
})

test('click description enters inline edit, blur commits trimmed text', () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  fireEvent.click(screen.getByTestId('shot-description'))
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '  新描述  ' } })
  fireEvent.blur(textarea)
  expect(onUpdate).toHaveBeenCalledWith({ ...shot, description: '新描述' })
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})

test('Escape cancels inline edit without saving', () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  fireEvent.click(screen.getByTestId('shot-description'))
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '改了一半' } })
  fireEvent.keyDown(textarea, { key: 'Escape' })
  expect(onUpdate).not.toHaveBeenCalled()
  expect(screen.getByTestId('shot-description')).toHaveTextContent('旧描述')
})

test('unchanged description does not save on blur', () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  fireEvent.click(screen.getByTestId('shot-description'))
  fireEvent.blur(screen.getByRole('textbox'))
  expect(onUpdate).not.toHaveBeenCalled()
})

test('Cmd/Ctrl+Enter in textarea commits the edit', () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  fireEvent.click(screen.getByTestId('shot-description'))
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '  Cmd+Enter 保存  ' } })
  fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })
  expect(onUpdate).toHaveBeenCalledWith({ ...shot, description: 'Cmd+Enter 保存' })
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})

test('choosing a file uploads straight onto the card', () => {
  const onUpload = vi.fn()
  renderCard({ onUpload })
  const input = screen.getByTestId('shot-image-input')
  fireEvent.change(input, { target: { files: [new File(['x'], 'shot.png', { type: 'image/png' })] } })
  expect(onUpload).toHaveBeenCalledTimes(1)
})

test('header strip drags the card', () => {
  const onDragHandleDown = vi.fn()
  renderCard({ onDragHandleDown })
  fireEvent.pointerDown(screen.getByTestId('canvas-card-handle'), { button: 0 })
  expect(onDragHandleDown).toHaveBeenCalled()
})

test('settings popover commits camera params on close', async () => {
  const onUpdate = vi.fn()
  renderCard({
    shot: { ...shot, framing: undefined, angle: undefined, movement: undefined, lens: undefined },
    onUpdate,
  })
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

test('delete lives in the settings popover behind a confirm dialog', async () => {
  const onDelete = vi.fn()
  renderCard({ onDelete })
  fireEvent.click(screen.getByRole('button', { name: '镜头设置' }))
  fireEvent.click(await screen.findByRole('button', { name: '删除镜头' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  expect(onDelete).toHaveBeenCalledTimes(1)
})
