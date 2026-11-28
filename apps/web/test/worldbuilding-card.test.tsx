import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { WorldbuildingSettingCard } from '../src/components/WorldbuildingSettingCard.js'

const setting = { id: 'world_a', name: '核心规则', content: '愿望有代价', sortOrder: 0, createdAt: 1 }

function renderCard(onChange = vi.fn(), onDelete = vi.fn()) {
  render(<DndContext><WorldbuildingSettingCard setting={setting} index={0} onChange={onChange} onDelete={onDelete} /></DndContext>)
  return { onChange, onDelete }
}

async function openEditor(name = '核心规则') {
  fireEvent.click(screen.getByRole('button', { name: `查看${name}` }))
  return await screen.findByLabelText('设定内容')
}

// jsdom 的 PointerEvent 构造器会丢弃 pointerId/isPrimary,这里手工补齐 dnd-kit 激活所需的字段
function firePointer(target: Element | Document, type: 'pointerdown' | 'pointermove' | 'pointerup', coordinates: { clientX: number, clientY: number, pointerId: number }) {
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
  Object.assign(event, { button: 0, buttons: 1, isPrimary: true, ...coordinates })
  fireEvent(target, event)
}

test('read-only title and plain textarea inside the editor', async () => {
  renderCard()
  expect(screen.getByText('核心规则')).toBeInTheDocument()
  expect(screen.queryByDisplayValue('核心规则')).not.toBeInTheDocument()

  const content = await openEditor()
  expect(content).toHaveClass('border-0', 'bg-transparent', 'shadow-none', 'focus-visible:ring-0')
  expect(content).not.toHaveClass('text-muted-foreground')
})

test('the drag and delete buttons are separate from the editor trigger', () => {
  renderCard()
  const trigger = screen.getByRole('button', { name: '查看核心规则' })
  expect(trigger).not.toContainElement(screen.getByRole('button', { name: '拖动核心规则排序' }))
  expect(trigger).not.toContainElement(screen.getByRole('button', { name: '删除核心规则' }))
})

test('content autosaves after the debounce and metadata stays unchanged', async () => {
  const { onChange } = renderCard()
  const content = await openEditor()
  fireEvent.change(content, { target: { value: '新的正文' } })
  await waitFor(
    () => expect(onChange).toHaveBeenCalledWith({ ...setting, content: '新的正文' }),
    { timeout: 2000 },
  )
})

test('pointer sorting starts from the handle and not from the editor trigger', () => {
  const onChange = vi.fn()
  const onDragStart = vi.fn()
  function Harness() {
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
    return (
      <DndContext sensors={sensors} onDragStart={onDragStart}>
        <WorldbuildingSettingCard setting={setting} index={0} onChange={onChange} onDelete={vi.fn()} />
      </DndContext>
    )
  }
  render(<Harness />)
  const preview = screen.getByRole('button', { name: '查看核心规则' })
  expect(screen.getByTestId('worldbuilding-setting-card-world_a')).toHaveClass('group')

  firePointer(preview, 'pointerdown', { clientX: 0, clientY: 0, pointerId: 1 })
  firePointer(document, 'pointermove', { clientX: 8, clientY: 0, pointerId: 1 })
  firePointer(document, 'pointerup', { clientX: 8, clientY: 0, pointerId: 1 })
  expect(onDragStart).not.toHaveBeenCalled()

  const handle = screen.getByRole('button', { name: '拖动核心规则排序' })
  firePointer(handle, 'pointerdown', { clientX: 0, clientY: 0, pointerId: 2 })
  firePointer(document, 'pointermove', { clientX: 8, clientY: 0, pointerId: 2 })
  expect(onDragStart).toHaveBeenCalledOnce()
  vi.useFakeTimers()
  try {
    firePointer(document, 'pointerup', { clientX: 8, clientY: 0, pointerId: 2 })
    vi.runOnlyPendingTimers()
  } finally {
    vi.useRealTimers()
  }
})

test('delete button invokes deletion without starting a drag', () => {
  const onDelete = vi.fn()
  const onDragStart = vi.fn()
  function Harness() {
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
    return (
      <DndContext sensors={sensors} onDragStart={onDragStart}>
        <WorldbuildingSettingCard setting={setting} index={0} onChange={vi.fn()} onDelete={onDelete} />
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
