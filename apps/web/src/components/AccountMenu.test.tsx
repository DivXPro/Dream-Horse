import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ThemeProvider } from 'next-themes'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { AccountMenu } from './AccountMenu.js'
import { LOCAL_ACCOUNT, type AccountInfo } from '../account/api.js'
import { initI18n } from '../i18n/index.js'

function mockAccount(account: AccountInfo) {
  const fetchFn = vi.fn(async (url: unknown, init?: RequestInit) => {
    if (String(url).endsWith('/account/sign-out')) {
      return new Response(null, { status: 204 })
    }
    expect(String(url)).toContain('/api/account')
    return new Response(JSON.stringify(account), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fetchFn)
  return fetchFn
}

function renderMenu(onOpenSettings = vi.fn()) {
  render(
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <AccountMenu onOpenSettings={onOpenSettings} />
    </ThemeProvider>,
  )
  return onOpenSettings
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('AccountMenu', () => {
  beforeEach(async () => {
    window.localStorage.clear()
    // 固定 zh-CN:本地用户/套餐文案来自 account.localUser / account.localPlan。
    window.localStorage.setItem('dreamloom-language', 'zh-CN')
    await initI18n()
  })

  test('shows the local user/plan and opens settings from the menu', async () => {
    mockAccount(LOCAL_ACCOUNT)
    const onOpenSettings = renderMenu()
    fireEvent.click(screen.getByTestId('account-menu-trigger'))

    expect(await screen.findByText('本地用户')).toBeInTheDocument()
    expect(screen.getAllByText('本地版').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('menuitem', { name: /设置/ }))
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  test('keeps cloud-only actions disabled in local mode', async () => {
    mockAccount(LOCAL_ACCOUNT)
    renderMenu()
    fireEvent.click(screen.getByTestId('account-menu-trigger'))

    const usage = await screen.findByRole('menuitem', { name: /剩余用量/ })
    const signOut = screen.getByRole('menuitem', { name: /退出登录/ })
    expect(usage).toHaveAttribute('aria-disabled', 'true')
    expect(signOut).toHaveAttribute('aria-disabled', 'true')
  })

  test('uses plan capabilities for billing and sign-out in cloud mode', async () => {
    const cloud: AccountInfo = {
      ...LOCAL_ACCOUNT,
      mode: 'cloud',
      authenticated: true,
      user: { id: 'u1', name: 'Hu Hui', avatarUrl: null },
      plan: { id: 'plus', label: 'Plus', status: 'active' },
      features: { billing: true, signOut: true, managePlan: true },
      billingUrl: 'https://billing.example.test',
      usage: { label: '剩余用量', detail: '82%' },
    }
    const fetchFn = mockAccount(cloud)
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    renderMenu()
    fireEvent.click(screen.getByTestId('account-menu-trigger'))

    expect(await screen.findByText('Hu Hui')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: /剩余用量/ }))
    expect(open).toHaveBeenCalledWith('https://billing.example.test', '_blank', 'noopener,noreferrer')

    fireEvent.click(screen.getByTestId('account-menu-trigger'))
    fireEvent.click(await screen.findByRole('menuitem', { name: /退出登录/ }))
    await waitFor(() => expect(fetchFn.mock.calls.some(([url]) => String(url).endsWith('/account/sign-out'))).toBe(true))
  })
})
