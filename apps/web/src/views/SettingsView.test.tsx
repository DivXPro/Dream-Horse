import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { SettingsView } from './SettingsView.js'
import { MASKED_KEY } from '../settings/provider-draft.js'
import type { ProviderSettingsInput, ProviderSettingsResponse, ProviderSettingsView } from '../settings/api.js'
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
            added: true,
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
            added: false,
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
            added: true,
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
            added: true,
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

function openModelSettings() {
  fireEvent.click(screen.getByRole('button', { name: '供应商' }))
}

async function openProvider(id: string, name: string) {
  openModelSettings()
  fireEvent.click(await screen.findByTestId(`settings-provider-${id}`))
  return screen.findByRole('dialog', { name })
}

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
      const body = JSON.parse(String(init?.body)) as ProviderSettingsInput
      puts.push(body)
      const agentLlm = current.modules.agentLlm
      const agentProviders = agentLlm.providers.flatMap((provider): ProviderSettingsView[] => {
        const override = body.agentLlm?.providers?.[provider.id]
        if (!override) return [provider]
        if (override.added === false && provider.protocol) return []
        if (override.added === false) return [{
          ...provider,
          added: false,
          enabled: true,
          hasKey: false,
          keySource: 'none' as const,
          effectiveEnabled: false,
          baseUrl: provider.defaultBaseUrl,
          model: provider.defaultModel,
        }]
        return [{
          ...provider,
          ...(override.added ? { added: true } : {}),
          ...(override.apiKey ? { hasKey: true, keySource: 'settings' as const, effectiveEnabled: true } : {}),
          ...(override.label ? { label: override.label } : {}),
          ...(override.baseUrl ? { baseUrl: override.baseUrl } : {}),
          ...(override.model ? { model: override.model } : {}),
        }]
      })
      for (const [id, override] of Object.entries(body.agentLlm?.providers ?? {})) {
        if (!override.protocol || !override.label || agentProviders.some((provider) => provider.id === id)) continue
        agentProviders.push({
          id,
          label: override.label,
          protocol: override.protocol,
          added: true,
          enabled: true,
          envKey: '',
          envKeyAliases: [],
          hasKey: Boolean(override.apiKey),
          keySource: override.apiKey ? 'settings' : 'none',
          effectiveEnabled: Boolean(override.apiKey),
          baseUrl: override.baseUrl ?? null,
          model: override.model ?? null,
          defaultBaseUrl: null,
          defaultModel: null,
        })
      }
      current = {
        ...current,
        modules: {
          ...current.modules,
          agentLlm: {
            ...agentLlm,
            defaultProvider: agentProviders.find(({ id, added }) => id === agentLlm.defaultProvider && added)?.id ??
              agentProviders.find(({ effectiveEnabled }) => effectiveEnabled)?.id ?? null,
            providers: agentProviders,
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
  delete document.documentElement.dataset.accentColor
})

describe('SettingsView', () => {
  beforeEach(async () => {
    localStorage.clear()
    // 固定 zh-CN(设置页文案已迁入语言包,断言基于 zh 原文)。
    localStorage.setItem('dreamloom-language', 'zh-CN')
    await initI18n()
  })

  test('creates a style with separate prompts and archives it through settings', async () => {
    const user = userEvent.setup()
    const fetchSettings = mockFetch(fixture()).fetchFn.getMockImplementation()!
    const writes: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: RequestInit) => {
      if (!String(url).includes('/art-styles')) return fetchSettings(url, init)
      if (!init?.body) return Response.json({ styles: [] })
      const body = JSON.parse(String(init.body))
      writes.push(body)
      return Response.json({
        style: { id: 'style-test', name: '水墨印画', description: '', film: '', referenceImage: null,
          imagePrompt: '湿墨边缘', videoPrompt: '墨色逐帧扩散', archived: false, ...body },
      })
    }))
    render(<SettingsView />)
    await user.click(screen.getByRole('button', { name: '美术风格' }))
    await user.click(await screen.findByRole('button', { name: '新增风格' }))
    await user.type(screen.getByRole('textbox', { name: '风格名称' }), '水墨印画')
    await user.type(screen.getByRole('textbox', { name: '生图提示词' }), '湿墨边缘')
    await user.type(screen.getByRole('textbox', { name: '生视频提示词' }), '墨色逐帧扩散')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('水墨印画')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '归档风格 水墨印画' }))
    expect(await screen.findByRole('button', { name: '恢复风格 水墨印画' })).toBeInTheDocument()
    expect(writes).toEqual([
      { name: '水墨印画', description: '', film: '', referenceImage: null, imagePrompt: '湿墨边缘', videoPrompt: '墨色逐帧扩散' },
      { archived: true },
    ])
  })

  test('opens on General and lets users change the app language there', async () => {
    const user = userEvent.setup()
    mockFetch(fixture())
    render(<SettingsView />)
    expect(screen.getByRole('heading', { name: '通用' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '外观' })).toHaveTextContent('跟随系统')
    expect(screen.queryByRole('tab', { name: 'Agent 大模型' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('combobox', { name: '语言' }))
    await user.click(await screen.findByRole('option', { name: 'English' }))
    expect(await screen.findByRole('heading', { name: 'General' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveTextContent('English')
    expect(localStorage.getItem('dreamloom-language')).toBe('en')
  })

  test('applies and remembers the accent color independently of the appearance', async () => {
    const user = userEvent.setup()
    mockFetch(fixture())
    localStorage.setItem('theme', 'dark')
    const settings = render(<SettingsView />)
    const accent = () => screen.getByRole('combobox', { name: '重点色' })

    expect(accent()).toHaveTextContent('默认')
    await user.click(accent())
    await user.click(await screen.findByRole('option', { name: '蓝色' }))
    expect(document.documentElement).toHaveAttribute('data-accent-color', 'blue')
    expect(localStorage.getItem('theme')).toBe('dark')

    settings.unmount()
    render(<SettingsView />)
    expect(accent()).toHaveTextContent('蓝色')
    await user.click(accent())
    await user.click(await screen.findByRole('option', { name: '默认' }))
    expect(document.documentElement).not.toHaveAttribute('data-accent-color')
    expect(localStorage.getItem('dreamloom-accent-color')).toBe('default')
  })

  test('shows the applied color when the browser cannot save the preference', async () => {
    const user = userEvent.setup()
    mockFetch(fixture())
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage unavailable', 'QuotaExceededError')
    })
    try {
      const settings = render(<SettingsView />)
      const accent = () => screen.getByRole('combobox', { name: '重点色' })
      await user.click(accent())
      await user.click(await screen.findByRole('option', { name: '紫色' }))

      settings.unmount()
      await act(async () => { render(<SettingsView />) })
      expect(accent()).toHaveTextContent('紫色')
    } finally {
      storage.mockRestore()
    }
  })

  test('offers one data root picker and schedules migration only after saving', async () => {
    const original = mockFetch(fixture()).fetchFn
    const directory = '/storage/original'
    let pendingDirectory: string | null = null
    vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/app-info')) return Response.json({ ...APP_INFO, dataRoot: true })
      if (url.endsWith('/data-root/pick')) return Response.json({ directory: '/storage/new data' })
      if (url.endsWith('/data-root')) {
        if (init?.method === 'PUT') {
          const next = JSON.parse(String(init.body)).directory
          pendingDirectory = next === directory ? null : next
        }
        return Response.json({ directory, pendingDirectory, migrationFailed: false, canPick: true })
      }
      return original(input, init)
    }))
    const user = userEvent.setup()
    render(<SettingsView />)

    const path = await screen.findByRole('textbox', { name: '数据根目录' })
    expect(path).toHaveValue(directory)
    await user.click(screen.getByRole('button', { name: '选择文件夹' }))
    expect(path).toHaveValue('/storage/new data')
    expect(pendingDirectory).toBeNull()
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(pendingDirectory).toBe('/storage/new data'))
    expect(await screen.findByText('将在下次启动时迁移数据。')).toBeInTheDocument()
    expect(screen.getByText('当前目录：/storage/original')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '取消迁移' }))
    await waitFor(() => expect(path).toHaveValue(directory))
    expect(pendingDirectory).toBeNull()
  })

  test('hides the directory control when the host does not advertise it', async () => {
    const { fetchFn } = mockFetch(fixture(), { version: '1.2.3', runtime: 'web' })
    render(<SettingsView />)
    fireEvent.click(screen.getByRole('button', { name: '关于' }))
    expect(await screen.findByText('1.2.3')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '通用' }))
    expect(screen.queryByRole('textbox', { name: '数据根目录' })).not.toBeInTheDocument()
    expect(fetchFn.mock.calls.some(([url]) => String(url).includes('/data-root'))).toBe(false)
  })

  test('adds a provider from the branded picker only after confirming its configuration', async () => {
    const user = userEvent.setup()
    const initial = fixture({ added: false, hasKey: false, keySource: 'none', effectiveEnabled: false })
    initial.modules.agentLlm.defaultProvider = null
    const { puts } = mockFetch(initial)
    const settings = render(<SettingsView />)
    openModelSettings()

    const add = await screen.findByRole('button', { name: '添加服务商' })
    const defaultProvider = screen.getByRole('combobox', { name: '默认服务商' })
    expect(defaultProvider).toBeDisabled()
    expect(screen.queryByTestId('settings-provider-openai')).not.toBeInTheDocument()
    expect(screen.queryByTestId('settings-provider-deepseek')).not.toBeInTheDocument()

    await user.click(add)
    const picker = await screen.findByRole('dialog', { name: '添加模型服务商' })
    const openai = within(picker).getByRole('button', { name: 'OpenAI' })
    expect(openai.querySelector('img')).toHaveAttribute('src', '/provider-icons/openai.svg')
    await user.click(openai)
    let editor = await screen.findByRole('dialog', { name: 'OpenAI' })
    await user.click(within(editor).getByRole('button', { name: '取消' }))
    expect(screen.queryByTestId('settings-provider-openai')).not.toBeInTheDocument()
    expect(puts).toEqual([])

    await user.click(add)
    await user.click(within(await screen.findByRole('dialog', { name: '添加模型服务商' })).getByRole('button', { name: 'OpenAI' }))
    editor = await screen.findByRole('dialog', { name: 'OpenAI' })
    expect(editor.querySelector('img')).toHaveAttribute('src', '/provider-icons/openai.svg')
    await user.type(within(editor).getByLabelText('OpenAI API Key'), 'new-openai-key')
    await user.click(within(editor).getByRole('button', { name: '添加服务商' }))

    expect((await screen.findByTestId('settings-provider-openai')).querySelector('img'))
      .toHaveAttribute('src', '/provider-icons/openai.svg')
    await waitFor(() => expect(defaultProvider).toHaveTextContent('OpenAI'))
    expect(defaultProvider.querySelector('img')).toHaveAttribute('src', '/provider-icons/openai.svg')
    expect(puts).toEqual([{ agentLlm: { providers: { openai: { added: true, apiKey: 'new-openai-key' } } } }])

    await user.click(add)
    const reopened = await screen.findByRole('dialog', { name: '添加模型服务商' })
    expect(within(reopened).getByRole('button', { name: 'DeepSeek' })).toBeInTheDocument()
    expect(within(reopened).queryByRole('button', { name: 'OpenAI' })).not.toBeInTheDocument()

    settings.unmount()
    render(<SettingsView />)
    openModelSettings()
    expect(await screen.findByTestId('settings-provider-openai')).toBeInTheDocument()
    expect(screen.queryByTestId('settings-provider-deepseek')).not.toBeInTheDocument()
  })

  test('adds both kinds of custom providers and edits a saved provider without replacing its key', async () => {
    const user = userEvent.setup()
    const { puts } = mockFetch(fixture())
    const settings = render(<SettingsView />)
    openModelSettings()

    const cases = [
      { option: 'OpenAI 兼容', protocol: 'openai', label: 'Lab Gateway', baseUrl: 'https://llm.example/v1', apiKey: 'openai-fixture', model: 'custom-gpt' },
      { option: 'Anthropic 兼容', protocol: 'anthropic', label: 'Lab Messages', baseUrl: 'https://claude.example', apiKey: 'anthropic-fixture', model: 'custom-claude' },
    ]
    for (const [index, { option, ...config }] of cases.entries()) {
      await user.click(await screen.findByRole('button', { name: '添加服务商' }))
      const picker = await screen.findByRole('dialog', { name: '添加模型服务商' })
      await user.click(within(picker).getByRole('button', { name: option }))
      const editor = await screen.findByRole('dialog', { name: option })
      const add = within(editor).getByRole('button', { name: '添加服务商' })
      expect(add).toBeDisabled()
      fireEvent.change(within(editor).getByLabelText('服务商名称'), { target: { value: config.label } })
      fireEvent.change(within(editor).getByLabelText('Base URL'), { target: { value: config.baseUrl } })
      fireEvent.change(within(editor).getByLabelText(`${option} API Key`), { target: { value: config.apiKey } })
      fireEvent.change(within(editor).getByLabelText('模型'), { target: { value: config.model } })
      await user.click(add)
      await waitFor(() => expect(puts).toHaveLength(index + 1))
      const saved = (puts[index] as ProviderSettingsInput).agentLlm!.providers!
      expect(Object.keys(saved)).toEqual([expect.stringMatching(/^custom-[0-9a-f-]{36}$/)])
      expect(Object.values(saved)).toEqual([{ added: true, ...config }])
      expect(await screen.findByRole('button', { name: config.label })).toBeInTheDocument()
    }

    settings.unmount()
    render(<SettingsView />)
    openModelSettings()
    await user.click(await screen.findByRole('button', { name: 'Lab Gateway' }))
    const editor = await screen.findByRole('dialog', { name: 'Lab Gateway' })
    expect(within(editor).getByLabelText('Lab Gateway API Key')).toHaveValue(MASKED_KEY)
    fireEvent.change(within(editor).getByLabelText('服务商名称'), { target: { value: 'Renamed Gateway' } })
    await user.click(within(editor).getByRole('button', { name: '完成' }))
    const openaiId = Object.keys((puts[0] as ProviderSettingsInput).agentLlm!.providers!)[0]!
    await waitFor(() => expect(puts[2]).toEqual({ agentLlm: { providers: { [openaiId]: { label: 'Renamed Gateway' } } } }))
    expect(await screen.findByRole('button', { name: 'Renamed Gateway' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lab Messages' })).toBeInTheDocument()
  })

  test('probes a custom provider draft, selects a discovered model and still accepts a manual ID', async () => {
    const user = userEvent.setup()
    const { fetchFn, puts } = mockFetch(fixture())
    const settingsFetch = fetchFn.getMockImplementation()!
    const requests: unknown[] = []
    fetchFn.mockImplementation(async (url, init) => {
      if (!String(url).endsWith('/custom/probe')) return settingsFetch(url, init)
      const body = JSON.parse(String(init?.body))
      requests.push(body)
      if (body.action === 'test') return Response.json({ status: 'ready', model: 'alpha' })
      return Response.json({ status: 'ready', models: [{ id: 'alpha', name: 'Alpha' }, { id: 'beta', name: 'Beta' }] })
    })
    render(<SettingsView />)
    openModelSettings()
    await user.click(await screen.findByRole('button', { name: '添加服务商' }))
    await user.click(within(await screen.findByRole('dialog', { name: '添加模型服务商' })).getByRole('button', { name: 'OpenAI 兼容' }))
    const editor = await screen.findByRole('dialog', { name: 'OpenAI 兼容' })
    const testConnection = within(editor).getByRole('button', { name: '测试连接' })
    const fetchModels = within(editor).getByRole('button', { name: '获取模型列表' })
    const model = within(editor).getByLabelText('模型')
    expect(testConnection).toBeDisabled()
    expect(fetchModels).toBeDisabled()
    fireEvent.change(within(editor).getByLabelText('Base URL'), { target: { value: 'https://relay.example/v1' } })
    fireEvent.change(within(editor).getByLabelText('OpenAI 兼容 API Key'), { target: { value: 'draft-key' } })

    await user.click(testConnection)
    expect(await within(editor).findByText(/连接成功.*alpha/)).toBeInTheDocument()
    expect(model).toHaveValue('')
    await user.click(fetchModels)
    const pick = await within(editor).findByRole('combobox', { name: '从列表选择模型' })
    await user.click(pick)
    await user.click(await screen.findByRole('option', { name: /Beta/ }))
    expect(model).toHaveValue('beta')
    fireEvent.change(model, { target: { value: 'manual-model' } })
    expect(model).toHaveValue('manual-model')
    expect(requests).toEqual([
      { action: 'test', protocol: 'openai', baseUrl: 'https://relay.example/v1', apiKey: 'draft-key' },
      { action: 'models', protocol: 'openai', baseUrl: 'https://relay.example/v1', apiKey: 'draft-key' },
    ])
    expect(puts).toEqual([])
  })

  test('selects a live model for the built-in Kimi Code provider using its configured key', async () => {
    const user = userEvent.setup()
    const initial = fixture()
    initial.modules.agentLlm.providers.push({
      id: 'kimi', label: 'Kimi Code', envKey: 'KIMI_API_KEY', envKeyAliases: ['KIMI_CODE_API_KEY'],
      added: true, enabled: true, effectiveEnabled: true, hasKey: true, keySource: 'env', modelCatalog: true,
      baseUrl: 'https://api.kimi.com/coding', model: 'k3.1-pro', defaultBaseUrl: 'https://api.kimi.com/coding', defaultModel: 'k3.1-pro',
    })
    const { fetchFn, puts } = mockFetch(initial)
    const settingsFetch = fetchFn.getMockImplementation()!
    const catalog = vi.fn(async (_body: unknown) => Response.json({ status: 'ready', models: [{ id: 'k3-256k', name: 'K3 256K' }] }))
    fetchFn.mockImplementation((url, init) => String(url).endsWith('/agent-llm/kimi/catalog')
      ? catalog(JSON.parse(String(init?.body)))
      : settingsFetch(url, init))
    render(<SettingsView />)

    const editor = await openProvider('kimi', 'Kimi Code')
    await user.click(within(editor).getByRole('button', { name: '获取模型列表' }))
    expect(catalog).toHaveBeenCalledWith({ baseUrl: 'https://api.kimi.com/coding' })
    expect(puts).toEqual([])
    await user.click(await within(editor).findByRole('combobox', { name: '从列表选择模型' }))
    await user.click(await screen.findByRole('option', { name: /K3 256K/ }))
    expect(within(editor).getByLabelText('模型')).toHaveValue('k3-256k')
    await waitFor(() => expect(puts[0]).toEqual({ agentLlm: { providers: { kimi: { model: 'k3-256k' } } } }))
  })

  test('uses the saved key without sending its mask and tests a manual model if discovery is unsupported', async () => {
    const user = userEvent.setup()
    const id = 'custom-51b159cd-7ce0-4f84-9c95-aac210d57336'
    const baseUrl = 'https://claude.example'
    const initial = fixture()
    initial.modules.agentLlm.providers.push({
      id, protocol: 'anthropic', label: 'Messages gateway', envKey: '', envKeyAliases: [],
      added: true, enabled: true, effectiveEnabled: true, hasKey: true, keySource: 'settings',
      baseUrl, model: 'claude-relay', defaultBaseUrl: null, defaultModel: null,
    })
    const { fetchFn, puts } = mockFetch(initial)
    const settingsFetch = fetchFn.getMockImplementation()!
    const requests: unknown[] = []
    fetchFn.mockImplementation(async (url, init) => {
      if (!String(url).endsWith('/custom/probe')) return settingsFetch(url, init)
      const body = JSON.parse(String(init?.body))
      requests.push(body)
      return body.action === 'models'
        ? Response.json({ status: 'unsupported' })
        : Response.json({ status: 'ready', model: body.model })
    })
    render(<SettingsView />)
    const editor = await openProvider(id, 'Messages gateway')
    expect(within(editor).getByLabelText('Messages gateway API Key')).toHaveValue(MASKED_KEY)
    await user.click(within(editor).getByRole('button', { name: '获取模型列表' }))
    await within(editor).findByText(/不支持获取模型列表/)
    const model = within(editor).getByLabelText('模型')
    fireEvent.change(model, { target: { value: 'manual-claude' } })
    await user.click(within(editor).getByRole('button', { name: '测试连接' }))
    expect(await within(editor).findByText(/连接成功.*manual-claude/)).toBeInTheDocument()
    expect(requests).toEqual([
      { action: 'models', protocol: 'anthropic', baseUrl, providerId: id },
      { action: 'test', protocol: 'anthropic', baseUrl, providerId: id, model: 'manual-claude' },
    ])
    expect(puts).toEqual([])
  })

  test('confirms removal and lets users add the provider again with fresh defaults', async () => {
    const user = userEvent.setup()
    const initial = fixture({ keySource: 'settings', baseUrl: 'https://custom.example/v1', model: 'custom-model' })
    const openai = initial.modules.agentLlm.providers[1]!
    Object.assign(openai, { added: true, hasKey: true, keySource: 'settings', effectiveEnabled: true })
    const { puts } = mockFetch(initial)
    render(<SettingsView />)

    const editor = await openProvider('deepseek', 'DeepSeek')
    const remove = within(editor).getByRole('button', { name: '移除' })
    await user.click(remove)
    let confirmation = await screen.findByRole('alertdialog', { name: '移除服务商' })
    expect(confirmation).toHaveTextContent('DeepSeek')
    await user.click(within(confirmation).getByRole('button', { name: '取消' }))
    expect(editor).toBeInTheDocument()
    expect(puts).toEqual([])

    await user.click(remove)
    confirmation = await screen.findByRole('alertdialog', { name: '移除服务商' })
    await user.click(within(confirmation).getByRole('button', { name: '移除' }))
    await waitFor(() => expect(screen.queryByTestId('settings-provider-deepseek')).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog', { name: 'DeepSeek' })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '默认服务商' })).toHaveTextContent('OpenAI')
    expect(puts).toEqual([{ agentLlm: { providers: { deepseek: { added: false } } } }])

    await user.click(screen.getByRole('button', { name: '添加服务商' }))
    const picker = await screen.findByRole('dialog', { name: '添加模型服务商' })
    await user.click(within(picker).getByRole('button', { name: 'DeepSeek' }))
    const addEditor = await screen.findByRole('dialog', { name: 'DeepSeek' })
    expect(within(addEditor).getByLabelText('DeepSeek API Key')).toHaveValue('')
    expect(within(addEditor).getByLabelText('Base URL')).toHaveValue('https://api.deepseek.com/v1')
    expect(within(addEditor).getByLabelText('模型')).toHaveValue('deepseek-flash')
    await user.click(within(addEditor).getByRole('button', { name: '添加服务商' }))
    expect(await screen.findByTestId('settings-provider-deepseek')).toBeInTheDocument()
    await waitFor(() => expect(puts[1]).toEqual({ agentLlm: { providers: { deepseek: { added: true } } } }))
  })

  test('keeps the provider editor open when removal fails and lets users retry', async () => {
    const user = userEvent.setup()
    const { fetchFn } = mockFetch(fixture())
    const fetchSettings = fetchFn.getMockImplementation()!
    let failed = false
    fetchFn.mockImplementation((url, init) => {
      if (init?.method !== 'PUT' || failed) return fetchSettings(url, init)
      failed = true
      return Promise.resolve(Response.json({ error: { message: '暂时无法移除服务商' } }, { status: 500 }))
    })
    render(<SettingsView />)

    const editor = await openProvider('deepseek', 'DeepSeek')
    await user.click(within(editor).getByRole('button', { name: '移除' }))
    const confirmation = await screen.findByRole('alertdialog', { name: '移除服务商' })
    await user.click(within(confirmation).getByRole('button', { name: '移除' }))

    expect(await within(editor).findByRole('alert')).toHaveTextContent('暂时无法移除服务商')
    await user.click(within(editor).getByRole('button', { name: '重试' }))
    await waitFor(() => expect(screen.queryByTestId('settings-provider-deepseek')).not.toBeInTheDocument())
    expect(screen.queryByRole('dialog', { name: 'DeepSeek' })).not.toBeInTheDocument()
  })

  test('lists providers without forms and saves edits after closing the provider editor', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    openModelSettings()

    const row = await screen.findByTestId('settings-provider-deepseek')
    expect(row).toHaveTextContent('api.deepseek.com')
    expect(row).toHaveTextContent('默认')
    expect(screen.queryByLabelText('DeepSeek API Key')).not.toBeInTheDocument()

    fireEvent.click(row)
    const dialog = await screen.findByRole('dialog', { name: 'DeepSeek' })
    expect(within(dialog).queryByLabelText('OpenAI API Key')).not.toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText('DeepSeek API Key'), { target: { value: 'sk-new-key' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '完成' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '关于' }))

    await waitFor(() => expect(puts).toEqual([
      { agentLlm: { providers: { deepseek: { apiKey: 'sk-new-key' } } } },
    ]))
  })

  test('renders env-backed providers without exposing the key', async () => {
    mockFetch(fixture())
    render(<SettingsView />)
    const card = await openProvider('deepseek', 'DeepSeek')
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
      added: true,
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

    const card = await openProvider('magpie', 'Magpie')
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
      added: true,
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

    openModelSettings()
    expect(await screen.findByRole('switch', { name: '启用 Magpie' })).toBeChecked()
    fireEvent.click(screen.getByTestId('settings-provider-magpie'))
    const card = await screen.findByRole('dialog', { name: 'Magpie' })
    expect(within(card).getByLabelText('Magpie API Key')).toHaveAttribute(
      'placeholder',
      '本机 Magpie 不需要 API Key，跨主机连接时填写网关密钥',
    )
  })

  test('toggles API key visibility', async () => {
    mockFetch(fixture())
    render(<SettingsView />)
    const card = await openProvider('deepseek', 'DeepSeek')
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
    const card = await openProvider('deepseek', 'DeepSeek')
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
    fireEvent.click(screen.getByRole('button', { name: '关于' }))
    const about = await screen.findByTestId('settings-about')
    expect(await within(about).findByText('1.2.3')).toBeInTheDocument()
    expect(within(about).getByText('桌面版')).toBeInTheDocument()
  })

  test('labels a 0.0.0 build as a development build', async () => {
    mockFetch(fixture(), { version: '0.0.0', runtime: 'web' as const })
    render(<SettingsView />)
    fireEvent.click(screen.getByRole('button', { name: '关于' }))
    const about = await screen.findByTestId('settings-about')
    expect(await within(about).findByText('0.0.0')).toBeInTheDocument()
    expect(within(about).getByText('开发版')).toBeInTheDocument()
    expect(within(about).getByText('网页版')).toBeInTheDocument()
  })

  test('does not auto-save in a loop when the server normalizes a trailing slash', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    const card = await openProvider('deepseek', 'DeepSeek')
    const input = within(card).getByDisplayValue('https://api.deepseek.com/v1')
    fireEvent.change(input, { target: { value: 'https://api.deepseek.com/v1/' } })

    await new Promise((resolve) => setTimeout(resolve, 800))
    expect(puts).toHaveLength(0)
  })

  test('clears a saved key by deleting the whole value, no clear button', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    const card = await openProvider('deepseek', 'DeepSeek')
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
    openModelSettings()
    const toggle = await screen.findByRole('switch', { name: '启用 DeepSeek' })
    fireEvent.click(toggle)
    expect(toggle).not.toBeChecked()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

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
    openModelSettings()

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
    openModelSettings()
    fireEvent.click(await screen.findByRole('tab', { name: '视频生成' }))
    expect(await screen.findByTestId('settings-provider-seedance')).toBeInTheDocument()
    expect(screen.getByText('未选择')).toBeInTheDocument()
  })

  test('saves the image public base URL', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    openModelSettings()
    fireEvent.click(await screen.findByRole('tab', { name: '图片生成' }))
    const input = await screen.findByPlaceholderText('https://your-domain.example')
    fireEvent.change(input, { target: { value: 'https://assets.example.com' } })

    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 2500 })
    expect(puts[0]).toMatchObject({ imageGen: { publicBaseUrl: 'https://assets.example.com' } })
  })
})
