import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
    // 无历史会话时不渲染会话切换下拉,顶栏不破。
    expect(screen.queryByRole('button', { name: '切换会话' })).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('pi-panel')).toBeNull())
    // 面板关闭后浮动入口恢复。
    expect(screen.getByRole('button', { name: 'PI' })).toBeDefined()
  })

  test('会话切换下拉列出历史会话,选择后切换 active 会话', async () => {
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
    // 有会话时出现下拉并渲染标题。
    fireEvent.click(screen.getByRole('button', { name: '切换会话' }))
    const first = await screen.findByTestId('pi-session-s1')
    const second = screen.getByTestId('pi-session-s2')
    expect(first.textContent).toContain('剧本讨论')
    expect(second.textContent).toContain('自动分镜')
    // 当前项高亮并勾选。
    expect(first).toHaveAttribute('aria-current', 'true')
    expect(second).not.toHaveAttribute('aria-current')
    // 选择另一会话:ChatPanel 按 key remount,改为拉取新会话的消息。
    fireEvent.click(second)
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s2/messages'), undefined),
    )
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
