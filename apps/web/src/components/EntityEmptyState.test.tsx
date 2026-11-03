import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { EntityEmptyState } from './EntityEmptyState.js'

describe('EntityEmptyState', () => {
  it('点击新建按钮时触发创建操作', () => {
    const onAction = vi.fn()
    render(
      <EntityEmptyState
        kind="character"
        title="角色，从这里登场"
        description="创建角色，记录形象与人物小传。"
        actionLabel="新建角色"
        onAction={onAction}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '新建角色' }))

    expect(onAction).toHaveBeenCalledOnce()
  })

  it('装饰插画不进入无障碍树，未提供操作时也不渲染空按钮', () => {
    const { container } = render(
      <EntityEmptyState
        kind="location"
        title="《第一集》暂无场地"
        description="试试切换其他剧集。"
      />,
    )

    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
