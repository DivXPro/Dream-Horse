import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ThemeProvider } from 'next-themes'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { AccountMenu } from './AccountMenu.js'
import { LOCAL_ACCOUNT, type AccountInfo } from '../account/api.js'
import { getI18n, initI18n } from '../i18n/index.js'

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
    mockAccount({ ...LOCAL_ACCOUNT, user: { ...LOCAL_ACCOUNT.user, name: '本地用户' } })
    const onOpenSettings = renderMenu()
    const trigger = screen.getByTestId('account-menu-trigger')
    expect(trigger.querySelector('svg')).toBeInTheDocument()
    fireEvent.click(trigger)

    const userName = await screen.findByText('本地用户')
    const label = userName.closest('[data-slot="dropdown-menu-label"]')
    expect(label?.querySelector('svg')).toBeInTheDocument()
    expect(screen.queryByText('本')).not.toBeInTheDocument()
    expect(screen.getAllByText('本地版').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('menuitem', { name: /设置/ }))
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  // 语言开关在左下角账户菜单里(设置在设置页之外也能用);每个选项用该语言自己
  // 的文字显示 — 英文界面下也要能认出「简体中文」。
  test('switches language from the account menu, labelling each option in its own script', async () => {
    mockAccount(LOCAL_ACCOUNT)
    renderMenu()
    fireEvent.click(screen.getByTestId('account-menu-trigger'))

    const sub = await screen.findByRole('menuitem', { name: /语言/ })
    fireEvent.pointerEnter(sub)
    fireEvent.click(sub)
    const zhItem = await screen.findByRole('menuitemradio', { name: '简体中文' })
    expect(zhItem).toHaveAttribute('aria-checked', 'true')
    // 名称前带对应的国旗;国旗装饰性(aria-hidden),不进可读名。
    expect(zhItem).toHaveTextContent('🇨🇳')
    const enItem = screen.getByRole('menuitemradio', { name: 'English' })
    expect(enItem).toHaveAttribute('aria-checked', 'false')
    expect(enItem).toHaveTextContent('🇬🇧')
    expect(screen.getByRole('menuitemradio', { name: '日本語' })).toHaveTextContent('🇯🇵')
    expect(screen.getByRole('menuitemradio', { name: 'Русский' })).toHaveTextContent('🇷🇺')
    expect(screen.getByRole('menuitemradio', { name: 'Français' })).toHaveTextContent('🇫🇷')
    expect(screen.getByRole('menuitemradio', { name: 'Español' })).toHaveTextContent('🇪🇸')
    expect(screen.getByRole('menuitemradio', { name: 'Português' })).toHaveTextContent('🇧🇷')
    expect(screen.getByRole('menuitemradio', { name: '한국어' })).toHaveTextContent('🇰🇷')

    fireEvent.click(screen.getByRole('menuitemradio', { name: 'English' }))
    await waitFor(() => expect(getI18n().language).toBe('en'))
    expect(window.localStorage.getItem('dreamloom-language')).toBe('en')

    // 切到英文后重开菜单:菜单文案变英文,语言选项仍是各自的语言文字。
    fireEvent.click(screen.getByTestId('account-menu-trigger'))
    const enSub = await screen.findByRole('menuitem', { name: /Language/i })
    fireEvent.pointerEnter(enSub)
    fireEvent.click(enSub)
    expect(await screen.findByRole('menuitemradio', { name: '简体中文' })).toBeInTheDocument()
    expect(screen.getByRole('menuitemradio', { name: 'English' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(screen.getByRole('menuitemradio', { name: '日本語' })).toBeInTheDocument()
  })

  test.each([
    ['Français', 'fr', 'Langue'],
    ['Español', 'es', 'Idioma'],
    ['Português', 'pt', 'Idioma'],
    ['한국어', 'ko', '언어'],
  ])('switches to %s and remembers the selection', async (name, locale, languageLabel) => {
    mockAccount(LOCAL_ACCOUNT)
    renderMenu()
    fireEvent.click(screen.getByTestId('account-menu-trigger'))
    const submenu = await screen.findByRole('menuitem', { name: '语言' })
    fireEvent.pointerEnter(submenu)
    fireEvent.click(submenu)

    fireEvent.click(await screen.findByRole('menuitemradio', { name }))
    await waitFor(() => expect(document.documentElement.lang).toBe(locale))
    expect(window.localStorage.getItem('dreamloom-language')).toBe(locale)

    fireEvent.click(screen.getByTestId('account-menu-trigger'))
    expect(await screen.findByRole('menuitem', { name: languageLabel })).toBeInTheDocument()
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
