import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { fireEvent, render, screen, within } from '@testing-library/react'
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

test('read-only title, invisible header handle and plain textarea styling', () => {
  renderCard()
  expect(screen.getByText('核心规则')).toBeInTheDocument()
  expect(screen.queryByDisplayValue('核心规则')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('拖拽核心规则排序')).not.toBeInTheDocument()
  const content = screen.getByLabelText('设定内容')
  expect(content).toHaveClass('border-0', 'bg-transparent', 'shadow-none', 'focus-visible:bg-muted/30')
  expect(content).not.toHaveClass('text-muted-foreground')
  const header = screen.getByText('核心规则').closest('[data-slot="card-header"]')!
  expect(header).toHaveClass('cursor-grab')
})

test('card header holds only the read-only title and the delete action lives outside it', () => {
  renderCard()
  const header = screen.getByText('核心规则').closest('[data-slot="card-header"]')!
  expect(header).not.toContainElement(screen.getByRole('button', { name: '删除核心规则' }))
  expect(within(header).queryAllByRole('button')).toHaveLength(0)
  expect(within(header).getByText('核心规则')).toBeInTheDocument()
})

test('content saves on blur and metadata stays unchanged', () => {
  const { onChange } = renderCard()
  const content = screen.getByLabelText('设定内容')
  fireEvent.change(content, { target: { value: '新的正文' } })
  fireEvent.blur(content)
  expect(onChange).toHaveBeenCalledWith({ ...setting, content: '新的正文' })
})

test('unchanged blur does not write and content does not start drag', () => {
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
  expect(screen.getByTestId('world-setting-card-world_a')).toHaveClass('group')

  const content = screen.getByLabelText('设定内容')
  firePointer(content, 'pointerdown', { clientX: 0, clientY: 0, pointerId: 1 })
  firePointer(document, 'pointermove', { clientX: 8, clientY: 0, pointerId: 1 })
  firePointer(document, 'pointerup', { clientX: 8, clientY: 0, pointerId: 1 })
  expect(onDragStart).not.toHaveBeenCalled()
})

test('delete button stops pointer propagation and does not start drag', () => {
  const onDelete = vi.fn()
  const onDragStart = vi.fn()
  function Harness() {
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
    return (
      <DndContext sensors={sensors} onDragStart={onDragStart}>
        <WorldSettingCard setting={setting} onChange={vi.fn()} onDelete={onDelete} />
      </DndContext>
    )
  }
  render(<Harness />)
  const remove = screen.getByRole('button', { name: '删除核心规则' })
  expect(remove).toHaveClass('opacity-0', 'group-hover:opacity-100', 'group-focus-within:opacity-100')
  firePointer(remove, 'pointerdown', { clientX: 0, clientY: 0, pointerId: 1 })
  firePointer(document, 'pointermove', { clientX: 0, clientY: 8, pointerId: 1 })
  expect(onDragStart).not.toHaveBeenCalled()
  fireEvent.click(remove)
  expect(onDelete).toHaveBeenCalledWith(setting)
})
