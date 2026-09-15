import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createUIMessageStreamResponse } from 'ai'
import type { UIMessageChunk } from 'ai'
import { toast } from 'sonner'
import { ChatPanel } from './ChatPanel.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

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

/** 一条最小可用 SSE:UI message stream 的 start/text/finish 序列。 */
function sseChatResponse(): Response {
  const chunks: UIMessageChunk[] = [
    { type: 'start', messageId: 'a1' },
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: '你好' },
    { type: 'text-end', id: 't1' },
    { type: 'finish', finishReason: 'stop' },
  ]
  return createUIMessageStreamResponse({
    stream: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      },
    }),
  })
}

function renderPanel(fetchFn: typeof fetch, sessionId: string | null = 's1') {
  const ensureSession = vi.fn(async () => ({ id: 's1' }))
  const activateSession = vi.fn()
  render(
    <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
      <ChatPanel
        agent={{ baseUrl: '/api', workspaceId: 'workspace_dreamloom', fetchFn }}
        sessionId={sessionId}
        ensureSession={ensureSession}
        activateSession={activateSession}
      />
    </AppRuntimeContext.Provider>,
  )
  return { ensureSession, activateSession }
}

function typeAndSend(text: string) {
  fireEvent.change(screen.getByPlaceholderText(/让 PI 帮你/), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
}

describe('ChatPanel', () => {
  test('流式错误出现重试按钮,点击 regenerate 重新请求', async () => {
    let chatCalls = 0
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatCalls += 1
        // 首次失败,重试成功:证明重试按钮真的重发了请求。
        return chatCalls === 1 ? new Response('boom', { status: 500 }) : sseChatResponse()
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByText(/我是 PI/)
    typeAndSend('hi')
    const retry = await screen.findByRole('button', { name: '重试' })
    expect(chatCalls).toBe(1)
    fireEvent.click(retry)
    await screen.findByText('你好')
    expect(chatCalls).toBe(2)
  })

  test('onFinish 回写失败时 toast 提示', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) return sseChatResponse()
      if (url.includes('/messages') && init?.method === 'PUT') return new Response('nope', { status: 500 })
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByText(/我是 PI/)
    typeAndSend('hi')
    await screen.findByText('你好')
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('会话保存失败,下次成功回写将覆盖'),
    )
  })

  test('首回合保存成功后激活物化的会话,回写失败则不激活', async () => {
    // 成功路径:流式回合结束且 PUT 204 → activateSession('s1')。
    const okFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) return sseChatResponse()
      if (url.includes('/messages') && init?.method === 'PUT') return new Response(null, { status: 204 })
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    const ok = renderPanel(okFetch, null)
    await screen.findByText(/我是 PI/)
    typeAndSend('hi')
    await screen.findByText('你好')
    await waitFor(() => expect(ok.activateSession).toHaveBeenCalledWith('s1'))

    cleanup()

    // 失败路径:PUT 500 → toast + 不激活(留在当前面板,下回合重试回写)。
    const failFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) return sseChatResponse()
      if (url.includes('/messages') && init?.method === 'PUT') return new Response('nope', { status: 500 })
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    const fail = renderPanel(failFetch, null)
    await screen.findByText(/我是 PI/)
    typeAndSend('hi')
    await screen.findByText('你好')
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(fail.activateSession).not.toHaveBeenCalled()
  })

  test('contextText 随 chat 请求体提交(用户当前操作状态)', async () => {
    let chatBody: Record<string, unknown> | null = null
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return sseChatResponse()
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <ChatPanel
          agent={{ baseUrl: '/api', workspaceId: 'workspace_dreamloom', fetchFn }}
          sessionId="s1"
          ensureSession={vi.fn(async () => ({ id: 's1' }))}
          activateSession={vi.fn()}
          contextText="用户正在「写作」视图,编辑剧本《暗河》"
        />
      </AppRuntimeContext.Provider>,
    )
    await screen.findByText(/我是 PI/)
    typeAndSend('hi')
    await screen.findByText('你好')
    await waitFor(() =>
      expect(chatBody?.context).toBe('用户正在「写作」视图,编辑剧本《暗河》'),
    )
  })
})
