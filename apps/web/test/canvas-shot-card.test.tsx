import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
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
      onOpenEdit={() => {}}
      onDelete={() => {}}
      onUpload={() => {}}
      onSaveDescription={() => {}}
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

test('click description enters inline edit, blur saves trimmed text', () => {
  const onSaveDescription = vi.fn()
  renderCard({ onSaveDescription })
  fireEvent.click(screen.getByTestId('shot-description'))
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '  新描述  ' } })
  fireEvent.blur(textarea)
  expect(onSaveDescription).toHaveBeenCalledWith('新描述')
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})

test('Escape cancels inline edit without saving', () => {
  const onSaveDescription = vi.fn()
  renderCard({ onSaveDescription })
  fireEvent.click(screen.getByTestId('shot-description'))
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '改了一半' } })
  fireEvent.keyDown(textarea, { key: 'Escape' })
  expect(onSaveDescription).not.toHaveBeenCalled()
  expect(screen.getByTestId('shot-description')).toHaveTextContent('旧描述')
})

test('unchanged description does not save on blur', () => {
  const onSaveDescription = vi.fn()
  renderCard({ onSaveDescription })
  fireEvent.click(screen.getByTestId('shot-description'))
  fireEvent.blur(screen.getByRole('textbox'))
  expect(onSaveDescription).not.toHaveBeenCalled()
})

test('更多 menu offers 上传图片 and 删除; header strip drags', async () => {
  const onDelete = vi.fn()
  const onDragHandleDown = vi.fn()
  renderCard({ onDelete, onDragHandleDown })
  fireEvent.pointerDown(screen.getByTestId('canvas-card-handle'), { button: 0 })
  expect(onDragHandleDown).toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  const uploadItem = await screen.findByRole('menuitem', { name: '上传图片' })
  expect(uploadItem).toBeInTheDocument()
  expect(() => fireEvent.click(uploadItem)).not.toThrow()

  fireEvent.click(screen.getByRole('button', { name: '更多' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
  expect(onDelete).toHaveBeenCalled()
})

test('Cmd/Ctrl+Enter in textarea commits the edit', () => {
  const onSaveDescription = vi.fn()
  renderCard({ onSaveDescription })
  fireEvent.click(screen.getByTestId('shot-description'))
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: '  Cmd+Enter 保存  ' } })
  fireEvent.keyDown(textarea, { key: 'Enter', metaKey: true })
  expect(onSaveDescription).toHaveBeenCalledWith('Cmd+Enter 保存')
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})
