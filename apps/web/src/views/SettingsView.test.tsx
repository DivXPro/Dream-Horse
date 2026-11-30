import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { SettingsView } from './SettingsView.js'
import { MASKED_KEY } from '../settings/provider-draft.js'
import type { ProviderModuleInput, ProviderModuleView, ProviderOverrideInput, ProviderSettingsInput, ProviderSettingsResponse, ProviderSettingsView } from '../settings/api.js'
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
  fireEvent.click(screen.getByRole('button', { name: '模型设置' }))
}

async function openProvider(id: string, name: string) {
  openModelSettings()
  return openProviderConfig(await screen.findByTestId(`settings-provider-${id}`), name)
}

async function openProviderConfig(row: HTMLElement, name: string) {
  const group = row.closest<HTMLElement>('[role="group"]')
  if (!group) throw new Error(`Provider group for ${name} was not found`)
  fireEvent.click(within(group).getByRole('button', { name: `${name} 操作` }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '配置' }))
  return screen.findByRole('dialog', { name })
}

function applyModelPatch(provider: ProviderSettingsView, override: ProviderOverrideInput = {}): ProviderSettingsView {
  const savedIds = override.modelIds ?? provider.models?.map(({ id }) => id)
  const preferred = override.model === undefined ? provider.model : override.model
  const ids = savedIds ?? (override.disabledModels && preferred ? [preferred] : undefined)
  if (!ids) return { ...provider, model: preferred }
  const models = ids.map((id) => {
    const previous = provider.models?.find((entry) => entry.id === id)
    return {
      id,
      label: previous?.label ?? id,
      enabled: override.disabledModels ? !override.disabledModels.includes(id) : previous?.enabled ?? true,
    }
  })
  return {
    ...provider,
    models,
    model: models.find(({ id, enabled }) => id === preferred && enabled)?.id ?? models.find(({ enabled }) => enabled)?.id ?? null,
  }
}

function applyMediaPatch(module: ProviderModuleView, patch: ProviderModuleInput = {}): ProviderModuleView {
  const providers = module.providers.map((provider) => {
    const override = patch.providers?.[provider.id]
    return applyModelPatch({
      ...provider,
      added: override?.added ?? provider.added,
      enabled: override?.enabled ?? provider.enabled,
      baseUrl: override?.baseUrl === undefined ? provider.baseUrl : override.baseUrl ?? provider.defaultBaseUrl,
      ...(override?.projectId !== undefined ? { projectId: override.projectId } : {}),
    }, override)
  })
  const modelDefaults = { ...module.modelDefaults }
  for (const kind of ['generation', 'edit'] as const) {
    const selected = patch.modelDefaults?.[kind] === undefined ? modelDefaults[kind] : patch.modelDefaults[kind]
    if (selected && providers.some((provider) => provider.id === selected.provider && provider.added && provider.enabled &&
      (provider.models?.some(({ id, enabled }) => enabled && id === selected.model) ?? provider.model === selected.model))) {
      modelDefaults[kind] = selected
    } else {
      delete modelDefaults[kind]
    }
  }
  const preferred = patch.defaultProvider === undefined ? module.defaultProvider : patch.defaultProvider
  const defaultProvider = providers.find(({ id, added, enabled, model }) => id === preferred && added && enabled && model)?.id ??
    (preferred ? providers.find(({ added, effectiveEnabled, model }) => added && effectiveEnabled && model)?.id : null) ?? null
  return {
    ...module,
    providers,
    defaultProvider,
    modelDefaults,
    ...(patch.publicBaseUrl !== undefined ? { publicBaseUrl: patch.publicBaseUrl } : {}),
    ...(patch.higgsfieldUploads !== undefined ? { higgsfieldUploads: patch.higgsfieldUploads } : {}),
  }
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
    if (String(url).endsWith('/settings/providers/libtv/authorize')) {
      current = {
        ...current,
        modules: Object.fromEntries(Object.entries(current.modules).map(([key, module]) => [key, {
          ...module,
          providers: module.providers.map((provider) => provider.id === 'libtv'
            ? { ...provider, hasKey: true, keySource: 'env' as const, oauthConnected: true, authMode: 'oauth' as const }
            : provider),
        }])) as ProviderSettingsResponse['modules'],
      }
      return Response.json({ authorizeUrl: 'https://mcp.liblib.tv/authorize?state=test', expiresAt: Date.now() + 600_000 })
    }
    if (String(url).endsWith('/settings/providers/libtv/connection') && init?.method === 'DELETE') {
      current = {
        ...current,
        modules: Object.fromEntries(Object.entries(current.modules).map(([key, module]) => [key, {
          ...module,
          providers: module.providers.map((provider) => provider.id === 'libtv'
            ? { ...provider, hasKey: false, keySource: 'none' as const, oauthConnected: false, authMode: 'oauth' as const }
            : provider),
        }])) as ProviderSettingsResponse['modules'],
      }
      return Response.json(current)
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
        return [applyModelPatch({
          ...provider,
          ...(override.added ? { added: true } : {}),
          ...(override.apiKey ? { hasKey: true, keySource: 'settings' as const, effectiveEnabled: true } : {}),
          ...(override.label ? { label: override.label } : {}),
          ...(override.baseUrl ? { baseUrl: override.baseUrl } : {}),
          ...(override.enabled !== undefined && override.enabled !== null ? { enabled: override.enabled } : {}),
        }, override)]
      })
      for (const [id, override] of Object.entries(body.agentLlm?.providers ?? {})) {
        if (!override.protocol || !override.label || agentProviders.some((provider) => provider.id === id)) continue
        agentProviders.push(applyModelPatch({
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
        }, override))
      }
      current = {
        ...current,
        modules: {
          ...current.modules,
          agentLlm: {
            ...agentLlm,
            defaultProvider: agentProviders.find(({ id, added, enabled, model }) => id === (body.agentLlm?.defaultProvider ?? agentLlm.defaultProvider) && added && enabled && model)?.id ??
              agentProviders.find(({ effectiveEnabled, enabled, model }) => effectiveEnabled && enabled && model)?.id ?? null,
            providers: agentProviders,
          },
          imageGen: applyMediaPatch(current.modules.imageGen, body.imageGen),
          videoGen: applyMediaPatch(current.modules.videoGen, body.videoGen),
        },
      }
      return new Response(JSON.stringify(current), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify(current), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fetchFn)
  return { puts, fetchFn }
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete document.documentElement.dataset.accentColor
})

describe('SettingsView', () => {
  test('manages image and video models in one supplier group and saves image defaults', async () => {
    const user = userEvent.setup()
    const initial = fixture()
    const image = {
      ...initial.modules.imageGen.providers[0]!,
      id: 'seedream',
      label: 'Seedream',
      model: 'image-one',
      defaultModel: 'image-one',
      models: [
        { id: 'image-one', label: 'Seedream One', enabled: true },
        { id: 'image-two', label: 'Seedream Two', enabled: true },
        { id: 'image-disabled', label: 'Seedream Disabled', enabled: false },
      ],
    }
    initial.modules.imageGen.providers.push(image)
    Object.assign(initial.modules.videoGen.providers[0]!, {
      hasKey: true,
      effectiveEnabled: true,
      models: [{ id: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', enabled: true }],
    })
    const { puts } = mockFetch(initial)
    render(<SettingsView />)
    openModelSettings()

    const language = await screen.findByRole('region', { name: '语言模型' })
    const media = screen.getByRole('region', { name: '图像与视频生成' })
    const providers = within(media).getByRole('region', { name: '模型供应商' })
    const defaults = within(media).getByRole('region', { name: '默认模型' })
    expect(language.compareDocumentPosition(media) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(providers.compareDocumentPosition(defaults) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()

    const supplier = within(providers).getByRole('group', { name: '火山引擎' })
    await user.click(within(supplier).getByRole('button', { name: '火山引擎' }))
    expect(within(supplier).getByRole('switch', { name: '启用 Seedream One' })).toBeChecked()
    const video = within(supplier).getByRole('switch', { name: '启用 Seedance 2.5' })
    expect(within(media).queryByRole('combobox', { name: '默认视频模型' })).not.toBeInTheDocument()
    expect(video).toBeChecked()
    await user.click(video)
    expect(video).not.toBeChecked()
    await waitFor(() => expect(puts[0]).toEqual({
      videoGen: { providers: { seedance: { disabledModels: ['doubao-seedance-2-5-260628'] } } },
    }))

    await user.click(within(media).getByRole('combobox', { name: '图片编辑默认模型' }))
    const options = within(await screen.findByRole('listbox')).getByRole('group', { name: '火山引擎' })
    expect(within(options).queryByRole('option', { name: 'Seedream Disabled' })).not.toBeInTheDocument()
    await user.click(within(options).getByRole('option', { name: 'Seedream Two' }))
    await waitFor(() => expect(puts[1]).toEqual({
      imageGen: { modelDefaults: { edit: { provider: 'seedream', model: 'image-two' } } },
    }))

    await user.click(within(media).getByRole('combobox', { name: '生图默认模型' }))
    await user.click(await screen.findByRole('option', { name: 'Seedream Two' }))
    await waitFor(() => expect(puts[2]).toEqual({
      imageGen: {
        defaultProvider: 'seedream',
        providers: { seedream: { model: 'image-two' } },
        modelDefaults: { generation: { provider: 'seedream', model: 'image-two' } },
      },
    }))

    await user.click(within(media).getByRole('combobox', { name: '图片编辑默认模型' }))
    await user.click(await screen.findByRole('option', { name: '使用生图默认模型' }))
    await waitFor(() => expect(puts[3]).toEqual({ imageGen: { modelDefaults: { edit: null } } }))
  })

  test('adds a media supplier through connection and model selection steps', async () => {
    const user = userEvent.setup()
    const initial = fixture()
    const image = initial.modules.imageGen.providers[0]!
    initial.modules.imageGen.providers.push({
      ...image,
      id: 'seedream',
      label: 'Seedream',
      added: false,
      hasKey: false,
      keySource: 'none',
      effectiveEnabled: false,
      model: 'seedream-image',
      baseUrl: 'https://ark.cn-beijing.volces.com',
      defaultBaseUrl: 'https://ark.cn-beijing.volces.com',
      models: [{ id: 'seedream-image', label: 'Seedream Image', enabled: true }],
    })
    Object.assign(initial.modules.videoGen.providers[0]!, {
      added: false,
      hasKey: false,
      keySource: 'none',
      effectiveEnabled: false,
      model: 'seedance-video',
      models: [{ id: 'seedance-video', label: 'Seedance Video', enabled: true }],
    })
    const { puts } = mockFetch(initial)
    render(<SettingsView />)
    openModelSettings()

    const media = await screen.findByRole('region', { name: '图像与视频生成' })
    await user.click(within(media).getByRole('button', { name: '添加供应商' }))
    const dialog = await screen.findByRole('dialog', { name: '添加供应商' })
    await user.click(within(dialog).getByRole('combobox', { name: '供应商' }))
    await user.click(await screen.findByRole('option', { name: '火山引擎' }))
    expect(within(dialog).getByRole('textbox', { name: 'Base URL' })).toHaveValue('https://ark.cn-beijing.volces.com')
    await user.type(within(dialog).getByLabelText('火山引擎 API Key'), 'ark-key')
    await user.click(within(dialog).getByRole('button', { name: '下一步' }))

    await user.click(within(dialog).getByRole('switch', { name: '启用 Seedream Image' }))
    await user.click(within(dialog).getByRole('switch', { name: '启用 Seedance Video' }))
    await user.click(within(dialog).getByRole('button', { name: '添加供应商' }))

    await waitFor(() => expect(puts[0]).toEqual({
      imageGen: { providers: { seedream: { added: true, apiKey: 'ark-key' } } },
      videoGen: { providers: { seedance: { added: true, apiKey: 'ark-key' } } },
    }))
    const supplier = await screen.findByRole('group', { name: '火山引擎' })
    expect(within(supplier).getByRole('button', { name: '火山引擎' })).toHaveAttribute('aria-expanded', 'true')
    expect(within(supplier).getByRole('switch', { name: '启用 Seedream Image' })).toBeChecked()
    expect(within(supplier).getByRole('switch', { name: '启用 Seedance Video' })).toBeChecked()
  })

  test('adds Seedream and MAGI-2 under one LibTV OAuth connection and canvas UUID', async () => {
    const user = userEvent.setup()
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const initial = fixture()
    const uuid = '95336c8227484b99a408e3a32341c9ff'
    const libtv = {
      ...initial.modules.videoGen.providers[0]!,
      id: 'libtv',
      label: 'LibTV',
      supplier: { id: 'libtv', label: 'LibTV' },
      envKey: 'LIBTV_ACCESS_TOKEN',
      added: false,
      hasKey: false,
      keySource: 'none' as const,
      oauthConnected: false,
      effectiveEnabled: false,
      projectId: null,
      model: 'magi-2',
      models: [{ id: 'magi-2', label: 'MAGI-2', enabled: true }],
    }
    initial.modules.videoGen.providers.push(libtv)
    initial.modules.imageGen.providers.push({
      ...libtv,
      model: 'doubao-seedream-5-5',
      models: [{ id: 'doubao-seedream-5-5', label: 'Seedream 5.5', enabled: true }],
    })
    const { puts, fetchFn } = mockFetch(initial)
    render(<SettingsView />)
    openModelSettings()

    const media = await screen.findByRole('region', { name: '图像与视频生成' })
    await user.click(within(media).getByRole('button', { name: '添加供应商' }))
    const dialog = await screen.findByRole('dialog', { name: '添加供应商' })
    await user.click(within(dialog).getByRole('combobox', { name: '供应商' }))
    await user.click(await screen.findByRole('option', { name: 'LibTV' }))
    const next = within(dialog).getByRole('button', { name: '下一步' })
    expect(next).toBeDisabled()
    expect(within(dialog).queryByText('OAuth Access Token')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '授权 LibTV' }))
    await within(dialog).findByText('LibTV 已授权')
    expect(open).toHaveBeenCalledWith('https://mcp.liblib.tv/authorize?state=test', '_blank', 'noopener,noreferrer')
    await user.type(within(dialog).getByRole('textbox', { name: 'LibTV Canvas UUID' }), uuid)
    expect(next).toBeEnabled()
    await user.click(next)
    await user.click(within(dialog).getByRole('switch', { name: '启用 Seedream 5.5' }))
    await user.click(within(dialog).getByRole('switch', { name: '启用 MAGI-2' }))
    await user.click(within(dialog).getByRole('button', { name: '添加供应商' }))

    await waitFor(() => expect(puts[0]).toEqual({
      imageGen: { providers: { libtv: { added: true, projectId: uuid } } },
      videoGen: { providers: { libtv: { added: true, projectId: uuid } } },
    }))
    const supplier = await screen.findByRole('group', { name: 'LibTV' })
    await user.click(within(supplier).getByRole('button', { name: 'LibTV 操作' }))
    await user.click(await screen.findByRole('menuitem', { name: '配置' }))
    const editor = await screen.findByRole('dialog', { name: 'LibTV' })
    expect(within(editor).getByText('LibTV 已授权')).toBeInTheDocument()
    expect(within(editor).getByRole('textbox', { name: 'LibTV Canvas UUID' })).toHaveValue(uuid)
    await user.click(within(editor).getByRole('button', { name: '断开连接' }))
    expect(await within(editor).findByRole('button', { name: '授权 LibTV' })).toBeEnabled()
    expect(fetchFn).toHaveBeenCalledWith('/api/settings/providers/libtv/connection', { method: 'DELETE' })
    expect(within(editor).getByRole('textbox', { name: 'LibTV Canvas UUID' })).toHaveValue(uuid)
    open.mockRestore()
  })

  test('exposes a previously unconfigured model under its existing media supplier', async () => {
    const user = userEvent.setup()
    const initial = fixture()
    initial.modules.imageGen.providers.push({
      ...initial.modules.imageGen.providers[0]!,
      id: 'seedream',
      label: 'Seedream',
      supplier: { id: 'volcengine', label: 'Volcengine' },
      model: 'seedream-image',
      defaultModel: 'seedream-image',
      models: [{ id: 'seedream-image', label: 'Seedream Image', enabled: true }],
    })
    Object.assign(initial.modules.videoGen.providers[0]!, {
      added: false,
      models: [
        { id: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', enabled: true },
        { id: 'seedance-fast', label: 'Seedance Fast', enabled: true },
      ],
    })
    const { puts } = mockFetch(initial)
    render(<SettingsView />)
    openModelSettings()

    const media = await screen.findByRole('region', { name: '图像与视频生成' })
    const providers = within(media).getByRole('region', { name: '模型供应商' })
    expect(within(providers).getByRole('button', { name: '添加供应商' })).toBeDisabled()
    const supplier = within(providers).getByRole('group', { name: '火山引擎' })
    await user.click(within(supplier).getByRole('button', { name: '火山引擎' }))

    const video = within(supplier).getByRole('switch', { name: '启用 Seedance 2.5' })
    expect(video).not.toBeChecked()
    await user.click(video)

    await waitFor(() => expect(puts[0]).toEqual({
      videoGen: { providers: { seedance: { added: true, disabledModels: ['seedance-fast'] } } },
    }))
    expect(video).toBeChecked()
    expect(within(supplier).getByRole('switch', { name: '启用 Seedance Fast' })).not.toBeChecked()
  })

  test('registers a second language model and changes the default while keeping both enabled', async () => {
    const user = userEvent.setup()
    const { puts } = mockFetch(fixture({
      models: [{ id: 'deepseek-flash', label: 'DeepSeek Flash', enabled: true }],
    }))
    render(<SettingsView />)
    openModelSettings()
    const row = await screen.findByRole('group', { name: 'DeepSeek' })
    expect(within(row).getByRole('button', { name: 'DeepSeek' })).toHaveAttribute('aria-expanded', 'true')
    await user.type(within(row).getByLabelText('模型 ID'), 'deepseek-pro')
    await user.click(within(row).getByRole('button', { name: '添加模型' }))
    expect(within(row).getByRole('switch', { name: '启用 DeepSeek Flash' })).toBeChecked()
    expect(within(row).getByRole('switch', { name: '启用 deepseek-pro' })).toBeChecked()
    await waitFor(() => expect(puts[0]).toEqual({
      agentLlm: { providers: { deepseek: { modelIds: ['deepseek-flash', 'deepseek-pro'] } } },
    }))
    await user.click(screen.getByRole('combobox', { name: '默认语言模型' }))
    await user.click(await screen.findByRole('option', { name: 'deepseek-pro' }))
    await waitFor(() => expect(puts[1]).toEqual({ agentLlm: { providers: { deepseek: { model: 'deepseek-pro' } } } }))
  })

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

    const language = await screen.findByRole('region', { name: '语言模型' })
    const add = await within(language).findByRole('button', { name: '添加供应商' })
    const defaultModel = screen.getByRole('combobox', { name: '默认语言模型' })
    expect(defaultModel).toBeDisabled()
    expect(screen.queryByTestId('settings-provider-openai')).not.toBeInTheDocument()
    expect(screen.queryByTestId('settings-provider-deepseek')).not.toBeInTheDocument()

    await user.click(add)
    const picker = await screen.findByRole('dialog', { name: '添加供应商' })
    const openai = within(picker).getByRole('button', { name: 'OpenAI' })
    expect(openai.querySelector('img')).toHaveAttribute('src', '/provider-icons/openai.svg')
    await user.click(openai)
    let editor = await screen.findByRole('dialog', { name: 'OpenAI' })
    await user.click(within(editor).getByRole('button', { name: '取消' }))
    expect(screen.queryByTestId('settings-provider-openai')).not.toBeInTheDocument()
    expect(puts).toEqual([])

    await user.click(add)
    await user.click(within(await screen.findByRole('dialog', { name: '添加供应商' })).getByRole('button', { name: 'OpenAI' }))
    editor = await screen.findByRole('dialog', { name: 'OpenAI' })
    expect(editor.querySelector('img')).toHaveAttribute('src', '/provider-icons/openai.svg')
    await user.type(within(editor).getByLabelText('OpenAI API Key'), 'new-openai-key')
    await user.click(within(editor).getByRole('button', { name: '添加供应商' }))

    expect((await screen.findByTestId('settings-provider-openai')).querySelector('img'))
      .toHaveAttribute('src', '/provider-icons/openai.svg')
    await waitFor(() => expect(defaultModel).toHaveTextContent('OpenAI · gpt-5'))
    expect(puts).toEqual([{ agentLlm: { providers: { openai: { added: true, apiKey: 'new-openai-key' } } } }])

    await user.click(add)
    const reopened = await screen.findByRole('dialog', { name: '添加供应商' })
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
    const language = await screen.findByRole('region', { name: '语言模型' })

    const cases = [
      { option: 'OpenAI 兼容', protocol: 'openai', label: 'Lab Gateway', baseUrl: 'https://llm.example/v1', apiKey: 'openai-fixture', model: 'custom-gpt' },
      { option: 'Anthropic 兼容', protocol: 'anthropic', label: 'Lab Messages', baseUrl: 'https://claude.example', apiKey: 'anthropic-fixture', model: 'custom-claude' },
    ]
    for (const [index, { option, ...config }] of cases.entries()) {
      await user.click(await within(language).findByRole('button', { name: '添加供应商' }))
      const picker = await screen.findByRole('dialog', { name: '添加供应商' })
      await user.click(within(picker).getByRole('button', { name: option }))
      const editor = await screen.findByRole('dialog', { name: option })
      const add = within(editor).getByRole('button', { name: '添加供应商' })
      expect(add).toBeDisabled()
      fireEvent.change(within(editor).getByLabelText('供应商名称'), { target: { value: config.label } })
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
    const editor = await openProviderConfig(await screen.findByRole('button', { name: 'Lab Gateway' }), 'Lab Gateway')
    expect(within(editor).getByLabelText('Lab Gateway API Key')).toHaveValue(MASKED_KEY)
    fireEvent.change(within(editor).getByLabelText('供应商名称'), { target: { value: 'Renamed Gateway' } })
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
    const language = await screen.findByRole('region', { name: '语言模型' })
    await user.click(await within(language).findByRole('button', { name: '添加供应商' }))
    await user.click(within(await screen.findByRole('dialog', { name: '添加供应商' })).getByRole('button', { name: 'OpenAI 兼容' }))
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
    openModelSettings()
    const provider = await screen.findByRole('group', { name: 'Kimi Code' })
    await user.click(within(provider).getByRole('button', { name: 'Kimi Code' }))
    await user.click(within(provider).getByRole('button', { name: '刷新模型列表' }))
    expect(catalog).toHaveBeenCalledWith({ baseUrl: 'https://api.kimi.com/coding' })
    const discovered = await within(provider).findByRole('switch', { name: '启用 K3 256K' })
    expect(discovered).not.toBeChecked()
    expect(puts).toEqual([])
    await user.click(discovered)
    expect(discovered).toBeChecked()
    await waitFor(() => expect(puts[0]).toEqual({
      agentLlm: { providers: { kimi: { modelIds: ['k3.1-pro', 'k3-256k'] } } },
    }))
    await user.click(screen.getByRole('combobox', { name: '默认语言模型' }))
    await user.click(await screen.findByRole('option', { name: 'k3-256k' }))
    await waitFor(() => expect(puts[1]).toEqual({
      agentLlm: { defaultProvider: 'kimi', providers: { kimi: { model: 'k3-256k' } } },
    }))
  })

  test('refreshes with the saved key without sending its mask and keeps manual model entry', async () => {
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
    await user.click(within(editor).getByRole('button', { name: '完成' }))
    const provider = await screen.findByRole('group', { name: 'Messages gateway' })
    await user.click(within(provider).getByRole('button', { name: 'Messages gateway' }))
    await user.click(within(provider).getByRole('button', { name: '刷新模型列表' }))
    expect(await within(provider).findByText(/不支持获取模型列表/)).toBeInTheDocument()
    await user.type(within(provider).getByLabelText('模型 ID'), 'manual-claude')
    await user.click(within(provider).getByRole('button', { name: '添加模型' }))
    expect(requests).toEqual([
      { action: 'models', protocol: 'anthropic', baseUrl, providerId: id },
    ])
    await waitFor(() => expect(puts[0]).toEqual({
      agentLlm: { providers: { [id]: { modelIds: ['claude-relay', 'manual-claude'] } } },
    }))
  })

  test('confirms removal and lets users add the provider again with fresh defaults', async () => {
    const user = userEvent.setup()
    const initial = fixture({ keySource: 'settings', baseUrl: 'https://custom.example/v1', model: 'custom-model' })
    const openai = initial.modules.agentLlm.providers[1]!
    Object.assign(openai, { added: true, hasKey: true, keySource: 'settings', effectiveEnabled: true })
    const { puts } = mockFetch(initial)
    render(<SettingsView />)
    openModelSettings()

    const provider = await screen.findByRole('group', { name: 'DeepSeek' })
    await user.click(within(provider).getByRole('button', { name: 'DeepSeek 操作' }))
    await user.click(await screen.findByRole('menuitem', { name: '删除' }))
    let confirmation = await screen.findByRole('alertdialog', { name: '删除供应商' })
    expect(confirmation).toHaveTextContent('DeepSeek')
    await user.click(within(confirmation).getByRole('button', { name: '取消' }))
    expect(provider).toBeInTheDocument()
    expect(puts).toEqual([])

    await user.click(within(provider).getByRole('button', { name: 'DeepSeek 操作' }))
    await user.click(await screen.findByRole('menuitem', { name: '删除' }))
    confirmation = await screen.findByRole('alertdialog', { name: '删除供应商' })
    await user.click(within(confirmation).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(screen.queryByTestId('settings-provider-deepseek')).not.toBeInTheDocument())
    expect(screen.getByRole('combobox', { name: '默认语言模型' })).toHaveTextContent('OpenAI · gpt-5')
    expect(puts).toEqual([{ agentLlm: { providers: { deepseek: { added: false } } } }])

    const language = await screen.findByRole('region', { name: '语言模型' })
    await user.click(within(language).getByRole('button', { name: '添加供应商' }))
    const picker = await screen.findByRole('dialog', { name: '添加供应商' })
    await user.click(within(picker).getByRole('button', { name: 'DeepSeek' }))
    const addEditor = await screen.findByRole('dialog', { name: 'DeepSeek' })
    expect(within(addEditor).getByLabelText('DeepSeek API Key')).toHaveValue('')
    expect(within(addEditor).getByLabelText('Base URL')).toHaveValue('https://api.deepseek.com/v1')
    expect(within(addEditor).getByLabelText('模型')).toHaveValue('deepseek-flash')
    await user.click(within(addEditor).getByRole('button', { name: '添加供应商' }))
    expect(await screen.findByTestId('settings-provider-deepseek')).toBeInTheDocument()
    await waitFor(() => expect(puts[1]).toEqual({ agentLlm: { providers: { deepseek: { added: true } } } }))
  })

  test('shows the removal error and lets users retry', async () => {
    const user = userEvent.setup()
    const { fetchFn } = mockFetch(fixture())
    const fetchSettings = fetchFn.getMockImplementation()!
    let failed = false
    fetchFn.mockImplementation((url, init) => {
      if (init?.method !== 'PUT' || failed) return fetchSettings(url, init)
      failed = true
      return Promise.resolve(Response.json({ error: { message: '暂时无法移除供应商' } }, { status: 500 }))
    })
    render(<SettingsView />)
    openModelSettings()

    const provider = await screen.findByRole('group', { name: 'DeepSeek' })
    await user.click(within(provider).getByRole('button', { name: 'DeepSeek 操作' }))
    await user.click(await screen.findByRole('menuitem', { name: '删除' }))
    const confirmation = await screen.findByRole('alertdialog', { name: '删除供应商' })
    await user.click(within(confirmation).getByRole('button', { name: '删除' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法移除供应商')
    await user.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(screen.queryByTestId('settings-provider-deepseek')).not.toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('lists providers without forms and saves edits after closing the provider editor', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    openModelSettings()

    const row = await screen.findByTestId('settings-provider-deepseek')
    expect(row).toHaveTextContent('已启用 1 / 1 个模型')
    expect(row).toHaveTextContent('默认')
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByLabelText('DeepSeek API Key')).not.toBeInTheDocument()

    const dialog = await openProviderConfig(row, 'DeepSeek')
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

  test('refreshes Magpie models and saves a routing group as the default', async () => {
    const user = userEvent.setup()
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
    openModelSettings()

    const provider = await screen.findByRole('group', { name: 'Magpie' })
    await user.click(within(provider).getByRole('button', { name: 'Magpie' }))
    await user.click(within(provider).getByRole('button', { name: '刷新模型列表' }))
    const backup = await within(provider).findByRole('switch', { name: '启用 group/backup' })
    expect(backup).not.toBeChecked()
    await user.click(backup)
    await waitFor(() => expect(puts[0]).toMatchObject({
      agentLlm: { providers: { magpie: { modelIds: ['group/deepseek-flash', 'group/backup'] } } },
    }))
    await user.click(screen.getByRole('combobox', { name: '默认语言模型' }))
    const backupOption = await screen.findByRole('option', { name: 'group/backup' })
    expect(screen.queryByRole('option', { name: 'deepseek/deepseek-flash' })).not.toBeInTheDocument()
    await user.click(backupOption)
    await waitFor(() => expect(puts[1]).toMatchObject({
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
    const provider = await screen.findByRole('group', { name: 'Magpie' })
    expect(provider).toHaveTextContent('已启用 1 / 1 个模型')
    const card = await openProviderConfig(within(provider).getByRole('button', { name: 'Magpie' }), 'Magpie')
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

    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)) })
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

  test('clears the default provider preference when its connection is toggled off', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    openModelSettings()
    const toggle = await screen.findByRole('switch', { name: '启用 deepseek-flash' })
    fireEvent.click(toggle)
    expect(toggle).not.toBeChecked()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 2500 })
    expect(puts[0]).toEqual({
      agentLlm: { defaultProvider: null, providers: { deepseek: { enabled: false, disabledModels: ['deepseek-flash'] } } },
    })
  })

  test('translates the language and image/video settings while preserving model labels', async () => {
    const initial = fixture()
    initial.modules.videoGen.providers[0]!.models = [
      { id: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', enabled: true },
    ]
    mockFetch(initial)
    render(<SettingsView />)
    openModelSettings()

    const media = await screen.findByRole('region', { name: '图像与视频生成' })
    const supplier = within(media).getByRole('group', { name: '火山引擎' })
    fireEvent.click(within(supplier).getByRole('button', { name: '火山引擎' }))
    expect(await screen.findByText('Seedance 2.5')).toBeInTheDocument()

    await act(async () => {
      await getI18n().changeLanguage('en')
    })
    expect(screen.getByRole('region', { name: 'Language Models' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Image & Video Generation' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Volcengine' })).toBeInTheDocument()
    expect(screen.getByText('Seedance 2.5')).toBeInTheDocument()
  })

  test('renders video providers without a default video model', async () => {
    mockFetch(fixture())
    render(<SettingsView />)
    openModelSettings()
    const supplier = await screen.findByRole('group', { name: '火山引擎' })
    expect(supplier).toBeInTheDocument()
    fireEvent.click(within(supplier).getByRole('button', { name: '火山引擎' }))
    expect(within(supplier).getByRole('switch', { name: '启用 doubao-seedance-2-5-260628' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '默认视频模型' })).not.toBeInTheDocument()
  })

  test('saves Higgsfield model availability and reference publishing independently', async () => {
    const view = fixture()
    view.modules.videoGen.higgsfieldUploads = false
    view.modules.videoGen.providers.push({
      id: 'higgsfield', label: 'Higgsfield', added: true, envKey: 'HF_CREDENTIALS', envKeyAliases: [],
      hasKey: true, keySource: 'settings', enabled: true, effectiveEnabled: true,
      baseUrl: 'https://api.higgsfield.ai', defaultBaseUrl: 'https://api.higgsfield.ai',
      model: 'seedance-2.5', defaultModel: 'seedance-2.5',
      models: [
        { id: 'seedance-2.5', label: 'Seedance 2.5', enabled: true },
        { id: 'kling-4.0', label: 'Kling 4.0', enabled: true },
      ],
    })
    const { puts } = mockFetch(view)
    render(<SettingsView />)
    openModelSettings()
    const supplier = await screen.findByRole('group', { name: 'Higgsfield' })
    fireEvent.click(within(supplier).getByRole('button', { name: 'Higgsfield' }))
    fireEvent.click(within(supplier).getByRole('switch', { name: '启用 Seedance 2.5' }))
    await waitFor(() => expect(puts).toEqual([{
      videoGen: { providers: { higgsfield: { disabledModels: ['seedance-2.5'] } } },
    }]))
    fireEvent.click(await screen.findByRole('switch', { name: '通过 Higgsfield 发布参考素材' }))
    await waitFor(() => expect(puts[1]).toEqual({ videoGen: { higgsfieldUploads: true } }))
    expect(screen.queryByRole('combobox', { name: '默认视频模型' })).not.toBeInTheDocument()
  })

  test('edits one shared Higgsfield connection and deletes the supplier', async () => {
    const user = userEvent.setup()
    const initial = fixture()
    const shared: ProviderSettingsView = {
      id: 'higgsfield', label: 'Higgsfield', added: true, envKey: 'HF_CREDENTIALS', envKeyAliases: [],
      hasKey: true, keySource: 'settings', enabled: true, effectiveEnabled: true,
      baseUrl: 'https://api.higgsfield.ai', defaultBaseUrl: 'https://api.higgsfield.ai',
      model: 'image-one', defaultModel: 'image-one',
      models: [{ id: 'image-one', label: 'Image One', enabled: true }],
    }
    initial.modules.imageGen.providers.push(shared)
    initial.modules.videoGen.providers.push({
      ...shared, model: 'video-one', defaultModel: 'video-one',
      models: [{ id: 'video-one', label: 'Video One', enabled: true }],
    })
    const { puts } = mockFetch(initial)
    render(<SettingsView />)
    openModelSettings()

    const supplier = await screen.findByRole('group', { name: 'Higgsfield' })
    await user.click(within(supplier).getByRole('button', { name: 'Higgsfield 操作' }))
    await user.click(await screen.findByRole('menuitem', { name: '配置' }))
    const editor = await screen.findByRole('dialog', { name: 'Higgsfield' })
    expect(within(editor).getByRole('textbox', { name: 'Base URL' })).toHaveValue('https://api.higgsfield.ai')
    await user.clear(within(editor).getByLabelText('Higgsfield API Key'))
    await user.type(within(editor).getByLabelText('Higgsfield API Key'), 'updated-higgsfield-key')
    await waitFor(() => expect(puts[0]).toEqual({
      imageGen: { providers: { higgsfield: { apiKey: 'updated-higgsfield-key' } } },
    }))

    await user.click(within(editor).getByRole('button', { name: '完成' }))
    await user.click(within(supplier).getByRole('button', { name: 'Higgsfield 操作' }))
    await user.click(await screen.findByRole('menuitem', { name: '删除' }))
    const confirmation = await screen.findByRole('alertdialog', { name: '删除供应商' })
    await user.click(within(confirmation).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Higgsfield' })).not.toBeInTheDocument())
    expect(puts.at(-1)).toMatchObject({
      imageGen: { providers: { higgsfield: { added: false } } },
      videoGen: { providers: { higgsfield: { added: false } } },
    })
  })

  test('saves the image public base URL', async () => {
    const { puts } = mockFetch(fixture())
    render(<SettingsView />)
    openModelSettings()
    const input = await screen.findByRole('textbox', { name: '素材公网地址 · 图片生成' })
    fireEvent.change(input, { target: { value: 'https://assets.example.com' } })

    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 2500 })
    expect(puts[0]).toMatchObject({ imageGen: { publicBaseUrl: 'https://assets.example.com' } })
  })
})
