import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createUIMessageStreamResponse } from 'ai'
import type { UIMessage, UIMessageChunk } from 'ai'
import { toast } from 'sonner'
import { initI18n } from '../i18n/index.js'
import { PiChat } from './PiChat.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import type { AgentSessionDto } from './api.js'
import { openAgentPanel, requestAgentPrompt } from './prompt-request.js'
import { agentSeenStorageKey } from './sessions.js'
import { WritingStartView } from '../views/WritingStartView.js'
import { CanvasShotCard } from '../components/CanvasShotCard.js'
import { stageObjectMenuItems } from '../stage/stageChatReference.js'
import { createTestRuntime } from '../../test/helpers.js'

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

const sessionReadOptions = expect.objectContaining({ signal: expect.any(AbortSignal) })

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

function makeSession(id: string, title: string, updatedAt: number, running = false): AgentSessionDto {
  return {
    id,
    dramaId: 'dreamloom',
    title,
    provider: null,
    model: null,
    pinnedAt: null,
    archivedAt: null,
    createdAt: updatedAt,
    updatedAt,
    ...(running ? { running } : {}),
  }
}

function chatFetch(sessions: AgentSessionDto[]) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/agent/providers')) return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
    if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions })
    if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
    if (url.includes('/agent/sessions/')) return jsonResponse({ messages: [] })
    return jsonResponse({}, 404)
  })
}

function sessionFetch(
  sessions: AgentSessionDto[],
  onPatch?: (sessionId: string, patch: Record<string, unknown>) => void,
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/agent/providers')) return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
    if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions })
    if (url.includes('/agent/sessions/') && init?.method === 'PATCH') {
      const sessionId = decodeURIComponent(url.split('/agent/sessions/')[1]!.split('/')[0]!)
      const base = sessions.find((session) => session.id === sessionId)!
      const patch = JSON.parse(String(init.body)) as Record<string, unknown>
      onPatch?.(sessionId, patch)
      return jsonResponse({
        session: {
          ...base,
          ...(typeof patch.title === 'string' ? { title: patch.title } : {}),
          ...(typeof patch.pinned === 'boolean'
            ? { pinnedAt: patch.pinned ? Date.now() : null }
            : {}),
          ...(typeof patch.archived === 'boolean'
            ? { archivedAt: patch.archived ? Date.now() : null }
            : {}),
        },
      })
    }
    if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
    if (url.includes('/agent/sessions/')) return jsonResponse({ messages: [] })
    return jsonResponse({}, 404)
  })
}

describe('PiChat', () => {
  test('waits for the current session on reopen before allowing a new submission', async () => {
    const session = makeSession('s-running', '正在搭建', 1)
    const pinned = { ...makeSession('s-pinned', '已置顶的会话', 2), pinnedAt: 2 }
    let restoreSessions!: (response: Response) => void
    const loadingSessions = new Promise<Response>((resolve) => { restoreSessions = resolve })
    const fallback = chatFetch([])
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/sessions')) return loadingSessions
      if (url.endsWith('/s-running/messages')) return jsonResponse({ messages: [], running: true, version: 1 })
      return fallback(input)
    }
    render(<AppRuntimeContext.Provider value={makeRuntime(fetchFn)}><PiChat /></AppRuntimeContext.Provider>)
    await act(async () => { openAgentPanel() })
    expect(screen.queryByPlaceholderText(/让梦马帮你/)).not.toBeInTheDocument()

    await act(async () => {
      restoreSessions(jsonResponse({ sessions: [pinned, session], runningSessionId: session.id }))
    })
    expect(await screen.findByRole('button', { name: '停止' })).toBeEnabled()
    expect(screen.getByTestId('pi-chat-title')).toHaveTextContent('正在搭建')
  })

  test('rechecks the mounted session when the chat reopens', async () => {
    const session = makeSession('s1', '搭建场景', 1)
    const fallback = chatFetch([session])
    let confirmState!: (response: Response) => void
    const checkingState = new Promise<Response>((resolve) => { confirmState = resolve })
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/s1/messages')) {
        return url.searchParams.has('afterVersion')
          ? checkingState
          : jsonResponse({ messages: [], running: false, version: 1 })
      }
      return fallback(input)
    })
    render(<AppRuntimeContext.Provider value={makeRuntime(fetchFn)}><PiChat /></AppRuntimeContext.Provider>)
    await act(async () => { openAgentPanel() })
    const input = await screen.findByPlaceholderText(/让梦马帮你/)
    fireEvent.change(input, { target: { value: '下一场' } })
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    await act(async () => { openAgentPanel() })
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(fetchFn.mock.calls.some(([url]) => String(url).endsWith('/agent/chat'))).toBe(false)

    await act(async () => { confirmState(jsonResponse({ running: true, version: 1 })) })
    expect(await screen.findByRole('button', { name: '停止' })).toBeEnabled()
    expect(input).toHaveValue('下一场')
  })

  test('opens the panel from an external agent-open request without sending a prompt', async () => {
    const fetchFn = chatFetch([])
    render(<AppRuntimeContext.Provider value={makeRuntime(fetchFn)}><PiChat /></AppRuntimeContext.Provider>)
    expect(screen.queryByTestId('pi-panel')).toBeNull()

    await act(async () => {
      openAgentPanel()
    })

    expect(await screen.findByTestId('pi-panel')).toBeInTheDocument()
    expect(fetchFn.mock.calls.some(([input]) => String(input).includes('/chat'))).toBe(false)
  })

  test('AI 改写把镜头引用放进 Agent 草稿，手动发送时才提交', async () => {
    const session = makeSession('s-rewrite', '分镜', Date.now())
    const fallback = chatFetch([session])
    const chatBodies: { messages: UIMessage[] }[] = []
    const fetchFn: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/agent/chat')) {
        chatBodies.push(JSON.parse(String(init?.body)))
        return sseResponse([{ type: 'start', messageId: 'a-rewrite' }, { type: 'finish', finishReason: 'stop' }])
      }
      return fallback(input)
    }
    const runtime = {
      ...createTestRuntime(),
      dramaId: 'dreamloom',
      agent: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn },
    }
    const scene = runtime.session.getSceneProjection(runtime.entityStore, 'scene_001')!
    const shot = {
      id: 'shot_rewrite',
      episodeId: scene.episodeId,
      sceneId: scene.sceneId,
      description: '她推开门。',
      order: 0,
      createdAt: 1,
    }
    runtime.session.upsertShot(shot)

    render(<AppRuntimeContext.Provider value={runtime}>
      <CanvasShotCard
        shot={shot}
        number="01"
        imageUrl={null}
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
        onUpload={vi.fn()}
        onDragStart={vi.fn()}
      />
      <PiChat />
    </AppRuntimeContext.Provider>)

    const user = userEvent.setup()
    const openRewrite = async () => {
      await user.click(screen.getByRole('button', { name: '更多' }))
      await user.click(await screen.findByRole('menuitem', { name: 'AI 改写' }))
    }
    await openRewrite()
    const composer = within(await screen.findByTestId('pi-composer'))
    const input = composer.getByRole('textbox')
    const send = composer.getByRole('button', { name: '发送' })
    expect(await composer.findByRole('button', { name: '镜头 1' })).toBeVisible()
    expect(input).toHaveFocus()
    expect(input).toHaveValue('')
    expect(send).toBeDisabled()
    expect(chatBodies).toHaveLength(0)

    await user.type(input, '让她推门前先停顿一下。')
    await user.click(composer.getByRole('button', { name: '移除 镜头 1' }))
    expect(composer.queryByTestId('dl-resource-tag')).toBeNull()
    await openRewrite()
    expect(input).toHaveValue('让她推门前先停顿一下。')
    expect(input).toHaveFocus()
    expect(chatBodies).toHaveLength(0)

    await user.click(send)
    await waitFor(() => expect(chatBodies).toHaveLength(1))
    expect(chatBodies[0]?.messages.at(-1)).toMatchObject({
      role: 'user',
      parts: [
        { type: 'text', text: '让她推门前先停顿一下。' },
        {
          type: 'data-resource-ref',
          data: { role: 'context', ref: { kind: 'shot', id: shot.id, episodeId: shot.episodeId, sceneId: shot.sceneId } },
        },
      ],
    })
    expect(composer.queryByTestId('dl-resource-tag')).toBeNull()
  })

  test('a stage object menu adds a removable draft and sends the clicked object with the prompt', async () => {
    const fallback = chatFetch([makeSession('stage-chat', '布景', Date.now())])
    const chatBodies: { messages: UIMessage[] }[] = []
    const fetchFn: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/agent/chat')) {
        chatBodies.push(JSON.parse(String(init?.body)))
        return sseResponse([{ type: 'start', messageId: 'stage-answer' }, { type: 'finish', finishReason: 'stop' }])
      }
      return fallback(input)
    }
    const runtime = {
      ...createTestRuntime(),
      dramaId: 'dreamloom',
      agent: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn },
    }
    render(<AppRuntimeContext.Provider value={runtime}><PiChat /></AppRuntimeContext.Provider>)

    const [menuItem] = stageObjectMenuItems('dreamloom', 'stage_1', '引用到AI', {
      objectId: 'model:Placed / Chair',
      label: '椅子',
    })
    act(() => menuItem!.onSelect())
    const composer = within(await screen.findByTestId('pi-composer'))
    const input = composer.getByRole('textbox')
    expect(composer.getByRole('button', { name: '椅子' })).toBeVisible()
    expect(input).toHaveFocus()
    expect(chatBodies).toHaveLength(0)

    const user = userEvent.setup()
    await user.type(input, '把椅子向左移')
    await user.click(composer.getByRole('button', { name: '移除 椅子' }))
    expect(composer.queryByTestId('dl-resource-tag')).toBeNull()
    act(() => menuItem!.onSelect())
    expect(input).toHaveValue('把椅子向左移')
    await user.click(composer.getByRole('button', { name: '发送' }))

    await waitFor(() => expect(chatBodies).toHaveLength(1))
    expect(chatBodies[0]?.messages.at(-1)?.parts).toEqual([
      { type: 'text', text: '把椅子向左移' },
      {
        type: 'data-resource-ref',
        data: {
          role: 'context',
          groupId: 'stage-objects',
          ref: {
            v: 1, kind: 'stage-object', id: 'model:Placed / Chair',
            dramaId: 'dreamloom', sceneId: 'stage_1', snapshot: { label: '椅子' },
          },
        },
      },
    ])
  })

  test('the count button expands and collapses its own live queue without opening chat', async () => {
    const chat = chatFetch([])
    const image = { id: 'image-1', kind: 'image', status: 'running', label: '月下的布景' }
    const video = { id: 'video-1', kind: 'video', status: 'queued', label: '车站的开场镜头' }
    let jobs: typeof image[] = []
    const fetchFn: typeof fetch = (input) =>
      String(input) === '/api/dramas/dreamloom/generation-jobs/active'
        ? Promise.resolve(jsonResponse({ jobs }))
        : chat(input)
    const runtime = {
      ...makeRuntime(fetchFn),
      imageGen: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn },
    }

    vi.useFakeTimers()
    try {
      await act(async () => {
        render(<AppRuntimeContext.Provider value={runtime}><PiChat /></AppRuntimeContext.Provider>)
      })
      expect(screen.queryByRole('button', { name: /生成任务队列/ })).toBeNull()
      jobs = [image, video]
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
      const launcher = screen.getByRole('button', { name: '梦马' })
      const trigger = screen.getByRole('button', { name: /生成任务队列.*2/ })
      expect(launcher).not.toContainElement(trigger)
      // 收起时队列气泡锚定在悬浮头像的右上角。
      expect(trigger.closest('.dl-generation-queue')).toHaveClass('right-4', 'bottom-[calc(4rem_+_1.5rem)]')
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('region', { name: '生成任务队列' })).toBeNull()

      await act(async () => { fireEvent.click(trigger) })
      expect(screen.queryByTestId('pi-panel')).toBeNull()
      expect(screen.getByRole('button', { name: '收起生成任务队列' })).toBe(trigger)
      expect(trigger).toHaveAttribute('aria-expanded', 'true')
      const region = screen.getByRole('region', { name: '生成任务队列' })
      expect(trigger).toHaveAttribute('aria-controls', region.id)
      const activeCount = screen.getByText('2 项进行中')
      expect(trigger).not.toContainElement(activeCount)
      await act(async () => { fireEvent.click(activeCount) })
      expect(trigger).toHaveAttribute('aria-expanded', 'true')
      const queue = within(region)
      const [imageRow, videoRow] = queue.getAllByRole('listitem')
      expect(imageRow).toHaveTextContent(/^月下的布景生成中$/)
      expect(videoRow).toHaveTextContent(/^车站的开场镜头排队中$/)

      await act(async () => { fireEvent.click(trigger) })
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('region', { name: '生成任务队列' })).toBeNull()
      expect(screen.getByRole('button', { name: /生成任务队列.*2/ })).toBe(trigger)
      await act(async () => { fireEvent.click(trigger) })

      jobs = [video]
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
      expect(queue.queryByText(image.label)).toBeNull()
      expect(queue.getByText(video.label)).toBeInTheDocument()
      expect(screen.getByText('1 项进行中')).toBeInTheDocument()
      jobs = []
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
      expect(queue.queryByText(video.label)).toBeNull()
      expect(queue.getByText('暂无进行中的任务')).toBeInTheDocument()
      expect(screen.getByText('0 项进行中')).toBeInTheDocument()
      await act(async () => { fireEvent.click(trigger) })
      expect(trigger).not.toBeInTheDocument()

      await act(async () => { fireEvent.click(launcher) })
      expect(screen.getByTestId('pi-panel')).toBeInTheDocument()

      jobs = [image]
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
      const openTrigger = screen.getByRole('button', { name: /生成任务队列.*1/ })
      // 聊天展开后改为锚定聊天面板的右上角,保持同样的相对位置。
      expect(openTrigger.closest('.dl-generation-queue')).toHaveClass('right-4', 'bottom-[calc(60vh_+_1.5rem)]')
      await act(async () => { fireEvent.click(openTrigger) })
      const collapse = screen.getByRole('button', { name: '收起生成任务队列' })
      await act(async () => { fireEvent.keyDown(collapse, { key: 'Escape' }) })
      expect(screen.queryByRole('region', { name: '生成任务队列' })).toBeNull()
      expect(screen.getByTestId('pi-panel')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  test('头像位于标题前、历史入口位于标题右侧，个性化保存到服务端并同步入口', async () => {
    let profile: unknown = { name: '小织', avatarId: 'agent-13' }
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/providers')) return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
      if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions: [] })
      if (url.includes('/preferences/') && init?.method === 'PUT') { profile = JSON.parse(String(init.body)).value; return new Response(null, { status: 204 }) }
      if (url.includes('/preferences/')) return jsonResponse({ value: profile })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(<AppRuntimeContext.Provider value={makeRuntime(fetchFn)}><PiChat /></AppRuntimeContext.Provider>)
    await waitFor(() => expect(screen.getByTestId('agent-chat-avatar')).toHaveAttribute('data-avatar-id', 'agent-13'))
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await screen.findByRole('button', { name: '个性化 Agent' })
    const header = screen.getByTestId('pi-chat-header')
    expect(header.children[0]).toHaveAttribute('aria-label', '个性化 Agent')
    expect(header.children[2]).toHaveAttribute('aria-label', '会话历史')
    fireEvent.click(screen.getByRole('button', { name: '个性化 Agent' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Agent 名称' }), { target: { value: '故事伙伴' } })
    fireEvent.click(screen.getByRole('button', { name: '选择头像 5' }))
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await waitFor(() => expect(screen.getByTestId('agent-header-avatar')).toHaveAttribute('data-avatar-id', 'agent-05'))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(screen.getByTestId('agent-chat-avatar')).toHaveAttribute('data-avatar-id', 'agent-05')
    expect(profile).toEqual({ name: '故事伙伴', avatarId: 'agent-05' })
  })

  test('个性化保存失败时恢复之前的头像', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/providers')) return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
      if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions: [] })
      if (url.includes('/preferences/') && init?.method === 'PUT') return new Response(null, { status: 500 })
      if (url.includes('/preferences/')) return jsonResponse({ value: { name: '小织', avatarId: 'agent-13' } })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(<AppRuntimeContext.Provider value={makeRuntime(fetchFn)}><PiChat /></AppRuntimeContext.Provider>)
    await waitFor(() => expect(screen.getByTestId('agent-chat-avatar')).toHaveAttribute('data-avatar-id', 'agent-13'))
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    fireEvent.click(await screen.findByRole('button', { name: '个性化 Agent' }))
    fireEvent.click(screen.getByRole('button', { name: '选择头像 5' }))
    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await waitFor(() => expect(screen.getByTestId('agent-header-avatar')).toHaveAttribute('data-avatar-id', 'agent-13'))
    expect(screen.getByRole('dialog')).toBeDefined()
  })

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
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    expect(screen.getByTestId('pi-panel')).toBeDefined()
    // 面板展开时浮动入口隐藏,避免两个梦马入口同屏。
    expect(screen.queryByRole('button', { name: '梦马' })).toBeNull()
    // 无历史会话时历史按钮仍可用,展开侧栏显示空态。
    // 侧栏常驻挂载,收起时仍在 DOM(data-state=closed,透明且不响应交互)。
    expect(screen.getByTestId('pi-session-list')).toHaveAttribute('data-state', 'closed')
    expect(screen.getByRole('button', { name: '会话历史' })).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    expect(await screen.findByText('暂无历史会话')).toBeDefined()
    // Escape 先收历史列表,再关整个面板。
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.getByTestId('pi-session-list')).toHaveAttribute('data-state', 'closed'))
    expect(screen.getByTestId('pi-panel')).toBeDefined()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('pi-panel')).not.toBeVisible())
    // 面板关闭后浮动入口恢复。
    expect(screen.getByRole('button', { name: '梦马' })).toBeDefined()
  })

  test('历史列表列出会话,选择后切换 active 会话并收起', async () => {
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
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    // 默认激活第一个会话,其历史消息已被拉取。
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), sessionReadOptions),
    )
    // 打开历史列表并渲染标题。
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    expect(screen.getByRole('button', { name: '会话历史' })).toHaveAttribute('aria-expanded', 'true')
    const first = await screen.findByTestId('pi-session-s1')
    const second = screen.getByTestId('pi-session-s2')
    expect(first.textContent).toContain('剧本讨论')
    expect(second.textContent).toContain('自动分镜')
    // 当前项高亮并勾选。
    expect(first).toHaveAttribute('aria-current', 'true')
    expect(first).toHaveClass('bg-accent', 'text-accent-foreground')
    expect(second).not.toHaveAttribute('aria-current')
    expect(second).not.toHaveClass('text-accent-foreground')
    // 选择另一会话:ChatPanel 按 key remount,改为拉取新会话的消息;侧栏收起。
    fireEvent.click(within(second).getByRole('button', { name: '自动分镜' }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s2/messages'), sessionReadOptions),
    )
    expect(screen.getByTestId('pi-session-list')).toHaveAttribute('data-state', 'closed')
    expect(screen.getByRole('button', { name: '会话历史' })).toHaveAttribute('aria-expanded', 'false')
  })

  test('历史列表显示运行中和未读状态,打开会话后清除未读', async () => {
    const running = makeSession('s-running', '正在搭建', 10, true)
    const unread = makeSession('s-unread', '自动分镜', 20)
    localStorage.setItem(agentSeenStorageKey('dreamloom'), JSON.stringify({ 's-unread': 1 }))
    const fetchFn = chatFetch([running, unread])
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s-running/messages'), sessionReadOptions),
    )
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))

    const runningItem = await screen.findByTestId('pi-session-s-running')
    const runningStatus = within(runningItem).getByTestId('pi-session-running-s-running')
    expect(runningStatus).toHaveAttribute('aria-label', '运行中')
    expect(runningStatus.querySelector('svg')).toHaveClass('animate-spin')
    const unreadItem = screen.getByTestId('pi-session-s-unread')
    expect(within(unreadItem).getByTestId('pi-session-unread-s-unread')).toHaveAttribute('aria-label', '新消息')

    fireEvent.click(within(unreadItem).getByRole('button', { name: '自动分镜' }))
    await waitFor(() => expect(screen.queryByTestId('pi-session-unread-s-unread')).toBeNull())
    expect(JSON.parse(localStorage.getItem(agentSeenStorageKey('dreamloom'))!)).toMatchObject({ 's-unread': 20 })
  })

  test('顶部显示当前会话标题,切换历史会话后同步更新', async () => {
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
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await waitFor(() => expect(screen.getByTestId('pi-chat-title').textContent).toBe('剧本讨论'))
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    fireEvent.click(
      within(await screen.findByTestId('pi-session-s2')).getByRole('button', { name: '自动分镜' }),
    )
    await waitFor(() => expect(screen.getByTestId('pi-chat-title').textContent).toBe('自动分镜'))
  })

  test('保留原会话的待发队列，切回后才发送', async () => {
    const first = makeSession('s1', '剧本讨论', 1)
    const second = makeSession('s2', '自动分镜', 2)
    const fallback = chatFetch([first, second])
    const requests: { sessionId: string; messages: UIMessage[] }[] = []
    let running = true
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('/s1/messages')) return jsonResponse({ messages: [], running, version: running ? 1 : 2 })
      if (url.endsWith('/agent/chat')) {
        requests.push(JSON.parse(String(init?.body)))
        return sseResponse([
          { type: 'start', messageId: 'queued-reply' },
          { type: 'finish', finishReason: 'stop' },
        ])
      }
      return fallback(input)
    }
    render(<AppRuntimeContext.Provider value={makeRuntime(fetchFn)}><PiChat /></AppRuntimeContext.Provider>)
    await act(async () => { openAgentPanel() })
    const composer = await screen.findByPlaceholderText(/让梦马帮你/)
    fireEvent.change(composer, { target: { value: '留在剧本讨论' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    expect(within(screen.getByRole('region', { name: '消息队列' })).getByText('留在剧本讨论')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    fireEvent.click(within(await screen.findByTestId('pi-session-s2')).getByRole('button', { name: '自动分镜' }))
    await screen.findByRole('button', { name: '发送' })
    expect(screen.queryByRole('region', { name: '消息队列' })).toBeNull()
    expect(requests).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    fireEvent.click(within(await screen.findByTestId('pi-session-s1')).getByRole('button', { name: '剧本讨论' }))
    const queue = await screen.findByRole('region', { name: '消息队列' })
    expect(within(queue).getByText('留在剧本讨论')).toBeInTheDocument()
    expect(requests).toHaveLength(0)

    running = false
    await waitFor(() => expect(requests).toEqual([expect.objectContaining({
      sessionId: 's1',
      messages: [expect.objectContaining({ parts: [{ type: 'text', text: '留在剧本讨论' }] })],
    })]), { timeout: 3000 })
  })

  test('新会话顶部显示占位标题,不显示上一个会话标题', async () => {
    const sessions = [makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0))]
    const fetchFn = chatFetch(sessions)
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await waitFor(() => expect(screen.getByTestId('pi-chat-title').textContent).toBe('剧本讨论'))
    fireEvent.click(screen.getByRole('button', { name: '新会话' }))
    await waitFor(() => expect(screen.getByTestId('pi-chat-title').textContent).toBe('新会话'))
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
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    // 组标题:今天/昨天/7 天内 + 更早的月份组;30 天内为空不产出。
    await screen.findByText('今天')
    expect(screen.getByText('昨天')).toBeDefined()
    expect(screen.getByText('7 天内')).toBeDefined()
    // 月份组走 i18n 模板(zh:「{{y}} 年 {{m}} 月」)。
    expect(screen.getByText(`${oldDate.getFullYear()} 年 ${oldDate.getMonth() + 1} 月`)).toBeDefined()
    expect(screen.queryByText('30 天内')).toBeNull()
    // 条目只显示标题(操作按钮无文本),不再渲染具体时间行。
    for (const [id, title] of [
      ['s-now', '今天聊的'],
      ['s-yest', '昨天聊的'],
      ['s-week', '这周聊的'],
      ['s-old', '很久以前聊的'],
    ] as const) {
      const item = screen.getByTestId(`pi-session-${id}`)
      expect(item.textContent).toBe(title)
      expect(within(item).getByRole('button', { name: `会话操作:${title}` })).toBeDefined()
      expect(within(item).queryByRole('button', { name: /删除/ })).toBeNull()
    }
  })

  test('会话操作菜单提供重命名、置顶、归档,没有删除', async () => {
    const sessions = [
      makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0)),
      makeSession('s2', '自动分镜', Date.UTC(2026, 8, 15, 9, 30)),
    ]
    const patches: { id: string; patch: Record<string, unknown> }[] = []
    const fetchFn = sessionFetch(sessions, (id, patch) => patches.push({ id, patch }))
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), sessionReadOptions),
    )
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    fireEvent.click(
      within(await screen.findByTestId('pi-session-s2')).getByRole('button', {
        name: '会话操作:自动分镜',
      }),
    )
    expect(await screen.findByRole('menuitem', { name: '重命名' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: '置顶' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: '归档' })).toBeDefined()
    expect(screen.queryByRole('menuitem', { name: /删除/ })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: '置顶' }))
    await waitFor(() => expect(patches).toContainEqual({ id: 's2', patch: { pinned: true } }))
    expect(await screen.findByText('置顶')).toBeDefined()
    expect(
      fetchFn.mock.calls.some(([, init]) => init?.method === 'DELETE'),
    ).toBe(false)
  })

  test('重命名会话:内联输入提交 PATCH 并更新列表标题', async () => {
    const sessions = [
      makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0)),
      makeSession('s2', '自动分镜', Date.UTC(2026, 8, 15, 9, 30)),
    ]
    const patches: { id: string; patch: Record<string, unknown> }[] = []
    const fetchFn = sessionFetch(sessions, (id, patch) => patches.push({ id, patch }))
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), sessionReadOptions),
    )
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    fireEvent.click(
      within(await screen.findByTestId('pi-session-s1')).getByRole('button', {
        name: '会话操作:剧本讨论',
      }),
    )
    fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
    const input = await screen.findByRole('textbox', { name: '会话标题' })
    expect(input).toHaveAttribute('autocomplete', 'off')
    expect(input).toHaveAttribute('autocorrect', 'off')
    expect(input).toHaveAttribute('spellcheck', 'false')
    fireEvent.change(input, { target: { value: '重命名后的标题' } })
    fireEvent.blur(input)
    await waitFor(() =>
      expect(patches).toContainEqual({ id: 's1', patch: { title: '重命名后的标题' } }),
    )
    expect(await screen.findByText('重命名后的标题')).toBeDefined()
  })

  test('归档会话后从活动列表移出,可在已归档分组中取消归档', async () => {
    const sessions = [
      makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0)),
      makeSession('s2', '自动分镜', Date.UTC(2026, 8, 15, 9, 30)),
    ]
    const patches: { id: string; patch: Record<string, unknown> }[] = []
    const fetchFn = sessionFetch(sessions, (id, patch) => patches.push({ id, patch }))
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), sessionReadOptions),
    )
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    fireEvent.click(
      within(await screen.findByTestId('pi-session-s2')).getByRole('button', {
        name: '会话操作:自动分镜',
      }),
    )
    fireEvent.click(await screen.findByRole('menuitem', { name: '归档' }))
    await waitFor(() => expect(patches).toContainEqual({ id: 's2', patch: { archived: true } }))
    expect(screen.queryByTestId('pi-session-s2')).toBeNull()
    const archivedToggle = await screen.findByTestId('pi-session-archived-toggle')
    expect(archivedToggle.textContent).toContain('已归档')
    fireEvent.click(archivedToggle)
    const archivedItem = await screen.findByTestId('pi-session-s2')
    expect(archivedItem).toBeDefined()
    fireEvent.click(within(archivedItem).getByRole('button', { name: '会话操作:自动分镜' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '取消归档' }))
    await waitFor(() => expect(patches).toContainEqual({ id: 's2', patch: { archived: false } }))
    await waitFor(() => expect(screen.queryByTestId('pi-session-archived-toggle')).toBeNull())
    expect(screen.getByTestId('pi-session-s2')).toBeDefined()
  })

  test('归档当前会话后切到空白新会话', async () => {
    const sessions = [
      makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0)),
      makeSession('s2', '自动分镜', Date.UTC(2026, 8, 15, 9, 30)),
    ]
    const fetchFn = sessionFetch(sessions)
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), sessionReadOptions),
    )
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    fireEvent.click(
      within(await screen.findByTestId('pi-session-s1')).getByRole('button', {
        name: '会话操作:剧本讨论',
      }),
    )
    fireEvent.click(await screen.findByRole('menuitem', { name: '归档' }))
    expect(await screen.findByTestId('pi-session-archived-toggle')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '会话历史' }))
    await waitFor(() => expect(screen.getByTestId('pi-chat-title').textContent).toBe('新会话'))
    expect(screen.getByTestId('pi-session-s2')).not.toHaveAttribute('aria-current')
  })

  test('新会话不落盘:点击只切到空白信息流,不产生服务端会话', async () => {
    const sessions = [makeSession('s1', '剧本讨论', Date.UTC(2026, 8, 14, 10, 0))]
    const fetchFn = chatFetch(sessions)
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await waitFor(() =>
      expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining('/sessions/s1/messages'), sessionReadOptions),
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
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await waitFor(() => expect(screen.getByText(/未配置模型/).id).toBeDefined())
    expect(screen.getByText(/DEEPSEEK_API_KEY \/ OPENAI_API_KEY \/ ANTHROPIC_API_KEY \/ KIMI_API_KEY/)).toBeDefined()
  })

  test('remembers the model picked before the first message and lets the user switch it afterward', async () => {
    const user = userEvent.setup()
    const baseSession = makeSession('model-session', '模型会话', Date.now())
    let savedSession: AgentSessionDto | undefined
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/providers')) return jsonResponse({
        defaultProvider: 'default',
        providers: [
          { id: 'alternate', label: 'Alternate provider', capabilities: { models: ['alternate-model'], toolCalling: true } },
          { id: 'default', label: 'Default provider', capabilities: { models: ['default-model', 'secondary-model'], toolCalling: true } },
        ],
      })
      if (url.endsWith('/sessions') && init?.method !== 'POST') {
        return jsonResponse({ sessions: savedSession ? [savedSession] : [] })
      }
      if (init?.method && (url.endsWith('/sessions') || url.endsWith('/sessions/model-session'))) {
        const { modelSelection } = JSON.parse(String(init.body))
        savedSession = { ...baseSession, ...modelSelection, modelSelection }
        return jsonResponse({ session: savedSession })
      }
      if (url.endsWith('/agent/chat')) return sseResponse([{ type: 'finish', finishReason: 'stop' }])
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    })
    const panel = (
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <PiChat />
      </AppRuntimeContext.Provider>
    )
    const { unmount } = render(panel)
    fireEvent.click(screen.getByRole('button', { name: '梦马' }))
    const picker = await screen.findByRole('combobox', { name: '选择模型' })
    expect(picker).toHaveTextContent('default-model')
    await user.click(picker)
    expect(await screen.findByRole('option', { name: 'default-model' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('option', { name: '使用默认模型' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('option', { name: 'alternate-model' }))
    expect(picker).toHaveTextContent('alternate-model')
    expect(fetchFn.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)

    fireEvent.change(screen.getByPlaceholderText(/让梦马帮你/), { target: { value: '写一场戏' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(fetchFn).toHaveBeenCalledWith(
      '/api/dramas/dreamloom/agent/sessions',
      expect.objectContaining({ method: 'POST', body: '{"modelSelection":{"provider":"alternate","model":"alternate-model"}}' }),
    ))
    await screen.findByRole('button', { name: '发送' })
    expect(picker).toHaveTextContent('alternate-model')
    await user.click(picker)
    expect(await screen.findByRole('option', { name: 'alternate-model' })).toHaveAttribute('aria-selected', 'true')
    const defaultOption = screen.getByRole('option', { name: 'default-model' })
    expect(defaultOption).toHaveAttribute('aria-selected', 'false')
    await user.click(defaultOption)
    await waitFor(() => expect(picker).toHaveTextContent('default-model'))
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/dramas/dreamloom/agent/sessions/model-session',
      expect.objectContaining({ method: 'PATCH', body: '{"modelSelection":null}' }),
    )
    unmount()
    render(panel)
    fireEvent.click(screen.getByRole('button', { name: '梦马' }))
    const restored = await screen.findByRole('combobox', { name: '选择模型' })
    await user.click(restored)
    expect(await screen.findByRole('option', { name: 'default-model' })).toHaveAttribute('aria-selected', 'true')
  })

  test('refreshes enabled models after Settings and blocks a saved disabled selection until it is changed', async () => {
    const user = userEvent.setup()
    let models = ['main-model', 'retired-model']
    let session: AgentSessionDto = {
      ...makeSession('model-session', '模型会话', Date.now()),
      provider: 'gateway',
      model: 'retired-model',
      modelSelection: { provider: 'gateway', model: 'retired-model' },
    }
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/providers')) return jsonResponse({
        defaultProvider: 'gateway',
        providers: [{ id: 'gateway', label: 'Gateway', capabilities: { models, toolCalling: true } }],
      })
      if (url.endsWith('/sessions')) return jsonResponse({ sessions: [session] })
      if (url.endsWith('/sessions/model-session') && init?.method === 'PATCH') {
        const { modelSelection } = JSON.parse(String(init.body))
        session = { ...session, ...modelSelection, modelSelection }
        return jsonResponse({ session })
      }
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    })
    const navigate = (hash: string) => act(() => {
      history.replaceState(null, '', hash || location.pathname)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    const previousHash = location.hash
    try {
      navigate('#/dramas/dreamloom/script')
      render(<AppRuntimeContext.Provider value={makeRuntime(fetchFn)}><PiChat /></AppRuntimeContext.Provider>)
      fireEvent.click(screen.getByRole('button', { name: '梦马' }))
      const picker = await screen.findByRole('combobox', { name: '选择模型' })
      await waitFor(() => expect(picker).toHaveTextContent('retired-model'))
      const input = screen.getByPlaceholderText(/让梦马帮你/)
      const send = screen.getByRole('button', { name: '发送' })
      fireEvent.change(input, { target: { value: '保留草稿' } })
      expect(send).toBeEnabled()

      navigate('#/settings')
      models = ['main-model', 'second-model']
      navigate('#/dramas/dreamloom/script')

      await waitFor(() => expect(picker).toHaveAttribute('aria-invalid', 'true'))
      expect(input).toHaveValue('保留草稿')
      expect(send).toBeDisabled()
      fireEvent.keyDown(input, { key: 'Enter' })
      expect(fetchFn.mock.calls.some(([url]) => String(url).endsWith('/agent/chat'))).toBe(false)

      await user.click(picker)
      expect(await screen.findByRole('option', { name: 'main-model' })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: 'retired-model' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('option', { name: 'second-model' }))
      await waitFor(() => expect(send).toBeEnabled())
      expect(picker).toHaveTextContent('second-model')
      expect(session.modelSelection).toEqual({ provider: 'gateway', model: 'second-model' })
    } finally {
      navigate(previousHash)
    }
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

  test('自动导入和手动消息共用同一个发送顺序', async () => {
    const session = makeSession('s-sketches', '导入草图', Date.now())
    const fallback = chatFetch([])
    const sent: string[] = []
    const replies: ReadableStreamDefaultController<UIMessageChunk>[] = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/agent/sessions') && init?.method === 'POST') return jsonResponse({ session })
      if (url.endsWith('/agent/chat')) {
        const { messages } = JSON.parse(String(init?.body)) as { messages: UIMessage[] }
        const text = messages.at(-1)?.parts.find((part) => part.type === 'text')?.text
        sent.push(text!)
        return createUIMessageStreamResponse({
          stream: new ReadableStream<UIMessageChunk>({
            start(controller) {
              replies.push(controller)
              controller.enqueue({ type: 'start', messageId: `reply-${replies.length}` })
            },
          }),
        })
      }
      return fallback(input)
    })
    render(<AppRuntimeContext.Provider value={makeRuntime(fetchFn)}><PiChat /></AppRuntimeContext.Provider>)

    await act(async () => { requestAgentPrompt('导入第一卷草图') })
    await waitFor(() => expect(sent).toEqual(['导入第一卷草图']))
    await act(async () => {
      requestAgentPrompt('导入第二卷草图')
      requestAgentPrompt('导入第三卷草图')
    })
    const composer = screen.getByPlaceholderText(/让梦马帮你/)
    fireEvent.change(composer, { target: { value: '检查导入结果' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    expect(sent).toEqual(['导入第一卷草图'])

    for (const [index, prompt] of ['导入第二卷草图', '导入第三卷草图', '检查导入结果'].entries()) {
      await act(async () => {
        replies[index]!.enqueue({ type: 'finish', finishReason: 'stop' })
        replies[index]!.close()
      })
      await waitFor(() => expect(sent[index + 1]).toBe(prompt))
    }
    await act(async () => {
      replies[3]!.enqueue({ type: 'finish', finishReason: 'stop' })
      replies[3]!.close()
    })
    expect(sent).toEqual(['导入第一卷草图', '导入第二卷草图', '导入第三卷草图', '检查导入结果'])
  })

  test('收起自动分镜会话后继续接收流式回复，重开显示最新进度', async () => {
    const prompt = '请为当前场景自动分镜'
    const session = makeSession('s-storyboard', '自动分镜', Date.now())
    const fallback = chatFetch([])
    let stream!: ReadableStreamDefaultController<UIMessageChunk>
    let signal: AbortSignal | null | undefined
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/agent/sessions') && init?.method === 'POST') return jsonResponse({ session })
      if (url.endsWith('/agent/sessions/s-storyboard/title') && init?.method === 'POST') return jsonResponse({ session })
      if (url.endsWith('/agent/chat')) {
        signal = init?.signal
        return createUIMessageStreamResponse({
          stream: new ReadableStream<UIMessageChunk>({
            start(controller) {
              stream = controller
              stream.enqueue({ type: 'start', messageId: 'storyboard-response' })
              stream.enqueue({ type: 'start-step' })
            },
          }),
        })
      }
      return fallback(input)
    })
    render(<AppRuntimeContext.Provider value={makeRuntime(fetchFn)}><PiChat /></AppRuntimeContext.Provider>)

    await act(async () => { requestAgentPrompt(prompt) })
    await screen.findByText(prompt)
    await waitFor(() => expect(signal?.aborted).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('button', { name: '停止' })).toBeNull()
    expect(signal?.aborted).toBe(false)

    const transcript = screen.getByTestId('dl-message-scroll')
    const changed = vi.fn()
    const observer = new MutationObserver(changed)
    observer.observe(transcript, { subtree: true, childList: true, characterData: true })
    await act(async () => {
      stream.enqueue({ type: 'reasoning-start', id: 'reasoning' })
      stream.enqueue({ type: 'reasoning-delta', id: 'reasoning', delta: '先梳理场景动作。' })
      stream.enqueue({ type: 'reasoning-end', id: 'reasoning' })
      stream.enqueue({ type: 'text-start', id: 'reply' })
      stream.enqueue({ type: 'text-delta', id: 'reply', delta: '已梳理镜头。' })
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    observer.disconnect()
    expect(changed).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    expect(screen.getByText(prompt)).toBeVisible()
    expect(await screen.findByText('已梳理镜头。')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '展开思考过程' }))
    expect(screen.getByText('先梳理场景动作。')).toBeVisible()
    expect(screen.getByRole('button', { name: '停止' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    await act(async () => {
      stream.enqueue({ type: 'text-delta', id: 'reply', delta: '分镜已完成。' })
      stream.enqueue({ type: 'text-end', id: 'reply' })
      stream.enqueue({ type: 'finish-step' })
      stream.enqueue({ type: 'finish', finishReason: 'stop' })
      stream.close()
    })
    await waitFor(() => expect(fetchFn).toHaveBeenCalledWith(
      expect.stringContaining('/sessions/s-storyboard/messages'),
      sessionReadOptions,
    ))
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    expect(await screen.findByText('已梳理镜头。分镜已完成。')).toBeVisible()
    expect(screen.queryByRole('button', { name: '停止' })).toBeNull()
    expect(fetchFn.mock.calls.filter(([input]) => String(input).endsWith('/agent/chat'))).toHaveLength(1)
  })

  test('欢迎页 Prompt Bar 进入剧本页、打开 Agent 对话并发送创作意图', async () => {
    const chatBodies: Array<{
      messages?: Array<{ role: string; parts: Array<{ type: string; text?: string; filename?: string; mediaType?: string; url?: string }> }>
    }> = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/providers')) {
        return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
      }
      if (url.includes('/agent/chat')) {
        chatBodies.push(JSON.parse(String(init?.body)))
        return sseResponse([
          { type: 'start', messageId: 'a1' },
          { type: 'start-step' },
          { type: 'text-start', id: 't1' },
          { type: 'text-delta', id: 't1', delta: '我会先构思故事。' },
          { type: 'text-end', id: 't1' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ])
      }
      if (url.endsWith('/agent/sessions') && init?.method === 'POST') {
        return jsonResponse({ session: makeSession('s-start', '新剧目构思', Date.now()) })
      }
      if (url.endsWith('/agent/sessions/s-start/title') && init?.method === 'POST') {
        return jsonResponse({ session: makeSession('s-start', '新剧目构思', Date.now()) })
      }
      if (url.endsWith('/agent/sessions/s-start/attachments') && init?.method === 'POST') {
        const file = (init.body as FormData).get('file') as File
        expect(file.name).toBe('reference.txt')
        return jsonResponse({
          attachment: {
            id: 'att-start',
            originalName: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            createdAt: Date.now(),
            downloadUrl: '/api/dramas/dreamloom/agent/sessions/s-start/attachments/att-start/content',
          },
        })
      }
      if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (url.includes('/agent/sessions/')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <WritingStartView dramaName="暗河" medium="series" />
        <PiChat />
      </AppRuntimeContext.Provider>,
    )

    const input = screen.getByRole('textbox', { name: '向 Agent 描述你的创作想法' })
    fireEvent.change(screen.getByLabelText('选择附件'), {
      target: { files: [new File(['重逢于旧车站'], 'reference.txt', { type: 'text/plain' })] },
    })
    fireEvent.change(input, { target: { value: '帮我写一个雨夜重逢的开场' } })
    fireEvent.click(screen.getByRole('button', { name: '发送到 Agent' }))

    expect(location.hash).toBe('#/dramas/dreamloom/script')
    expect(await screen.findByTestId('pi-panel')).toBeDefined()
    await waitFor(() => expect(chatBodies).toHaveLength(1))
    expect(chatBodies[0]?.messages?.at(-1)).toMatchObject({
      role: 'user',
      parts: [
        { type: 'text', text: '帮我写一个雨夜重逢的开场' },
        {
          type: 'file',
          filename: 'reference.txt',
          mediaType: 'text/plain',
          url: '/api/dramas/dreamloom/agent/sessions/s-start/attachments/att-start/content',
        },
      ],
    })
  })

  test('欢迎页仅附件也能打开 Agent 对话并上传', async () => {
    const chatBodies: Array<{
      messages?: Array<{ role: string; parts: Array<{ type: string; filename?: string }> }>
    }> = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/providers')) {
        return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
      }
      if (url.includes('/agent/chat')) {
        chatBodies.push(JSON.parse(String(init?.body)))
        return sseResponse([
          { type: 'start', messageId: 'a-file-only' },
          { type: 'start-step' },
          { type: 'text-start', id: 't-file-only' },
          { type: 'text-delta', id: 't-file-only', delta: '我会先阅读附件。' },
          { type: 'text-end', id: 't-file-only' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ])
      }
      if (url.endsWith('/agent/sessions') && init?.method === 'POST') {
        return jsonResponse({ session: makeSession('s-file-only', '附件构思', Date.now()) })
      }
      if (url.endsWith('/agent/sessions/s-file-only/attachments') && init?.method === 'POST') {
        const file = (init.body as FormData).get('file') as File
        return jsonResponse({
          attachment: {
            id: 'att-file-only',
            originalName: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            createdAt: Date.now(),
            downloadUrl: '/api/dramas/dreamloom/agent/sessions/s-file-only/attachments/att-file-only/content',
          },
        })
      }
      if (url.endsWith('/agent/sessions/s-file-only/title') && init?.method === 'POST') {
        return jsonResponse({ session: makeSession('s-file-only', '附件构思', Date.now()) })
      }
      if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (url.includes('/agent/sessions/')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <WritingStartView dramaName="暗河" medium="series" />
        <PiChat />
      </AppRuntimeContext.Provider>,
    )

    fireEvent.change(screen.getByLabelText('选择附件'), {
      target: { files: [new File(['故事发生在旧车站'], 'reference.txt', { type: 'text/plain' })] },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送到 Agent' }))

    expect(await screen.findByTestId('pi-panel')).toBeDefined()
    await waitFor(() => expect(chatBodies).toHaveLength(1))
    expect(chatBodies[0]?.messages?.at(-1)?.parts).toContainEqual({
      type: 'file',
      filename: 'reference.txt',
      mediaType: 'text/plain',
      url: '/api/dramas/dreamloom/agent/sessions/s-file-only/attachments/att-file-only/content',
    })
  })

  test('新会话激活后保留包含服务端工具结果的首轮回复', async () => {
    let chatCalls = 0
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/providers')) {
        return jsonResponse({ providers: [{ id: 'mock', capabilities: { models: ['m'], toolCalling: true } }], defaultProvider: 'mock' })
      }
      if (url.includes('/agent/chat')) {
        chatCalls += 1
        return sseResponse([
          { type: 'start', messageId: 'a1' },
          { type: 'start-step' },
          { type: 'tool-input-available', toolCallId: 'read-1', toolName: 'read_script', input: {} },
          { type: 'tool-output-available', toolCallId: 'read-1', output: { episodes: [] } },
          { type: 'finish-step' },
          { type: 'start-step' },
          { type: 'text-start', id: 't2' },
          { type: 'text-delta', id: 't2', delta: '读取完成' },
          { type: 'text-end', id: 't2' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ])
      }
      if (url.endsWith('/agent/sessions') && init?.method === 'POST') {
        return jsonResponse({ session: makeSession('s-new', '新会话', Date.now()) })
      }
      if (url.endsWith('/agent/sessions')) return jsonResponse({ sessions: [] })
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
    fireEvent.click(screen.getByRole('button', { name: /梦马/ }))
    await screen.findByPlaceholderText(/梳理故事与分镜/)
    fireEvent.change(screen.getByPlaceholderText(/梳理故事与分镜/), {
      target: { value: '读一下剧本' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await screen.findByText('读取完成')
    await waitFor(() => expect(fetchFn).toHaveBeenCalledWith(
      expect.stringContaining('/sessions/s-new/messages'),
      sessionReadOptions,
    ))
    expect(screen.getByText('读取完成')).toBeDefined()
    expect(chatCalls).toBe(1)
  })
})
