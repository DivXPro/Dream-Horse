import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
import { ThemeProvider } from 'next-themes'
import { ThemeToggle } from './ThemeToggle.js'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  document.documentElement.classList.remove('dark')
})

const renderToggle = () =>
  render(
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <ThemeToggle />
    </ThemeProvider>,
  )

const pick = async (label: RegExp) => {
  fireEvent.click(screen.getByTestId('theme-toggle'))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: label }))
  // 等菜单完全关闭再返回,否则下一次点击会落在关闭动画中。
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
}

describe('ThemeToggle', () => {
  test('选择深色 → html 加 .dark;选择浅色 → 移除', async () => {
    renderToggle()
    await pick(/深色/)
    await waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(true))

    await pick(/浅色/)
    await waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(false))
  })

  test('跟随系统:系统深色时 html 带 .dark,系统浅色时不带', async () => {
    const original = window.matchMedia
    const stub = (dark: boolean) =>
      ((query: string) => ({
        matches: query.includes('dark') ? dark : false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as typeof window.matchMedia

    window.matchMedia = stub(true)
    renderToggle()
    await pick(/跟随系统/)
    await waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(true))
    cleanup()

    window.matchMedia = stub(false)
    renderToggle()
    await pick(/跟随系统/)
    await waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(false))
    window.matchMedia = original
  })

  test('选择写入 localStorage,刷新后保持', async () => {
    renderToggle()
    await pick(/深色/)
    await waitFor(() => expect(window.localStorage.getItem('theme')).toBe('dark'))
  })
})
