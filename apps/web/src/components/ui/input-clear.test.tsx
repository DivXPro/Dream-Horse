import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { InputClear } from './input-clear.js'

function Harness() {
  const [value, setValue] = useState('主角 小屋')
  return (
    <InputClear
      value={value}
      onChange={setValue}
      aria-label="搜索角色"
      placeholder="搜索角色…"
      data-testid="search-input"
    />
  )
}

describe('InputClear', () => {
  it('带装饰搜索图标,文字与假占位层为图标预留内边距', () => {
    render(<Harness />)
    const input = screen.getByTestId('search-input')
    const wrap = input.closest('.t-clear')!
    expect(wrap).toHaveClass('ps-9')
    expect(wrap).toHaveClass('rounded-full', 'border-border/50', 'bg-muted/45')
    expect(wrap).toHaveClass('focus-within:border-foreground/15')
    expect(wrap).not.toHaveClass('focus-within:border-ring')
    expect(wrap.querySelector('.t-clear-search')).not.toBeNull()
    expect(wrap.querySelector('.t-clear-search')).toHaveAttribute('aria-hidden', 'true')
  })

  it('有值时挂 has-value、镜像层渲染文字并显示清空按钮', () => {
    render(<Harness />)
    const wrap = screen.getByTestId('search-input').closest('.t-clear')
    expect(wrap).toHaveClass('has-value')
    expect(wrap?.querySelector('.t-clear-mirror')).toHaveTextContent('主角 小屋')
    expect(screen.getByRole('button', { name: '清空' })).toBeInTheDocument()
  })

  it('底层 input 不再自带 placeholder(由假占位层渲染,避免双影)', () => {
    render(<Harness />)
    const input = screen.getByTestId('search-input')
    expect(input).not.toHaveAttribute('placeholder')
    const wrap = input.closest('.t-clear')
    expect(wrap?.querySelector('.t-clear-placeholder')).toHaveTextContent('搜索角色…')
  })

  it('点击清空:镜像层接过旧值做飞出动画,input 值立即清空', () => {
    render(<Harness />)
    const input = screen.getByTestId('search-input')
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    // 受控值立即清空;飞出/落回是逐帧动画,这里只断言状态机与镜像内容。
    expect(input).toHaveValue('')
    const wrap = input.closest('.t-clear')
    expect(wrap).not.toHaveClass('has-value')
    expect(wrap).toHaveClass('is-clearing')
    expect(wrap?.querySelector('.t-clear-mirror')).toHaveTextContent('主角 小屋')
  })

  it('继续输入可中断清空过程并恢复正常渲染', () => {
    render(<Harness />)
    const input = screen.getByTestId('search-input')
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    fireEvent.change(input, { target: { value: '新词' } })
    const wrap = input.closest('.t-clear')
    expect(wrap).toHaveClass('has-value')
    expect(wrap?.querySelector('.t-clear-mirror')).toHaveTextContent('新词')
  })

  it('无值时不挂 has-value,点击清空按钮也不触发 onChange', () => {
    const onChange = vi.fn()
    render(
      <InputClear value="" onChange={onChange} aria-label="搜索道具" placeholder="搜索道具…" />,
    )
    const wrap = screen.getByLabelText('搜索道具').closest('.t-clear')
    expect(wrap).not.toHaveClass('has-value')
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    expect(onChange).not.toHaveBeenCalled()
  })
})
