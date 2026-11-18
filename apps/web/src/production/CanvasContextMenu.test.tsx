import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import { CanvasContextMenu, type CanvasMenuEntry } from './CanvasContextMenu.js'

describe('CanvasContextMenu', () => {
  test('锚定指针位置并触发菜单项,同时关闭菜单', async () => {
    const onSelect = vi.fn()
    const onOpenChange = vi.fn()
    const entries: CanvasMenuEntry[] = [
      {
        type: 'item',
        key: 'add-text',
        label: '添加文本',
        shortcut: 'T',
        onSelect,
      },
      { type: 'separator', key: 'separator' },
      {
        type: 'item',
        key: 'delete',
        label: '删除卡片',
        destructive: true,
        onSelect: vi.fn(),
      },
    ]

    render(
      <CanvasContextMenu
        open
        anchor={{ x: 120, y: 80 }}
        label="画布菜单"
        entries={entries}
        onOpenChange={onOpenChange}
      />,
    )

    const item = await screen.findByTestId('production-context-add-text')
    expect(item).toHaveTextContent('添加文本')
    expect(item).toHaveTextContent('T')
    expect(screen.getByTestId('production-context-delete')).toHaveTextContent('删除卡片')

    fireEvent.click(item)
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  test('无锚点时不渲染菜单', () => {
    render(
      <CanvasContextMenu
        open
        anchor={null}
        label="画布菜单"
        entries={[]}
        onOpenChange={() => {}}
      />,
    )
    expect(screen.queryByTestId('production-context-menu')).not.toBeInTheDocument()
  })
})
