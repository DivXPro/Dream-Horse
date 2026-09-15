import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { PiChat } from './PiChat.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import type { AgentSessionDto } from './api.js'

afterEach(cleanup)

function makeRuntime(fetchFn: typeof fetch): AppRuntime {
  return {
    session: undefined as never,
    entityStore: undefined as never,
    assetStore: undefined as never,
    persistence: undefined as never,
    agent: { baseUrl: '/api', workspaceId: 'workspace_dreamloom', fetchFn },
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function makeSession(id: string, title: string, updatedAt: number): AgentSessionDto {
  return { id, workspaceId: 'workspace_dreamloom', title, provider: null, model: null, createdAt: updatedAt, updatedAt }
}

function chatFetch(sessions: AgentSessionDto[]) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/agent/providers')) return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
    if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions })
    if (url.includes('/agent/sessions/')) return jsonResponse({ messages: [] })
    return jsonResponse({}, 404)
  }) as unknown as typeof fetch
}

describe('PiChat', () => {
  test('bubble opens the panel and hides while it is open', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/agent/providers')) return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
      if (url.includes('/agent/sessions')) return jsonResponse({ sessions: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    expect(screen.queryByTestId('pi-panel')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /PI/ }))
    expect(screen.getByTestId('pi-panel')).toBeDefined()
    // 面板展开时浮动入口隐藏,避免两个 PI 入口同屏。
    expect(screen.queryByRole('button', { name: 'PI' })).toBeNull()
    // 无历史会话时历史按钮仍可用,展开侧栏显示空态。
    expect(screen.queryByTestId('pi-session-list')).toBeNull()
    expect(screen.getByRole('button', { name: '会话历史' })).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    expect(await screen.findByText('暂无历史会话')).toBeDefined()
    // Escape 先收历史侧栏,再关整个面板。
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('pi-session-list')).toBeNull())
    expect(screen.getByTestId('pi-panel')).toBeDefined()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('pi-panel')).toBeNull())
    // 面板关闭后浮动入口恢复。
    expect(screen.getByRole('button', { name: 'PI' })).toBeDefined()
  })

  test('历史侧栏列出会话,选择后切换 active 会话并收起', async () => {
    const sessions = [
      makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0)),
      makeSession('s2', '自动分镜', Date.UTC(2026, 8, 15, 9, 30)),
    ]
    const fetchFn = chatFetch(sessions)
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /PI/ }))
    // 默认激活第一个会话,其历史消息已被拉取。
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), undefined),
    )
    // 打开历史侧栏并渲染标题。
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    expect(screen.getByRole('button', { name: '会话历史' })).toHaveAttribute('aria-expanded', 'true')
    const first = await screen.findByTestId('pi-session-s1')
    const second = screen.getByTestId('pi-session-s2')
    expect(first.textContent).toContain('剧本讨论')
    expect(second.textContent).toContain('自动分镜')
    // 当前项高亮并勾选。
    expect(first).toHaveAttribute('aria-current', 'true')
    expect(second).not.toHaveAttribute('aria-current')
    // 选择另一会话:ChatPanel 按 key remount,改为拉取新会话的消息;侧栏收起。
    fireEvent.click(second)
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s2/messages'), undefined),
    )
    expect(screen.queryByTestId('pi-session-list')).toBeNull()
    expect(screen.getByRole('button', { name: '会话历史' })).toHaveAttribute('aria-expanded', 'false')
  })

  test('历史列表项内删除会话:仅删除该项,列表保持展开,激活会话不受影响', async () => {
    const sessions = [
      makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0)),
      makeSession('s2', '自动分镜', Date.UTC(2026, 8, 15, 9, 30)),
    ]
    const fetchFn = chatFetch(sessions)
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /PI/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), undefined),
    )
    // 打开历史侧栏,非激活项(s2)内有删除按钮,顶栏不再有删除按钮。
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    const second = await screen.findByTestId('pi-session-s2')
    expect(within(second).getByRole('button', { name: '删除会话 自动分镜' })).toBeDefined()
    expect(screen.queryByRole('button', { name: '删除当前会话' })).toBeNull()
    // 点击删除:发 DELETE,该项从列表移除。
    fireEvent.click(within(second).getByRole('button', { name: '删除会话 自动分镜' }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(
        expect.stringContaining('/agent/sessions/s2'),
        expect.objectContaining({ method: 'DELETE' }),
      ),
    )
    await waitFor(() => expect(screen.queryByTestId('pi-session-s2')).toBeNull())
    // 列表保持展开,其余会话仍在;激活会话仍是 s1。
    expect(screen.getByTestId('pi-session-list')).toBeDefined()
    expect(screen.getByTestId('pi-session-s1')).toHaveAttribute('aria-current', 'true')
  })

  test('删除当前激活会话后回落到剩余会话', async () => {
    const sessions = [
      makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0)),
      makeSession('s2', '自动分镜', Date.UTC(2026, 8, 15, 9, 30)),
    ]
    const fetchFn = chatFetch(sessions)
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /PI/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), undefined),
    )
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    const first = await screen.findByTestId('pi-session-s1')
    fireEvent.click(within(first).getByRole('button', { name: '删除会话 剧本讨论' }))
    await waitFor(() => expect(screen.queryByTestId('pi-session-s1')).toBeNull())
    // 激活回落到 s2:下拉中 s2 变为当前项并拉取其消息。
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s2/messages'), undefined),
    )
    expect(screen.getByTestId('pi-session-s2')).toHaveAttribute('aria-current', 'true')
  })

  test('shows the not-configured guide when no LLM provider exists', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/agent/providers')) return jsonResponse({ providers: [], defaultProvider: null })
      if (url.includes('/agent/sessions')) return jsonResponse({ sessions: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /PI/ }))
    await waitFor(() => expect(screen.getByText(/未配置模型/).id).toBeDefined())
  })
})
