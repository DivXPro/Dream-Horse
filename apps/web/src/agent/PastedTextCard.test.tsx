import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { initI18n } from '../i18n/index.js'
import { PastedTextCard } from './PastedTextCard.js'

afterEach(cleanup)
beforeEach(async () => {
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

describe('PastedTextCard', () => {
  test('shows a text preview action and reports expand and remove separately', () => {
    const onShow = vi.fn()
    const onRemove = vi.fn()
    render(<PastedTextCard data={{ name: '外. 城郊河滩 - 日 天', text: '完整原文' }} onShow={onShow} onRemove={onRemove} />)
    expect(screen.queryByText('TXT')).toBeNull()
    expect(screen.queryByText(/KB/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '在文本框中显示' }))
    expect(onShow).toHaveBeenCalledTimes(1)
    expect(onRemove).not.toHaveBeenCalled()
    const remove = screen.getByRole('button', { name: '移除 外. 城郊河滩 - 日 天' })
    expect(remove).toHaveClass(
      'absolute',
      'right-[5px]',
      'top-[5px]',
      '-translate-y-1/2',
      'translate-x-1/2',
      'opacity-0',
      'group-hover/pasted:opacity-100',
    )
    fireEvent.click(remove)
    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(onShow).toHaveBeenCalledTimes(1)
  })
})
