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

test('drag strip holds the 分镜 label and the settings icon — no 镜头 text', () => {
  renderCard()
  const handle = screen.getByTestId('canvas-card-handle')
  expect(within(handle).getByText('分镜')).toBeInTheDocument()
  expect(within(handle).getByRole('button', { name: '镜头设置' })).toBeInTheDocument()
  expect(within(handle).queryByText('镜头')).not.toBeInTheDocument()
  expect(screen.getByText('SHOT 01')).toBeInTheDocument()
  expect(screen.getByText('中近景 (MCU)')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '生成' })).toBeDisabled()
})

test('the description is an always-visible textarea with a five-row minimum', () => {
  renderCard()
  // No click needed — the textbox is the description itself.
  const textarea = screen.getByRole('textbox')
  expect(textarea).toHaveAttribute('rows', '5')
  expect(textarea).toHaveValue('旧描述')
})

test('blur commits the trimmed description', () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '  新描述  ' } })
  fireEvent.blur(textarea)
  expect(onUpdate).toHaveBeenCalledWith({ ...shot, description: '新描述' })
})

test('Escape reverts the draft without saving', () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '改了一半' } })
  fireEvent.keyDown(textarea, { key: 'Escape' })
  expect(onUpdate).not.toHaveBeenCalled()
  expect(textarea).toHaveValue('旧描述')
})

test('unchanged description does not save on blur', () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  fireEvent.blur(screen.getByRole('textbox'))
  expect(onUpdate).not.toHaveBeenCalled()
})

test('Cmd/Ctrl+Enter commits the edit', () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '  Cmd+Enter 保存  ' } })
  fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })
  expect(onUpdate).toHaveBeenCalledWith({ ...shot, description: 'Cmd+Enter 保存' })
})

test('choosing a file uploads straight onto the card', () => {
  const onUpload = vi.fn()
  renderCard({ onUpload })
  const input = screen.getByTestId('shot-image-input')
  fireEvent.change(input, { target: { files: [new File(['x'], 'shot.png', { type: 'image/png' })] } })
  expect(onUpload).toHaveBeenCalledTimes(1)
})

test('the upload icon hides once an image is set (replace via the ⋯ menu)', () => {
  const { rerender } = renderCard()
  expect(screen.getByRole('button', { name: '上传图片' })).toBeInTheDocument()

  rerender(
    <CanvasShotCard
      shot={{ ...shot, assetId: 'asset_1' }}
      number="01"
      imageUrl="/api/assets/asset_1"
      onUpdate={() => {}}
      onDelete={() => {}}
      onUpload={() => {}}
      onDragHandleDown={() => {}}
    />,
  )
  expect(screen.queryByRole('button', { name: '上传图片' })).not.toBeInTheDocument()
  // …but the preview button takes its place.
  expect(screen.getByRole('button', { name: '预览图片' })).toBeInTheDocument()
})

test('header strip drags the card, but the settings icon does not start a drag', () => {
  const onDragHandleDown = vi.fn()
  renderCard({ onDragHandleDown })
  fireEvent.pointerDown(screen.getByTestId('canvas-card-handle'), { button: 0 })
  expect(onDragHandleDown).toHaveBeenCalledTimes(1)
  onDragHandleDown.mockClear()
  fireEvent.pointerDown(screen.getByRole('button', { name: '镜头设置' }), { button: 0 })
  expect(onDragHandleDown).not.toHaveBeenCalled()
})

test('settings popover offers predefined options and commits on close', async () => {
  const onUpdate = vi.fn()
  renderCard({
    shot: { ...shot, framing: undefined, angle: undefined, movement: undefined, lens: undefined },
    onUpdate,
  })
  fireEvent.click(screen.getByRole('button', { name: '镜头设置' }))
  const popover = await screen.findByTestId('shot-settings-popover')
  // Options are dropdown selects, not free-text inputs.
  expect(within(popover).queryByRole('textbox')).not.toBeInTheDocument()

  fireEvent.click(within(popover).getByRole('combobox', { name: '景别' }))
  // Base UI 需要先 pointer 经过选项完成高亮,click 才会提交(jsdom 不合成该序列)。
  const framingOption = await screen.findByRole('option', { name: '近景 (CU)' })
  fireEvent.mouseMove(framingOption)
  fireEvent.click(framingOption)

  fireEvent.click(within(popover).getByRole('combobox', { name: '焦距' }))
  const lensOption = await screen.findByRole('option', { name: '85mm' })
  fireEvent.mouseMove(lensOption)
  fireEvent.click(lensOption)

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

test('selecting 未设置 clears a previously set value', async () => {
  const onUpdate = vi.fn()
  renderCard({ onUpdate })
  fireEvent.click(screen.getByRole('button', { name: '镜头设置' }))
  const popover = await screen.findByTestId('shot-settings-popover')
  fireEvent.click(within(popover).getByRole('combobox', { name: '景别' }))
  const noneOption = await screen.findByRole('option', { name: '未设置' })
  fireEvent.mouseMove(noneOption)
  fireEvent.click(noneOption)
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => {
    expect(screen.queryByTestId('shot-settings-popover')).not.toBeInTheDocument()
  })
  expect(onUpdate).toHaveBeenCalledTimes(1)
  expect((onUpdate.mock.calls[0]![0] as Shot).framing).toBeUndefined()
})

test('更多 menu: 上传图片 picks a file via the hidden input', async () => {
  renderCard()
  const input = screen.getByTestId('shot-image-input')
  const pick = vi.spyOn(input, 'click').mockImplementation(() => {})
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '上传图片' }))
  expect(pick).toHaveBeenCalledTimes(1)
})

test('更多 menu: 移除图片 only shows when the shot has an image', async () => {
  const onUpdate = vi.fn()
  const withImage = { ...shot, assetId: 'asset_1' }
  const { rerender } = render(
    <CanvasShotCard
      shot={withImage}
      number="01"
      imageUrl="/api/assets/asset_1"
      onUpdate={onUpdate}
      onDelete={() => {}}
      onUpload={() => {}}
      onDragHandleDown={() => {}}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '移除图片' }))
  expect(onUpdate).toHaveBeenCalledTimes(1)
  expect((onUpdate.mock.calls[0]![0] as Shot).assetId).toBeUndefined()

  rerender(
    <CanvasShotCard
      shot={{ ...shot }}
      number="01"
      imageUrl={null}
      onUpdate={onUpdate}
      onDelete={() => {}}
      onUpload={() => {}}
      onDragHandleDown={() => {}}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  // No image → the item is hidden entirely, not just disabled.
  expect(await screen.findByRole('menuitem', { name: '上传图片' })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: '移除图片' })).not.toBeInTheDocument()
})

test('更多 menu: 删除卡片 asks for confirmation then deletes', async () => {
  const onDelete = vi.fn()
  renderCard({ onDelete })
  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除卡片' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  expect(onDelete).toHaveBeenCalledTimes(1)
})
