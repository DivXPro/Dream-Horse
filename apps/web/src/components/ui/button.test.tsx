import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from './button.js'

const iconSizes = ['icon', 'icon-xs', 'icon-sm', 'icon-lg', 'icon-xl'] as const

describe('图标按钮', () => {
  it.each(iconSizes)('%s 默认淡色透明，hover 才显示底色并加深图标', (size) => {
    render(<Button variant="outline" size={size} aria-label="图标操作" />)
    const button = screen.getByRole('button', { name: '图标操作' })

    expect(button).toHaveClass(
      'border-transparent',
      'bg-transparent',
      'text-muted-foreground',
      'hover:bg-muted',
      'hover:text-foreground',
      'dark:bg-transparent',
    )
    expect(button).not.toHaveClass('border-border', 'bg-background')
  })

  it('展开状态仍保持淡色透明，只有 hover 才加强', () => {
    render(<Button variant="ghost" size="icon-sm" aria-label="展开操作" aria-expanded="true" />)
    const button = screen.getByRole('button', { name: '展开操作' })

    expect(button).toHaveClass(
      'aria-expanded:bg-transparent',
      'aria-expanded:text-muted-foreground',
      'aria-expanded:hover:bg-muted',
      'aria-expanded:hover:text-foreground',
    )
  })
})

describe('重点色按钮', () => {
  it.each(['default', ...iconSizes] as const)('%s 在可用时应用重点色', (size) => {
    render(<Button variant="accent" size={size} aria-label="主操作" />)
    const button = screen.getByRole('button', { name: '主操作' })

    expect(button).toHaveClass('enabled:bg-accent-action', 'enabled:text-accent-on-action')
    expect(button).not.toHaveClass('dark:bg-transparent', 'dark:hover:bg-muted/50')
  })
})
