import { render, screen, fireEvent } from '@testing-library/react'
import { describe, expect, test, vi, beforeEach, afterEach } from 'vitest'
import type { WorldSetting } from '@dreamloom/script-core'
import { WorldSettingCard } from './WorldSettingCard.js'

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

const setting: WorldSetting = {
  id: 'ws_1' as WorldSetting['id'],
  name: '大陆编年史',
  content: '短内容',
  createdAt: 0,
  sortOrder: 0,
}

describe('WorldSettingCard 展开收起', () => {
  beforeEach(() => {
    Object.defineProperty(HTMLTextAreaElement.prototype, 'clientHeight', {
      configurable: true,
      get() { return 96 },
    })
    Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
      configurable: true,
      get() { return this.value.split('\n').length > 3 ? 240 : 48 },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('短内容不显示展开按钮', () => {
    render(<WorldSettingCard setting={setting} onChange={vi.fn()} onDelete={vi.fn()} />)
    expect(screen.queryByRole('button', { name: '展开大陆编年史' })).not.toBeInTheDocument()
  })

  test('长内容默认收起,点击展开后显示收起', () => {
    const longSetting = { ...setting, content: '第一行\n第二行\n第三行\n第四行\n第五行\n第六行' }
    render(<WorldSettingCard setting={longSetting} onChange={vi.fn()} onDelete={vi.fn()} />)

    const expand = screen.getByRole('button', { name: '展开大陆编年史' })
    expect(expand).toBeInTheDocument()
    const textarea = screen.getByRole('textbox', { name: '设定内容' })
    expect(textarea).toHaveStyle({ maxHeight: '96px' })

    fireEvent.click(expand)
    expect(screen.getByRole('button', { name: '收起大陆编年史' })).toBeInTheDocument()
    expect(textarea).not.toHaveStyle({ maxHeight: '96px' })

    fireEvent.click(screen.getByRole('button', { name: '收起大陆编年史' }))
    expect(screen.getByRole('button', { name: '展开大陆编年史' })).toBeInTheDocument()
  })

  test('聚焦收起状态的文本框时自动展开', () => {
    const longSetting = { ...setting, content: '第一行\n第二行\n第三行\n第四行\n第五行\n第六行' }
    render(<WorldSettingCard setting={longSetting} onChange={vi.fn()} onDelete={vi.fn()} />)

    const textarea = screen.getByRole('textbox', { name: '设定内容' })
    fireEvent.focus(textarea)
    expect(screen.getByRole('button', { name: '收起大陆编年史' })).toBeInTheDocument()
  })
})
