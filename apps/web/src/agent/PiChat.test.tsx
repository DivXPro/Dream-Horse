import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createUIMessageStreamResponse } from 'ai'
import type { UIMessageChunk } from 'ai'
import { toast } from 'sonner'
import { initI18n } from '../i18n/index.js'
import { PiChat } from './PiChat.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import type { AgentSessionDto } from './api.js'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

function makeRuntime(fetchFn: typeof fetch): AppRuntime {
  return {
    dramaId: 'dreamloom',
    session: undefined as never,
    entityStore: undefined as never,
    assetStore: undefined as never,
    persistence: undefined as never,
    agent: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn },
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function sseResponse(chunks: UIMessageChunk[]): Response {
  return createUIMessageStreamResponse({
    stream: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      },
    }),
  })
}

function makeSession(id: string, title: string, updatedAt: number): AgentSessionDto {
  return { id, dramaId: 'dreamloom', title, provider: null, model: null, createdAt: updatedAt, updatedAt }
}

function chatFetch(sessions: AgentSessionDto[]) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/agent/providers')) return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
    if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions })
    if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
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
    fireEvent.click(screen.getByRole('button', { name: /Dream Loom（织梦机）/ }))
    expect(screen.getByTestId('pi-panel')).toBeDefined()
    // 面板展开时浮动入口隐藏,避免两个 Dream Loom（织梦机）入口同屏。
    expect(screen.queryByRole('button', { name: 'Dream Loom（织梦机）' })).toBeNull()
    // 无历史会话时历史按钮仍可用,展开侧栏显示空态。
    // 侧栏常驻挂载,收起时仍在 DOM(data-state=closed,透明且不响应交互)。
    expect(screen.getByTestId('pi-session-list')).toHaveAttribute('data-state', 'closed')
    expect(screen.getByRole('button', { name: '会话历史' })).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    expect(await screen.findByText('暂无历史会话')).toBeDefined()
    // Escape 先收历史侧栏,再关整个面板。
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.getByTestId('pi-session-list')).toHaveAttribute('data-state', 'closed'))
    expect(screen.getByTestId('pi-panel')).toBeDefined()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('pi-panel')).toBeNull())
    // 面板关闭后浮动入口恢复。
    expect(screen.getByRole('button', { name: 'Dream Loom（织梦机）' })).toBeDefined()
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
    fireEvent.click(screen.getByRole('button', { name: /Dream Loom（织梦机）/ }))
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
    expect(screen.getByTestId('pi-session-list')).toHaveAttribute('data-state', 'closed')
    expect(screen.getByRole('button', { name: '会话历史' })).toHaveAttribute('aria-expanded', 'false')
  })

  test('历史列表按相对时间成组,条目不显示具体时间', async () => {
    const DAY = 24 * 60 * 60 * 1000
    const now = Date.now()
    const oldTs = now - 45 * DAY
    const oldDate = new Date(oldTs)
    const sessions = [
      makeSession('s-now', '今天聊的', now),
      makeSession('s-yest', '昨天聊的', now - DAY),
      makeSession('s-week', '这周聊的', now - 3 * DAY),
      makeSession('s-old', '很久以前聊的', oldTs),
    ]
    const fetchFn = chatFetch(sessions)
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Dream Loom（织梦机）/ }))
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    // 组标题:今天/昨天/7 天内 + 更早的月份组;30 天内为空不产出。
    await screen.findByText('今天')
    expect(screen.getByText('昨天')).toBeDefined()
    expect(screen.getByText('7 天内')).toBeDefined()
    // 月份组走 i18n 模板(zh:「{{y}} 年 {{m}} 月」)。
    expect(screen.getByText(`${oldDate.getFullYear()} 年 ${oldDate.getMonth() + 1} 月`)).toBeDefined()
    expect(screen.queryByText('30 天内')).toBeNull()
    // 条目只显示标题(删除按钮无文本),不再渲染具体时间行。
    for (const [id, title] of [
      ['s-now', '今天聊的'],
      ['s-yest', '昨天聊的'],
      ['s-week', '这周聊的'],
      ['s-old', '很久以前聊的'],
    ] as const) {
      const item = screen.getByTestId(`pi-session-${id}`)
      expect(item.textContent).toBe(title)
      // 删除按钮在文档流内占位(shrink-0),不再绝对定位压标题。
      expect(within(item).getByRole('button', { name: `删除会话 ${title}` })).not.toHaveClass('absolute')
    }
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
    fireEvent.click(screen.getByRole('button', { name: /Dream Loom（织梦机）/ }))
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

  test('删除当前激活会话:立即切到空白新会话,不回落到其他会话', async () => {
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
    fireEvent.click(screen.getByRole('button', { name: /Dream Loom（织梦机）/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), undefined),
    )
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    const first = await screen.findByTestId('pi-session-s1')
    fireEvent.click(within(first).getByRole('button', { name: '删除会话 剧本讨论' }))
    // 乐观删除:该项立即消失,不等 DELETE 往返(先 await 再更新的旧逻辑在此表现为卡点)。
    expect(screen.queryByTestId('pi-session-s1')).toBeNull()
    // 切到空白新会话(activeId=null):不激活、也不拉取任何其他会话的消息。
    expect(screen.getByTestId('pi-session-s2')).not.toHaveAttribute('aria-current')
    expect(fetchFn).not.toHaveBeenCalledWith(expect.stringContaining('/sessions/s2/messages'), undefined)
    // 服务端删除仍在后台发出。
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(
        expect.stringContaining('/agent/sessions/s1'),
        expect.objectContaining({ method: 'DELETE' }),
      ),
    )
  })

  test('删除会话失败:列表回滚并 toast 提示', async () => {
    const sessions = [
      makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0)),
      makeSession('s2', '自动分镜', Date.UTC(2026, 8, 15, 9, 30)),
    ]
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/providers')) return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
      if (url.includes('/agent/sessions/') && init?.method === 'DELETE') return new Response('nope', { status: 500 })
      if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (url.includes('/agent/sessions/')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Dream Loom（织梦机）/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), undefined),
    )
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    const second = await screen.findByTestId('pi-session-s2')
    fireEvent.click(within(second).getByRole('button', { name: '删除会话 自动分镜' }))
    // 乐观移除先发生;DELETE 失败后列表回滚(s2 重新出现)并提示。
    expect(screen.queryByTestId('pi-session-s2')).toBeNull()
    await screen.findByTestId('pi-session-s2')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('删除会话失败,请重试'))
  })

  test('新会话不落盘:点击只切到空白信息流,不产生服务端会话', async () => {
    const sessions = [makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0))]
    const fetchFn = chatFetch(sessions)
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Dream Loom（织梦机）/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), undefined),
    )
    fireEvent.click(screen.getByRole('button', { name: '新会话' }))
    // 空白会话只是空白信息流界面:首条消息提交(走 materialize)之前,
    // 不得向服务端 POST 建会话——连点几次也不会留下空会话垃圾行。
    expect(fetchFn).not.toHaveBeenCalledWith(
      expect.stringContaining('/agent/sessions'),
      expect.objectContaining({ method: 'POST' }),
    )
    // s1 取消激活(切到了空白会话)。
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    expect(await screen.findByTestId('pi-session-s1')).not.toHaveAttribute('aria-current')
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
    fireEvent.click(screen.getByRole('button', { name: /Dream Loom（织梦机）/ }))
    await waitFor(() => expect(screen.getByText(/未配置模型/).id).toBeDefined())
    expect(screen.getByText(/DEEPSEEK_API_KEY \/ OPENAI_API_KEY \/ ANTHROPIC_API_KEY \/ KIMI_API_KEY/)).toBeDefined()
  })

  test('收到自动提示词后展开面板并通过当前会话发送', async () => {
    const prompt = '请使用 storyboarding Skill 为当前场景自动分镜'
    const chatBodies: Array<{
      messages?: Array<{ role: string; parts: Array<{ type: string; text?: string }> }>
    }> = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/providers')) {
        return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
      }
      if (url.includes('/agent/chat')) {
        chatBodies.push(JSON.parse(String(init?.body)))
        return createUIMessageStreamResponse({
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({ type: 'start', messageId: 'a1' })
              controller.enqueue({ type: 'start-step' })
              controller.enqueue({ type: 'text-start', id: 't1' })
              controller.enqueue({ type: 'text-delta', id: 't1', delta: '开始分镜' })
              controller.enqueue({ type: 'text-end', id: 't1' })
              controller.enqueue({ type: 'finish-step' })
              controller.enqueue({ type: 'finish', finishReason: 'stop' })
              controller.close()
            },
          }),
        })
      }
      if (url.endsWith('/agent/sessions') && init?.method === 'POST') {
        return jsonResponse({ session: makeSession('s-auto', '自动分镜', Date.now()) })
      }
      if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions: [] })
      if (url.endsWith('/messages') && init?.method === 'PUT') return new Response(null, { status: 204 })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (url.includes('/agent/sessions/')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent(window, new CustomEvent('dreamloom:agent-prompt', { detail: prompt }))

    expect(await screen.findByTestId('pi-panel')).toBeDefined()
    await waitFor(() => expect(chatBodies).toHaveLength(1))
    expect(chatBodies[0]?.messages?.at(-1)).toMatchObject({
      role: 'user',
      parts: [{ type: 'text', text: prompt }],
    })
  })

  test('新会话首轮客户端工具续跑不因激活会话而丢失', async () => {
    // 首轮:模型先说话并调用客户端工具 read_script;服务端拿不到它的输出,本段流
    // 到此结束,由 useChat 的 sendAutomaticallyWhen 自动续发第二轮。新会话在第一轮
    // 保存成功后才被激活(activeId 从 null 变为会话 id)。修复前激活会切换 PiChat
    // 的面板 key 强制 remount——若发生在续发请求的流式过程中,续跑结果就再也回不到
    // 可见的对话里,表现为「我先读一下…」之后对话结束。
    let chatCalls = 0
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/providers')) {
        return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
      }
      if (url.includes('/agent/chat')) {
        chatCalls += 1
        if (chatCalls === 1) {
          return sseResponse([
            { type: 'start', messageId: 'a1' },
            { type: 'start-step' },
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: '我先读一下剧本。' },
            { type: 'text-end', id: 't1' },
            { type: 'tool-input-available', toolCallId: 'read-1', toolName: 'read_script', input: {} },
            { type: 'finish-step' },
            { type: 'finish', finishReason: 'tool-calls' },
          ])
        }
        return sseResponse([
          { type: 'start', messageId: 'a2' },
          { type: 'start-step' },
          { type: 'text-start', id: 't2' },
          { type: 'text-delta', id: 't2', delta: '续跑完成' },
          { type: 'text-end', id: 't2' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ])
      }
      if (url.endsWith('/agent/sessions') && init?.method === 'POST') {
        return jsonResponse({ session: makeSession('s-new', '新会话', Date.now()) })
      }
      if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions: [] })
      if (url.endsWith('/messages') && init?.method === 'PUT') return new Response(null, { status: 204 })
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    const runtime: AppRuntime = {
      ...makeRuntime(fetchFn),
      session: { getEpisodeIds: () => [], getEpisodeTitle: () => undefined } as never,
    }
    render(
      <AppRuntimeContext.Provider value={runtime}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Dream Loom（织梦机）/ }))
    await screen.findByPlaceholderText(/梳理故事、打磨人物、设计分镜/)
    fireEvent.change(screen.getByPlaceholderText(/梳理故事、打磨人物、设计分镜/), {
      target: { value: '读一下剧本' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(chatCalls).toBe(2))
    // 续跑请求结束后等一拍,让可能发生的 remount 完成;结果必须仍然可见。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150))
    })
    expect(screen.getByText('续跑完成')).toBeDefined()
    // 激活只补面板的会话 id(供关闭/重开时重新加载),不换 key 重建对话。
    expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s-new/messages'), undefined)
  })
})
