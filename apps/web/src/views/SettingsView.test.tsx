import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { MASKED_KEY, SettingsView } from './SettingsView.js'
import type { ProviderSettingsResponse } from '../settings/api.js'
import { getI18n, initI18n } from '../i18n/index.js'

function fixture(overrides: Partial<ProviderSettingsResponse['modules']['agentLlm']['providers'][number]> = {}): ProviderSettingsResponse {
  return {
    warnings: [],
    modules: {
      agentLlm: {
        defaultProvider: 'deepseek',
        publicBaseUrl: null,
        providers: [
          {
            id: 'deepseek',
            label: 'DeepSeek',
            envKey: 'DEEPSEEK_API_KEY',
            envKeyAliases: [],
            hasKey: true,
            keySource: 'env',
            enabled: true,
            effectiveEnabled: true,
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-flash',
            defaultBaseUrl: 'https://api.deepseek.com/v1',
            defaultModel: 'deepseek-flash',
            ...overrides,
          },
          {
            id: 'openai',
            label: 'OpenAI',
            envKey: 'OPENAI_API_KEY',
            envKeyAliases: [],
            hasKey: false,
            keySource: 'none',
            enabled: true,
            effectiveEnabled: false,
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-5',
            defaultBaseUrl: 'https://api.openai.com/v1',
            defaultModel: 'gpt-5',
          },
        ],
      },
      imageGen: {
        defaultProvider: 'openai',
        publicBaseUrl: null,
        providers: [
          {
            id: 'openai',
            label: 'OpenAI',
            envKey: 'OPENAI_API_KEY',
            envKeyAliases: [],
            hasKey: true,
            keySource: 'settings',
            enabled: true,
            effectiveEnabled: true,
            baseUrl: 'https://api.openai.com',
            model: 'gpt-image-2',
            defaultBaseUrl: 'https://api.openai.com',
            defaultModel: 'gpt-image-2',
          },
        ],
      },
      videoGen: {
        defaultProvider: null,
        publicBaseUrl: null,
        providers: [
          {
            id: 'seedance',
            label: 'Seedance 2.5',
            envKey: 'ARK_API_KEY',
            envKeyAliases: [],
            hasKey: false,
            keySource: 'none',
            enabled: true,
            effectiveEnabled: false,
            baseUrl: 'https://ark.cn-beijing.volces.com',
            model: 'doubao-seedance-2-5-260628',
            defaultBaseUrl: 'https://ark.cn-beijing.volces.com',
            defaultModel: 'doubao-seedance-2-5-260628',
          },
        ],
      },
    },
  }
}

const APP_INFO = { version: '1.2.3', runtime: 'desktop' as const }

function mockFetch(
  initial: ProviderSettingsResponse,
  appInfo: { version: string; runtime: 'desktop' | 'web' } = APP_INFO,
) {
  let current = initial
  const puts: unknown[] = []
  const fetchFn = vi.fn(async (url: unknown, init?: RequestInit) => {
    if (String(url).endsWith('/app-info')) {
      return new Response(JSON.stringify(appInfo), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if ((init?.method ?? 'GET') === 'PUT') {
      const body = JSON.parse(String(init?.body))
      puts.push(body)
      current = {
        ...current,
        modules: {
          ...current.modules,
          agentLlm: {
            ...current.modules.agentLlm,
            providers: current.modules.agentLlm.providers.map((provider) =>
              provider.id === 'deepseek' && body.agentLlm?.providers?.deepseek?.apiKey
                ? { ...provider, hasKey: true, keySource: 'settings' as const, effectiveEnabled: true }
                : provider,
            ),
          },
          imageGen: {
            ...current.modules.imageGen,
            ...(body.imageGen?.publicBaseUrl !== undefined
              ? { publicBaseUrl: body.imageGen.publicBaseUrl }
              : {}),
          },
        },
      }
      return new Response(JSON.stringify(current), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify(current), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchFn)
  return { puts, fetchFn }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SettingsView', () => {
  beforeEach(async () => {
    localStorage.clear()
    // 固定 zh-CN(设置页文案已迁入语言包,断言基于 zh 原文)。
    localStorage.setItem('dreamloom-language', 'zh-CN')
    await initI18n()
  })

  test('renders env-backed providers without exposing the key', async () => {
    mockFetch(fixture())
    render(<SettingsView />)
    const card = await screen.findByTestId('settings-provider-deepseek')
    const input = within(card).getByLabelText('DeepSeek API Key')
    expect(input).toHaveValue(MASKED_KEY)
    expect(input).toHaveAttribute('type', 'password')
    expect(screen.queryByDisplayValue('env-deepseek-key')).not.toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '已保存的 Key 无法回显' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '保存' })).not.toBeInTheDocument()
  })

  test('detects Magpie and saves a routing group picked from its catalog', async () => {
    const initial = fixture()
    initial.modules.agentLlm.providers.push({
      id: 'magpie',
      label: 'Magpie',
      envKey: 'MAGPIE_API_KEY',
      envKeyAliases: [],
      hasKey: false,
      keySource: 'none',
      enabled: true,
      effectiveEnabled: false,
      baseUrl: 'http://127.0.0.1:3425/v1',
      defaultBaseUrl: 'http://127.0.0.1:3425/v1',
      model: 'group/deepseek-flash',
      defaultModel: 'group/deepseek-flash',
    })
    const { puts, fetchFn } = mockFetch(initial)
    const settingsFetch = fetchFn.getMockImplementation()!
    fetchFn.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/magpie/catalog')) {
        return Response.json({ status: 'ready', models: [
          { id: 'group/backup', name: 'group/backup' },
          { id: 'deepseek/deepseek-flash', name: 'deepseek/deepseek-flash' },
        ] })
      }
      return settingsFetch(url, init)
    })
    render(<SettingsView />)

    const card = await screen.findByTestId('settings-provider-magpie')
    expect(await within(card).findByText('已检测到 Magpie 网关')).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('combobox', { name: '选择 Magpie 模型或路由组' }))
    expect(await screen.findByRole('option', { name: 'deepseek/deepseek-flash' })).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('option', { name: 'group/backup' }))
    await waitFor(() => expect(puts[0]).toMatchObject({
      agentLlm: { providers: { magpie: { model: 'group/backup' } } },
    }))
  })

  test('shows local Magpie as enabled without an API key', async () => {
    const initial = fixture()
    initial.modules.agentLlm.providers.push({
      id: 'magpie',
      label: 'Magpie',
      envKey: 'MAGPIE_API_KEY',
      envKeyAliases: [],
      hasKey: false,
      keySource: 'none',
      enabled: true,
      effectiveEnabled: true,
      authOptional: true,
      baseUrl: 'http://127.0.0.1:3425/v1',
      defaultBaseUrl: 'http://127.0.0.1:3425/v1',
      model: 'group/deepseek-flash',
      defaultModel: 'group/deepseek-flash',
    })
    mockFetch(initial)
    render(<SettingsView />)

    const card = await screen.findByTestId('settings-provider-magpie')
    expect(within(card).getByText('已启用')).toBeInTheDocument()
    expect(within(card).getByLabelText('Magpie API Key')).toHaveAttribute(
      'placeholder',
      '本机 Magpie 不需要 API Key，跨主机连接时填写网关密钥',
    )
  })

  test('toggles API key visibility', async () => {
    mockFetch(fixture())
    render(<SettingsView />)
    const card = await screen.findByTestId('settings-provider-deepseek')
    const input = within(card).getByLabelText('DeepSeek API Key')
    expect(input).toHaveValue(MASKED_KEY)
    expect(input).toHaveAttribute('type', 'password')
    fireEvent.change(input, { target: { value: 'sk-visible-key' } })
    expect(input).toHaveValue('sk-visible-key')

    fireEvent.click(within(card).getByRole('button', { name: '显示 DeepSeek API Key' }))
    expect(input).toHaveAttribute('type', 'text')
    expect(input).toHaveValue('sk-visible-key')

    fireEvent.click(within(card).getByRole('button', { name: '隐藏 DeepSeek API Key' }))
    expect(input).toHaveAttribute('type', 'password')
  })

  test('saves an API key override and refreshes the source badge', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    const card = await screen.findByTestId('settings-provider-deepseek')
    const input = within(card).getByLabelText('DeepSeek API Key')
    fireEvent.change(input, { target: { value: 'sk-new-key' } })

    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 2500 })
    expect(puts[0]).toMatchObject({
      agentLlm: { providers: { deepseek: { apiKey: 'sk-new-key' } } },
    })
    // The typed key stays in the field so the eye toggle can reveal it.
    expect(input).toHaveValue('sk-new-key')
  })

  test('shows the app version and runtime in the about section', async () => {
    mockFetch(fixture())
    render(<SettingsView />)
    const about = await screen.findByTestId('settings-about')
    expect(within(about).getByText('1.2.3')).toBeInTheDocument()
    expect(within(about).getByText('桌面版')).toBeInTheDocument()
  })

  test('labels a 0.0.0 build as a development build', async () => {
    mockFetch(fixture(), { version: '0.0.0', runtime: 'web' as const })
    render(<SettingsView />)
    const about = await screen.findByTestId('settings-about')
    expect(within(about).getByText('0.0.0')).toBeInTheDocument()
    expect(within(about).getByText('开发版')).toBeInTheDocument()
    expect(within(about).getByText('网页版')).toBeInTheDocument()
  })

  test('does not auto-save in a loop when the server normalizes a trailing slash', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    const card = await screen.findByTestId('settings-provider-deepseek')
    const input = within(card).getByDisplayValue('https://api.deepseek.com/v1')
    fireEvent.change(input, { target: { value: 'https://api.deepseek.com/v1/' } })

    await new Promise((resolve) => setTimeout(resolve, 800))
    expect(puts).toHaveLength(0)
  })

  test('clears a saved key by deleting the whole value, no clear button', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    const card = await screen.findByTestId('settings-provider-deepseek')
    const input = within(card).getByLabelText('DeepSeek API Key')
    expect(within(card).queryByRole('button', { name: '清除' })).not.toBeInTheDocument()

    fireEvent.change(input, { target: { value: '' } })
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 2500 })
    expect(puts[0]).toMatchObject({
      agentLlm: { providers: { deepseek: { apiKey: null } } },
    })
    expect(input).toHaveValue('')
  })

  test('sends enabled=false when a provider is toggled off', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    const toggle = await screen.findByLabelText('启用 DeepSeek')
    fireEvent.click(toggle)

    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 2500 })
    expect(puts[0]).toMatchObject({
      agentLlm: { providers: { deepseek: { enabled: false } } },
    })
  })

  // 模块标签/描述走语言包(设置页自己就带语言开关,必须即时切换);服务商名是
  // 品牌名、从 payload 来且不带中文括号注。两者合起来保证英文页无中文残留。
  test('renders module copy from the locale and brand-only provider labels', async () => {
    mockFetch(fixture())
    render(<SettingsView />)

    fireEvent.click(await screen.findByRole('tab', { name: '视频生成' }))
    expect(await screen.findByText('Seedance 2.5')).toBeInTheDocument()
    expect(
      screen.getByText('分镜视频、多关键帧和参考素材生成使用的服务。'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Seedance 2.5（火山方舟）')).not.toBeInTheDocument()

    // 就地切语言:标签、模块描述一起变英文,无需重新拉取 payload。
    await act(async () => {
      await getI18n().changeLanguage('en')
    })
    expect(screen.getByRole('tab', { name: 'Video Generation' })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Service used to generate storyboard video, multi-keyframe shots, and reference-driven footage.',
      ),
    ).toBeInTheDocument()
  })

  test('renders a module with no default provider', async () => {
    mockFetch(fixture())
    render(<SettingsView />)
    fireEvent.click(await screen.findByRole('tab', { name: '视频生成' }))
    expect(await screen.findByTestId('settings-provider-seedance')).toBeInTheDocument()
    expect(screen.getByText('未选择')).toBeInTheDocument()
  })

  test('saves the image public base URL', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    fireEvent.click(await screen.findByRole('tab', { name: '图片生成' }))
    const input = await screen.findByPlaceholderText('https://your-domain.example')
    fireEvent.change(input, { target: { value: 'https://assets.example.com' } })

    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 2500 })
    expect(puts[0]).toMatchObject({ imageGen: { publicBaseUrl: 'https://assets.example.com' } })
  })
})
