import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { getI18n, initI18n } from './index.js'
import { LanguageToggle } from './LanguageToggle.js'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('LanguageToggle', () => {
  beforeEach(async () => {
    window.localStorage.clear()
    await initI18n()
  })

  test('选择 English → 语言切到 en 且写入 localStorage', async () => {
    render(<LanguageToggle />)
    fireEvent.click(screen.getByTestId('language-toggle'))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'English' }))

    await waitFor(() => expect(getI18n().language).toBe('en'))
    expect(window.localStorage.getItem('dreamloom-language')).toBe('en')
  })

  test('切换后 trigger 反应新文案', async () => {
    render(<LanguageToggle />)
    fireEvent.click(screen.getByTestId('language-toggle'))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'English' }))
    await waitFor(() => expect(getI18n().language).toBe('en'))

    // 菜单已关(closeOnClick);再打开应回显当前语言为选中项。
    fireEvent.click(screen.getByTestId('language-toggle'))
    const item = await screen.findByRole('menuitemradio', { name: 'English' })
    expect(item).toHaveAttribute('aria-checked', 'true')
  })
})
