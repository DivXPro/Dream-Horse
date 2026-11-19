import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { WorldbuildingSetting } from '@dreamloom/script-core'
import { WorldbuildingSettingCard } from './WorldbuildingSettingCard.js'

vi.mock('@dnd-kit/sortable', () => ({
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: vi.fn(),
    transform: null,
    transition: undefined,
    isDragging: false,
  }),
}))

const setting: WorldbuildingSetting = {
  id: 'ws_1' as WorldbuildingSetting['id'],
  name: '大陆编年史',
  content: '短内容',
  createdAt: 0,
  sortOrder: 0,
}

function renderCard(value: WorldbuildingSetting = setting, onChange = vi.fn()) {
  render(<WorldbuildingSettingCard setting={value} index={0} onChange={onChange} onDelete={vi.fn()} />)
  return onChange
}

async function openEditor(name = '大陆编年史') {
  fireEvent.click(screen.getByRole('button', { name: `查看${name}` }))
  return await screen.findByLabelText('设定内容')
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('WorldbuildingSettingCard 只读卡片与弹窗编辑', () => {
  test('卡片预览正文并显示零填充序号，默认不渲染编辑器', () => {
    renderCard()
    expect(screen.getByText('短内容')).toBeInTheDocument()
    expect(screen.getByText('01')).toBeInTheDocument()
    expect(screen.queryByLabelText('设定内容')).not.toBeInTheDocument()
  })

  test('点击预览打开弹窗，编辑后关闭即保存', async () => {
    const onChange = renderCard()
    const textarea = await openEditor()
    expect(textarea).toHaveValue('短内容')

    fireEvent.change(textarea, { target: { value: '新的正文' } })
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ ...setting, content: '新的正文' }))
  })

  test('编辑后停顿会自动保存，未改动关闭时不写回', async () => {
    const onChange = renderCard()
    await openEditor()
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(onChange).not.toHaveBeenCalled()

    const textarea = await openEditor()
    fireEvent.change(textarea, { target: { value: '自动保存' } })
    await waitFor(
      () => expect(onChange).toHaveBeenCalledWith({ ...setting, content: '自动保存' }),
      { timeout: 2000 },
    )
  })
})
