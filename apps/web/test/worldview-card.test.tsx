import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { fireEvent, render, screen } from '@testing-library/react'
import { WorldSettingCard } from '../src/components/WorldSettingCard.js'

const setting = { id: 'world_a', name: '核心规则', content: '愿望有代价', sortOrder: 0, createdAt: 1 }

function renderCard(onChange = vi.fn(), onDelete = vi.fn()) {
  render(<DndContext><WorldSettingCard setting={setting} onChange={onChange} onDelete={onDelete} /></DndContext>)
  return { onChange, onDelete }
}

// jsdom 的 PointerEvent 构造器会丢弃 pointerId/isPrimary,这里手工补齐 dnd-kit 激活所需的字段
function firePointer(target: Element | Document, type: 'pointerdown' | 'pointermove' | 'pointerup', coordinates: { clientX: number, clientY: number, pointerId: number }) {
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
  Object.assign(event, { button: 0, buttons: 1, isPrimary: true, ...coordinates })
  fireEvent(target, event)
}

test('title and content save on blur while preserving metadata', () => {
  const { onChange } = renderCard()
  const title = screen.getByLabelText('设定名称')
  fireEvent.change(title, { target: { value: '  新规则  ' } })
  fireEvent.blur(title)
  expect(onChange).toHaveBeenCalledWith({ ...setting, name: '新规则' })

  const content = screen.getByLabelText('设定内容')
  fireEvent.change(content, { target: { value: '新的正文' } })
  fireEvent.blur(content)
  expect(onChange).toHaveBeenLastCalledWith({ ...setting, name: '新规则', content: '新的正文' })
  expect(onChange).toHaveBeenCalledTimes(2)
})

test('blank title restores the last valid value and delete uses an icon button', () => {
  const { onChange, onDelete } = renderCard()
  const title = screen.getByLabelText('设定名称')
  fireEvent.change(title, { target: { value: '   ' } })
  fireEvent.blur(title)
  expect(title).toHaveValue('核心规则')
  expect(onChange).not.toHaveBeenCalled()
  const remove = screen.getByRole('button', { name: '删除核心规则' })
  expect(remove).toHaveClass('opacity-0', 'group-hover:opacity-100', 'group-focus-within:opacity-100')
  fireEvent.click(remove)
  expect(onDelete).toHaveBeenCalledWith(setting)
})

test('unchanged blur does not write and only the title row handle owns drag listeners', () => {
  const onChange = vi.fn()
  const onDragStart = vi.fn()
  function Harness() {
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
    return (
      <DndContext sensors={sensors} onDragStart={onDragStart}>
        <WorldSettingCard setting={setting} onChange={onChange} onDelete={vi.fn()} />
      </DndContext>
    )
  }
  render(<Harness />)
  fireEvent.blur(screen.getByLabelText('设定内容'))
  expect(onChange).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '拖拽核心规则排序' })).toBeInTheDocument()
  expect(screen.getByTestId('world-setting-card-world_a')).toHaveClass('group')

  const content = screen.getByLabelText('设定内容')
  firePointer(content, 'pointerdown', { clientX: 0, clientY: 0, pointerId: 1 })
  firePointer(document, 'pointermove', { clientX: 8, clientY: 0, pointerId: 1 })
  firePointer(document, 'pointerup', { clientX: 8, clientY: 0, pointerId: 1 })
  expect(onDragStart).not.toHaveBeenCalled()

  const handle = screen.getByRole('button', { name: '拖拽核心规则排序' })
  firePointer(handle, 'pointerdown', { clientX: 0, clientY: 0, pointerId: 2 })
  firePointer(document, 'pointermove', { clientX: 0, clientY: 8, pointerId: 2 })
  expect(onDragStart).toHaveBeenCalledTimes(1)
})

test('title row keeps the drag handle inline via flex instead of the card-header grid', () => {
  renderCard()
  const handle = screen.getByRole('button', { name: '拖拽核心规则排序' })
  const header = handle.closest('[data-slot="card-header"]')
  if (!(header instanceof HTMLElement)) throw new Error('card header not found')
  expect(header).toHaveClass('flex', 'items-center', 'gap-2')
  expect(header).not.toHaveClass('grid')
  expect(header).not.toHaveClass('flex-row')
  expect(handle).toHaveClass('shrink-0')
})
