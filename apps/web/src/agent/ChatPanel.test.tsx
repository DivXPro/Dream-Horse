import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createUIMessageStreamResponse } from 'ai'
import type { UIMessage, UIMessageChunk } from 'ai'
import type { DramaResourceRefPart, TodoList } from '@dreamloom/script-core'
import { toast } from 'sonner'
import { initI18n } from '../i18n/index.js'
import { ChatPanel } from './ChatPanel.js'
import { pastedTextData } from './pasted-text.js'
import { clearSelectionContext, publishSelectionContext } from './selection-context.js'
import {
  clearDiffRequest,
  setActiveDiffBatch,
  useDiffRequest,
} from './history/diff-request.js'
import {
  clearSelectionRequest,
  useSelectionRequest,
} from '../views/selection-request.js'
import type { HistoryRecorder } from './history/recorder.js'
import type { HistoryBatchSummary } from './history/api.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import { AGENT_PROMPT_EVENT } from './prompt-request.js'
import type { AgentPromptRequest } from './prompt-request.js'
import { ProductionFlowContext } from '../production/flow-context.js'
import type { ProductionFlowContextValue } from '../production/flow-context.js'
import { RollFlowNode } from '../production/nodes.js'
import { ReactFlow } from '@xyflow/react'

vi.mock('@xyflow/system', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    getNodeDimensions: () => ({ width: 760, height: 300 }),
    getViewportForBounds: () => ({ x: 0, y: 0, zoom: 1 }),
  }
})

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

// 平滑吐字在慢速 CI 上首字可能超过默认 1s,聊天文本断言统一放宽。
const findAssistantText = (text: string) =>
  screen.findByText(text, {}, { timeout: 5000 })

afterEach(() => {
  cleanup()
  // 待发选区与选区请求都是模块级 store:不清掉会溜到本文件的下一个用例。
  clearSelectionContext()
  clearSelectionRequest()
  clearDiffRequest()
  setActiveDiffBatch(null)
})

afterEach(() => {
  window.location.hash = ''
})

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

function makeRuntime(fetchFn: typeof fetch): AppRuntime {
  const runtime = createTestRuntime()
  Object.assign(runtime.session, { getContentLanguage: () => 'en' })
  return {
    ...runtime,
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

/** 一条最小可用 SSE:UI message stream 的 start/text/finish 序列。 */
function sseChatResponse(text = '你好'): Response {
  return sseResponse([
    { type: 'start', messageId: 'a1' },
    { type: 'start-step' },
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: text },
    { type: 'text-end', id: 't1' },
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'stop' },
  ])
}

function sseReadScriptResponse(): Response {
  return sseResponse([
    { type: 'start', messageId: 'a1' },
    { type: 'start-step' },
    { type: 'tool-input-available', toolCallId: 'read-1', toolName: 'read_script', input: {} },
    { type: 'tool-output-available', toolCallId: 'read-1', output: { episodes: [] } },
    { type: 'finish-step' },
    { type: 'start-step' },
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: '分镜完成' },
    { type: 'text-end', id: 't1' },
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'stop' },
  ])
}

function transcriptSaveErrorResponse(): Response {
  return sseResponse([
    { type: 'start', messageId: 'a1' },
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: '你好' },
    { type: 'text-end', id: 't1' },
    { type: 'error', errorText: 'AGENT_TRANSCRIPT_SAVE_FAILED' },
  ])
}

function renderPanel(
  fetchFn: typeof fetch,
  sessionId: string | null = 's1',
  ensureSession: () => Promise<{ id: string }> = vi.fn(async () => ({ id: 's1' })),
) {
  const activateSession = vi.fn()
  render(
    <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
      <ChatPanel
        agent={{ baseUrl: '/api', dramaId: 'dreamloom', fetchFn }}
        sessionId={sessionId}
        ensureSession={ensureSession}
        activateSession={activateSession}
      />
    </AppRuntimeContext.Provider>,
  )
  return { ensureSession, activateSession }
}

function typeAndSend(text: string) {
  fireEvent.change(screen.getByPlaceholderText(/让梦马帮你/), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: '发送' }))
}

function restoredTranscript(todos: TodoList, text: string): UIMessage[] {
  return [
    { id: 'restored-user', role: 'user', parts: [{ type: 'text', text: '搭建场景' }] },
    { id: 'restored-assistant', role: 'assistant', parts: [
      { type: 'text', text },
      { type: 'tool-write_todos', toolCallId: 'restored-plan', state: 'output-available', input: { todos }, output: { todos } },
    ] },
  ]
}

describe('ChatPanel', () => {
  test('sends a follow-up to the active turn and reloads its persisted position', async () => {
    let controller!: ReadableStreamDefaultController<UIMessageChunk>
    let steered: UIMessage | undefined
    let acceptSteer!: () => void
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/steer')) {
        steered = (JSON.parse(String(init?.body)) as { message: UIMessage }).message
        await new Promise<void>((resolve) => { acceptSteer = resolve })
        return new Response(null, { status: 204 })
      }
      if (url.endsWith('/messages')) return jsonResponse({ messages: steered ? [
        { id: 'user', role: 'user', parts: [{ type: 'text', text: '检查画布' }] },
        { id: 'first', role: 'assistant', parts: [{ type: 'text', text: '正在检查' }] },
        steered,
        { id: 'second', role: 'assistant', parts: [{ type: 'text', text: '已调整' }] },
      ] : [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (!url.endsWith('/agent/chat')) return jsonResponse({ batches: [] })
      return createUIMessageStreamResponse({
        headers: { 'x-dreamloom-agent-turn': 'turn-1' },
        stream: new ReadableStream<UIMessageChunk>({ start(stream) {
          controller = stream
          stream.enqueue({ type: 'start', messageId: 'first' })
        } }),
      })
    }
    renderPanel(fetchFn)
    const composer = await screen.findByPlaceholderText(/让梦马帮你/)
    typeAndSend('检查画布')
    await waitFor(() => expect(controller).toBeDefined())
    await act(async () => {
      controller.enqueue({ type: 'start-step' })
      controller.enqueue({ type: 'text-start', id: 'before' })
      controller.enqueue({ type: 'text-delta', id: 'before', delta: '正在检查' })
      controller.enqueue({ type: 'text-end', id: 'before' })
    })
    await findAssistantText('正在检查')
    fireEvent.change(composer, { target: { value: '改用蓝色' } })
    fireEvent.click(screen.getByRole('button', { name: '调整当前任务' }))
    await waitFor(() => expect(steered?.parts).toEqual([{ type: 'text', text: '改用蓝色' }]))
    const transcript = screen.getByTestId('dl-message-scroll')
    expect(within(transcript).getByText('改用蓝色')).toBeInTheDocument()
    await act(async () => {
      acceptSteer()
      controller.enqueue({ type: 'finish-step' })
      controller.enqueue({ type: 'start-step' })
      controller.enqueue({ type: 'text-start', id: 'after' })
      controller.enqueue({ type: 'text-delta', id: 'after', delta: '已调整' })
      controller.enqueue({ type: 'text-end', id: 'after' })
    })
    await findAssistantText('已调整')
    await waitFor(() => {
      const text = transcript.textContent ?? ''
      expect(text.indexOf('正在检查')).toBeLessThan(text.indexOf('改用蓝色'))
      expect(text.indexOf('改用蓝色')).toBeLessThan(text.indexOf('已调整'))
    })
    await act(async () => {
      controller.enqueue({ type: 'finish', finishReason: 'stop' })
      controller.close()
    })
    expect(await screen.findByText('改用蓝色')).toBeInTheDocument()
    expect(await screen.findByText('已调整')).toBeInTheDocument()
  })

  test('keeps a rejected steering message available for retry', async () => {
    let controller!: ReadableStreamDefaultController<UIMessageChunk>
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/steer')) return jsonResponse({ error: { code: 'AGENT_TURN_FINISHED', message: 'finished' } }, 409)
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (!url.endsWith('/agent/chat')) return jsonResponse({ batches: [] })
      return createUIMessageStreamResponse({
        headers: { 'x-dreamloom-agent-turn': 'turn-1' },
        stream: new ReadableStream<UIMessageChunk>({ start(stream) {
          controller = stream
          stream.enqueue({ type: 'start', messageId: 'first' })
        } }),
      })
    }
    renderPanel(fetchFn)
    const composer = await screen.findByPlaceholderText(/让梦马帮你/)
    typeAndSend('检查画布')
    await waitFor(() => expect(controller).toBeDefined())
    fireEvent.change(composer, { target: { value: '改用蓝色' } })
    fireEvent.click(screen.getByRole('button', { name: '调整当前任务' }))
    await waitFor(() => expect(screen.getByText('改用蓝色')).toBeInTheDocument())
    await act(async () => {
      controller.enqueue({ type: 'finish', finishReason: 'stop' })
      controller.close()
    })
    expect(await screen.findByRole('button', { name: '重试' })).toBeInTheDocument()
    expect(screen.getByText('改用蓝色')).toBeInTheDocument()
  })

  test('queues follow-ups by click and Enter, removes a pending message, and sends the rest in order', async () => {
    const sent: UIMessage[] = []
    const replies: ReadableStreamDefaultController<UIMessageChunk>[] = []
    renderPanel(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (!url.endsWith('/agent/chat')) return jsonResponse({ batches: [] })
      const { messages } = JSON.parse(String(init?.body)) as { messages: UIMessage[] }
      sent.push(messages[0]!)
      return createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            replies.push(controller)
            controller.enqueue({ type: 'start', messageId: `reply-${replies.length}` })
          },
        }),
      })
    })
    const composer = await screen.findByPlaceholderText(/让梦马帮你/)
    typeAndSend('检查画布')
    await waitFor(() => expect(replies).toHaveLength(1))

    fireEvent.change(composer, { target: { value: '补充分镜' } })
    expect(screen.queryByRole('button', { name: '停止' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '加入队列' }))
    fireEvent.change(composer, { target: { value: '跳过这条' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    fireEvent.change(composer, { target: { value: '检查对白' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    const transcript = screen.getByTestId('dl-message-scroll')
    expect(within(transcript).getByText('补充分镜')).toBeInTheDocument()
    expect(within(transcript).getByText('跳过这条')).toBeInTheDocument()
    expect(within(transcript).getByText('检查对白')).toBeInTheDocument()
    fireEvent.click(within(transcript).getByRole('button', { name: '取消排队：跳过这条' }))
    expect(within(transcript).queryByText('跳过这条')).toBeNull()
    expect(screen.getByRole('button', { name: '停止' })).toBeEnabled()
    expect(composer).toHaveValue('')
    expect(sent).toHaveLength(1)

    for (const [index, text] of ['补充分镜', '检查对白'].entries()) {
      await act(async () => {
        replies[index]!.enqueue({ type: 'finish', finishReason: 'stop' })
        replies[index]!.close()
      })
      await waitFor(() => expect(sent[index + 1]?.parts).toEqual([{ type: 'text', text }]))
      expect(sent).toHaveLength(index + 2)
    }
    await act(async () => {
      replies[2]!.enqueue({ type: 'finish', finishReason: 'stop' })
      replies[2]!.close()
    })
    expect(screen.queryByRole('region', { name: '消息队列' })).toBeNull()
  })

  test('keeps queued messages available after a failed turn until the user resumes the queue', async () => {
    let failTurn!: () => void
    const sent: UIMessage[] = []
    renderPanel(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (!url.endsWith('/agent/chat')) return jsonResponse({ batches: [] })
      const { messages } = JSON.parse(String(init?.body)) as { messages: UIMessage[] }
      sent.push(messages[0]!)
      if (sent.length > 1) return sseChatResponse('下一条已完成')
      return createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            failTurn = () => {
              controller.enqueue({ type: 'error', errorText: 'AGENT_TRANSCRIPT_SAVE_FAILED' })
              controller.close()
            }
          },
        }),
      })
    })
    const composer = await screen.findByPlaceholderText(/让梦马帮你/)
    typeAndSend('这轮会失败')
    await waitFor(() => expect(failTurn).toBeDefined())
    fireEvent.change(composer, { target: { value: '处理下一条' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    await act(async () => failTurn())

    const resume = await screen.findByRole('button', { name: '重试' })
    expect(sent).toHaveLength(1)
    expect(screen.getByRole('button', { name: '继续' })).toBeEnabled()
    fireEvent.click(resume)
    await findAssistantText('下一条已完成')
    expect(sent[1]?.parts).toEqual([{ type: 'text', text: '处理下一条' }])
  })

  test('retries only the failed upload and preserves the order of queued attachments', async () => {
    const uploads: string[] = []
    const requests: UIMessage[] = []
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments') && init?.method === 'POST') {
        const file = (init.body as FormData).get('file') as File
        const retry = uploads.includes(file.name)
        uploads.push(file.name)
        if (file.name === 'first.txt' && !retry) return jsonResponse({}, 503)
        return jsonResponse({ attachment: {
          id: file.name, originalName: file.name, mimeType: 'text/plain',
          sizeBytes: file.size, createdAt: 1, downloadUrl: `/attachments/${file.name}`,
        } }, 201)
      }
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (!url.endsWith('/agent/chat')) return jsonResponse({ batches: [] })
      requests.push(...JSON.parse(String(init?.body)).messages)
      return sseChatResponse('附件已收到')
    }
    const runtime = makeRuntime(fetchFn)
    render(
      <AppRuntimeContext.Provider value={runtime}>
        <ChatPanel
          agent={runtime.agent!}
          sessionId="s1"
          ensureSession={async () => ({ id: 's1' })}
          activateSession={() => {}}
          pendingPrompt={{
            text: '阅读文件',
            files: [new File(['first'], 'first.txt'), new File(['second'], 'second.txt')],
          }}
        />
      </AppRuntimeContext.Provider>,
    )
    const resume = await screen.findByRole('button', { name: '重试' })
    expect(requests).toHaveLength(0)
    fireEvent.click(resume)
    await findAssistantText('附件已收到')
    expect(uploads).toEqual(['first.txt', 'second.txt', 'first.txt'])
    expect(requests[0]?.parts).toEqual([
      { type: 'text', text: '阅读文件' },
      expect.objectContaining({ type: 'file', filename: 'first.txt' }),
      expect.objectContaining({ type: 'file', filename: 'second.txt' }),
    ])
  })

  test('coalesces bursty stream updates and displays the complete reply when the turn ends', async () => {
    let stream: ReadableStreamDefaultController<UIMessageChunk>
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/agent/chat')) return createUIMessageStreamResponse({
        stream: new ReadableStream({
          start(controller) {
            stream = controller
            controller.enqueue({ type: 'start', messageId: 'a1' })
            controller.enqueue({ type: 'text-start', id: 't1' })
            controller.enqueue({ type: 'text-delta', id: 't1', delta: '画布' })
          },
        }),
      })
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({ batches: [] })
    }
    const runtime = makeRuntime(fetchFn)
    const onRender = vi.fn()
    render(
      <AppRuntimeContext.Provider value={runtime}>
        <Profiler id="chat" onRender={onRender}>
          <ChatPanel
            agent={runtime.agent!}
            sessionId="s1"
            ensureSession={async () => ({ id: 's1' })}
            activateSession={() => {}}
          />
        </Profiler>
      </AppRuntimeContext.Provider>,
    )
    await screen.findByPlaceholderText(/让梦马帮你/)
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    try {
      await act(async () => typeAndSend('检查画布'))
      onRender.mockClear()
      for (const delta of '保持响应直到完成。') {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2)
          stream.enqueue({ type: 'text-delta', id: 't1', delta })
        })
      }
      expect(onRender.mock.calls.length).toBeLessThanOrEqual(2)

      await act(async () => {
        stream.enqueue({ type: 'text-end', id: 't1' })
        stream.enqueue({ type: 'finish', finishReason: 'stop' })
        stream.close()
      })
      expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
    expect(await findAssistantText('画布保持响应直到完成。')).toBeInTheDocument()
  })

  test('recovers running state and updates the feed and Todo List until the turn finishes', async () => {
    let snapshot = {
      running: true, version: 1, activeTurnId: 'recovered-turn',
      messages: restoredTranscript([{ id: 'scene', content: '摆放模型', status: 'in_progress' }], '开始搭建'),
    }
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname.endsWith('/messages')) {
        const { running, version, messages, activeTurnId } = snapshot
        return jsonResponse(url.searchParams.get('afterVersion') === String(version)
          ? { running, version, activeTurnId } : { running, version, messages, activeTurnId })
      }
      if (url.pathname.endsWith('/turns/recovered-turn/steer')) return new Response(null, { status: 204 })
      if (url.pathname.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (url.pathname.endsWith('/agent/chat')) {
        expect(JSON.parse(String(init?.body)).messages[0].parts).toEqual([{ type: 'text', text: '切到下一场' }])
        return sseChatResponse('下一场已开始')
      }
      return jsonResponse({}, 404)
    })
    renderPanel(fetchFn)
    const stop = await screen.findByRole('button', { name: '停止' })
    expect((await screen.findByText('摆放模型')).closest('li')).toHaveAttribute('aria-current', 'step')
    const input = screen.getByPlaceholderText(/让梦马帮你/)
    fireEvent.change(input, { target: { value: '切到下一场' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(within(screen.getByTestId('dl-message-scroll')).getByText('切到下一场')).toBeInTheDocument()
    await waitFor(() => expect(fetchFn.mock.calls.some(([url]) => String(url).endsWith('/turns/recovered-turn/steer'))).toBe(true))
    expect(fetchFn.mock.calls.some(([url]) => String(url).endsWith('/agent/chat'))).toBe(false)

    snapshot = {
      running: true, version: 2, activeTurnId: 'recovered-turn',
      messages: restoredTranscript([{ id: 'scene', content: '摆放模型', status: 'completed' }], '模型已摆好'),
    }
    expect(await findAssistantText('模型已摆好')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /任务计划/ })).not.toBeInTheDocument()
    expect(stop).toHaveAccessibleName('停止')

    snapshot = { ...snapshot, running: false }
    await waitFor(() => expect(screen.queryByRole('button', { name: '停止' })).not.toBeInTheDocument())
    expect(input).toHaveValue('')
    expect(screen.queryByRole('button', { name: /任务计划/ })).not.toBeInTheDocument()
  })

  test('stops a recovered turn before enabling send and keeps its last saved Todo List', async () => {
    let finishStop!: (response: Response) => void
    const stopResponse = new Promise<Response>((resolve) => { finishStop = resolve })
    let running = true
    const messages = restoredTranscript([{ id: 'scene', content: '摆放模型', status: 'in_progress' }], '已保存的检查点')
    const requests: unknown[] = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/messages')) return jsonResponse({
        messages: running ? messages : [messages[0], { ...messages[1], parts: [
          ...messages[1]!.parts, { type: 'data-agent-turn-status', data: 'stopped' },
        ] }],
        running, version: running ? 1 : 2,
      })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (url.endsWith('/sessions/s1/turns') && init?.method === 'DELETE') return stopResponse
      if (url.endsWith('/agent/chat')) {
        requests.push(JSON.parse(String(init?.body)))
        return sseResponse([
          { type: 'start', messageId: messages[1]!.id },
          { type: 'text-start', id: 'continued' },
          { type: 'text-delta', id: 'continued', delta: '摆放完成' },
          { type: 'text-end', id: 'continued' },
          { type: 'finish', finishReason: 'stop' },
        ])
      }
      return jsonResponse({}, 404)
    })
    renderPanel(fetchFn)
    const stop = await screen.findByRole('button', { name: '停止' })
    fireEvent.change(screen.getByPlaceholderText(/让梦马帮你/), { target: { value: '下一场' } })
    expect(stop).toBeVisible()
    expect(screen.getByRole('button', { name: '加入队列' })).toBeEnabled()
    fireEvent.click(stop)
    expect(fetchFn).toHaveBeenCalledWith(
      expect.stringMatching(/\/sessions\/s1\/turns$/),
      expect.objectContaining({ method: 'DELETE' }),
    )
    expect(stop).toBeDisabled()
    expect(screen.getByText('摆放模型').closest('li')).toHaveAttribute('aria-current', 'step')

    await act(async () => {
      running = false
      finishStop(jsonResponse({ stopped: true }))
    })
    expect(await screen.findByRole('button', { name: '发送' })).toBeEnabled()
    expect(screen.getByText('摆放模型').closest('li')).toHaveTextContent('未完成')
    expect(screen.getByText('摆放模型').closest('li')).not.toHaveAttribute('aria-current')
    expect(await findAssistantText('已保存的检查点')).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: '继续' }))
    await findAssistantText('摆放完成')
    expect(requests).toEqual([expect.objectContaining({
      trigger: 'submit-message', continueTurn: true, messages: [messages[0]],
    })])
    expect(screen.getByText('已保存的检查点')).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/让梦马帮你/)).toHaveValue('下一场')
    await waitFor(() => expect(screen.queryByRole('button', { name: '继续' })).not.toBeInTheDocument())
  })

  test('keeps send blocked when the live stream disconnects and the stop request fails', async () => {
    let disconnect!: () => void
    let running = false
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/messages')) return jsonResponse({ messages: [], running, version: 1 })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (url.endsWith('/sessions/s1/turns') && init?.method === 'DELETE') return jsonResponse({}, 503)
      if (!url.endsWith('/agent/chat')) return jsonResponse({}, 404)
      running = true
      return createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start', messageId: 'scene-build' })
            disconnect = () => controller.error(new TypeError('network connection lost'))
          },
        }),
      })
    })
    renderPanel(fetchFn)
    await screen.findByTestId('pi-composer')
    typeAndSend('继续搭建')
    await waitFor(() => expect(disconnect).toBeDefined())
    await act(async () => { disconnect() })
    fireEvent.change(screen.getByPlaceholderText(/让梦马帮你/), { target: { value: '搭建下一场' } })
    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    await waitFor(() => expect(fetchFn).toHaveBeenCalledWith(
      expect.stringMatching(/\/sessions\/s1\/turns$/),
      expect.objectContaining({ method: 'DELETE' }),
    ))
    await waitFor(() => expect(screen.getByRole('button', { name: '停止' })).toBeEnabled())
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull()
    expect(screen.getByPlaceholderText(/让梦马帮你/)).toHaveValue('搭建下一场')

    running = false
    expect(await screen.findByRole('button', { name: '发送' }, { timeout: 3000 })).toBeEnabled()
  })

  test('shows the saved result when a disconnected browser returns after the server finished', async () => {
    let disconnect!: () => void
    let messages: UIMessage[] = []
    renderPanel(async (input, init) => {
      const url = String(input)
      if (url.includes('/messages')) return jsonResponse({ messages, running: false, version: messages.length })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (!url.endsWith('/agent/chat')) return jsonResponse({}, 404)
      const [user] = (JSON.parse(String(init?.body)) as { messages: UIMessage[] }).messages
      return createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start', messageId: 'completed-in-background' })
            disconnect = () => {
              messages = [user!, {
                id: 'completed-in-background', role: 'assistant', parts: [{ type: 'text', text: '后台执行完成' }],
              }]
              controller.error(new TypeError('network connection lost'))
            }
          },
        }),
      })
    })
    await screen.findByTestId('pi-composer')
    typeAndSend('搭建场景')
    await waitFor(() => expect(disconnect).toBeDefined())
    await act(async () => { disconnect() })
    expect(await findAssistantText('后台执行完成')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '继续' })).not.toBeInTheDocument()
  })

  test('continues a budget-exhausted turn from the transcript action', async () => {
    let chatBody: Record<string, unknown> | null = null
    const saved: UIMessage[] = [
      { id: 'user', role: 'user', parts: [{ type: 'text', text: '把场景里的箱子摆完' }] },
      { id: 'assistant', role: 'assistant', parts: [
        {
          type: 'tool-write_todos', toolCallId: 'plan', state: 'output-available',
          input: { todos: [{ id: 'boxes', content: '摆放箱子', status: 'in_progress' }] },
          output: { todos: [{ id: 'boxes', content: '摆放箱子', status: 'in_progress' }] },
        },
        {
          type: 'data-agent-budget',
          data: { task: 'camera-studio', usedSteps: 32, maxSteps: 32 },
        },
      ] },
    ]
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatBody = JSON.parse(String(init?.body))
        return sseChatResponse('继续完成')
      }
      if (url.endsWith('/messages')) return jsonResponse({ messages: saved })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    renderPanel(fetchFn)
    const continueButton = await screen.findByRole('button', { name: '继续执行' })
    expect(screen.getByTestId('agent-budget-limit')).toHaveTextContent('已执行 32 / 32 步')
    fireEvent.click(continueButton)
    await findAssistantText('继续完成')

    const body = chatBody as Record<string, unknown> | null
    expect(body?.budgetContinuation).toBe(true)
    expect((body?.messages as UIMessage[]).at(-1)?.parts).toEqual([
      { type: 'text', text: '继续执行未完成的任务' },
    ])
    await waitFor(() => expect(screen.queryByRole('button', { name: '继续执行' })).not.toBeInTheDocument())
  })

  test('hides the completed Todo List and restores the saved incomplete list when stopped', async () => {
    const confirmedTodos = [
      { id: 'read', content: '读取原稿', status: 'completed' },
      { id: 'translate', content: '翻译下一场', status: 'in_progress' },
    ]
    const provisionalTodos = confirmedTodos.map((todo) => ({ ...todo, status: 'completed' }))
    const saved: UIMessage[] = [
      { id: 'user', role: 'user', parts: [{ type: 'text', text: '处理这份剧本' }] },
      { id: 'assistant', role: 'assistant', parts: [
        { type: 'text', text: '首步已完成' },
        {
          type: 'tool-write_todos', toolCallId: 'confirmed-plan', state: 'output-available',
          input: { todos: confirmedTodos }, output: { todos: confirmedTodos },
        },
      ] },
    ]
    let completeTodoList: () => void = () => {
      throw new Error('Expected an active chat stream')
    }
    let stopped = false
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/messages')) return jsonResponse({ messages: stopped ? saved : [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (url.endsWith('/sessions/s1/turns') && init?.method === 'DELETE') {
        stopped = true
        return jsonResponse({ stopped: true })
      }
      if (!url.endsWith('/agent/chat')) return jsonResponse({}, 404)
      return createUIMessageStreamResponse({
        headers: { 'x-dreamloom-agent-turn': 'turn-1' },
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start', messageId: 'assistant' })
            controller.enqueue({ type: 'text-start', id: 'partial' })
            controller.enqueue({ type: 'text-delta', id: 'partial', delta: '还在执行第二步' })
            controller.enqueue({ type: 'tool-input-available', toolCallId: 'active-plan', toolName: 'write_todos', input: { todos: confirmedTodos } })
            controller.enqueue({ type: 'tool-output-available', toolCallId: 'active-plan', output: { todos: confirmedTodos } })
            completeTodoList = () => {
              controller.enqueue({ type: 'tool-input-available', toolCallId: 'provisional-plan', toolName: 'write_todos', input: { todos: provisionalTodos } })
              controller.enqueue({ type: 'tool-output-available', toolCallId: 'provisional-plan', output: { todos: provisionalTodos } })
            }
            init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), { once: true })
          },
        }),
      })
    }
    renderPanel(fetchFn)
    await screen.findByPlaceholderText(/梳理故事与分镜/)
    typeAndSend('处理这份剧本')

    await findAssistantText('还在执行第二步')
    const todo = await screen.findByRole('button', { name: '任务计划 1 / 2 已完成' })
    const composer = screen.getByTestId('pi-composer')
    expect(screen.getByTestId('dl-message-scroll')).not.toContainElement(todo)
    expect(todo.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await act(async () => completeTodoList())
    await waitFor(() => expect(screen.queryByRole('button', { name: /任务计划/ })).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    expect(await findAssistantText('首步已完成')).toBeInTheDocument()
    const restoredTodo = screen.getByRole('button', { name: '任务计划 1 / 2 已完成' })
    expect(screen.getByTestId('dl-message-scroll')).not.toContainElement(restoredTodo)
    expect(restoredTodo.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('读取原稿').closest('li')).toHaveTextContent('已完成')
    expect(screen.getByText('翻译下一场').closest('li')).toHaveTextContent('未完成')
    expect(screen.queryByText('还在执行第二步')).not.toBeInTheDocument()
  })

  test('keeps a finished Todo List hidden when loading the conversation', async () => {
    const pending = [{ id: 'review', content: '检查译文', status: 'pending' }]
    const completed = [{ id: 'review', content: '检查译文', status: 'completed' }]
    const messages: UIMessage[] = [
      { id: 'user', role: 'user', parts: [{ type: 'text', text: '检查译文' }] },
      { id: 'assistant', role: 'assistant', parts: [
        { type: 'tool-write_todos', toolCallId: 'start-plan', state: 'output-available', input: { todos: pending }, output: { todos: pending } },
        { type: 'tool-write_todos', toolCallId: 'finish-plan', state: 'output-available', input: { todos: completed }, output: { todos: completed } },
        { type: 'text', text: '译文已检查' },
      ] },
    ]
    renderPanel(async (input) => jsonResponse(
      String(input).endsWith('/messages') ? { messages } : { attachments: [] },
    ))

    expect(await findAssistantText('译文已检查')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /任务计划/ })).not.toBeInTheDocument()
  })

  test('shows the current scan pages and clears them when the user stops the request', async () => {
    let requestSignal: AbortSignal | null | undefined
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (!url.endsWith('/agent/chat')) return jsonResponse({}, 404)
      requestSignal = init?.signal
      return createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start', messageId: 'scan-response' })
            controller.enqueue({
              type: 'data-pdf-progress',
              data: { stage: 'recognizing', firstPage: 9, lastPage: 12, totalPages: 12 },
              transient: true,
            })
            requestSignal?.addEventListener('abort', () => controller.error(requestSignal?.reason), { once: true })
          },
        }),
      })
    }
    renderPanel(fetchFn)
    await screen.findByPlaceholderText(/梳理故事与分镜/)
    typeAndSend('读取扫描附件')

    expect(await screen.findByText('正在识别 PDF 第 9–12 / 12 页')).toHaveAttribute('role', 'status')
    fireEvent.click(screen.getByRole('button', { name: '停止' }))
    await waitFor(() => expect(screen.queryByText('正在识别 PDF 第 9–12 / 12 页')).not.toBeInTheDocument())
    expect(requestSignal?.aborted).toBe(true)
  })

  test('stops immediately while the chat response headers are still pending', async () => {
    let queuedSignal: AbortSignal | null | undefined
    const stopUrls: string[] = []
    const requests: { messages: UIMessage[]; continueTurn?: boolean; continueAfterMessageId?: string | null }[] = []
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (url.endsWith('/turns') && init?.method === 'DELETE') {
        stopUrls.push(url)
        return jsonResponse({ stopped: true })
      }
      if (!url.endsWith('/agent/chat')) return jsonResponse({}, 404)
      requests.push(JSON.parse(String(init?.body)))
      if (requests.length > 1) return sseChatResponse('场景已改宽')
      queuedSignal = init?.signal
      return new Promise<Response>((_resolve, reject) => {
        queuedSignal?.addEventListener('abort', () => reject(queuedSignal?.reason), { once: true })
      })
    }
    renderPanel(fetchFn)
    await screen.findByPlaceholderText(/梳理故事与分镜/)
    typeAndSend('把场景改宽')

    await waitFor(() => expect(queuedSignal).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: '停止' }))

    await waitFor(() => expect(stopUrls).toEqual([
      '/api/dramas/dreamloom/agent/sessions/s1/turns',
    ]))
    expect(queuedSignal?.aborted).toBe(true)
    expect(await screen.findByRole('button', { name: '发送' })).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: '继续' }))
    await findAssistantText('场景已改宽')
    expect(requests[1]).toMatchObject({
      continueTurn: true, continueAfterMessageId: null, messages: requests[0]?.messages,
    })
  })

  test.each(['已停止', '连接中断'])('labels a script task %s and keeps its confirmed progress', async (label) => {
    let requestSignal: AbortSignal | null | undefined
    let disconnect: (() => void) | undefined
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      if (!url.endsWith('/agent/chat')) return jsonResponse({}, 404)
      requestSignal = init?.signal
      return createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start', messageId: 'task-response' })
            controller.enqueue({ type: 'start-step' })
            controller.enqueue({ type: 'tool-input-available', toolCallId: 'task-start', toolName: 'manage_script_task', input: { action: 'start', kind: 'reorganize' } })
            controller.enqueue({ type: 'tool-output-available', toolCallId: 'task-start', output: { taskId: 'task-1' } })
            controller.enqueue({
              type: 'data-script-task',
              id: 'task-1',
              data: {
                kind: 'reorganize', startToolCallId: 'task-start', status: 'running',
                currentTool: 'move_block', activeCount: 1,
                counts: {
                  scenes: 0, appendedBlocks: 0, moveOperations: 7, rewriteOperations: 0,
                  deleteOperations: 0, failedCalls: 0, failedWriteCalls: 0,
                },
              },
            })
            requestSignal?.addEventListener('abort', () => controller.error(requestSignal?.reason), { once: true })
            disconnect = () => controller.error(new TypeError('network connection lost'))
          },
        }),
      })
    }
    renderPanel(fetchFn)
    await screen.findByPlaceholderText(/梳理故事与分镜/)
    typeAndSend('后续都接在第 1 集')

    expect(await screen.findByText('正在移动剧本块 · 移动 7 块')).toBeInTheDocument()
    if (label === '已停止') fireEvent.click(screen.getByRole('button', { name: '停止' }))
    else disconnect?.()
    expect(await screen.findByRole('button', { name: `整理剧本 · ${label} · 移动 7 块` })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/正在移动剧本块/)).not.toBeInTheDocument()
  })

  test('chat 请求携带从剧本推导出的内容语言', async () => {
    let chatBody: Record<string, unknown> | null = null
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return sseChatResponse()
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByPlaceholderText(/梳理故事与分镜/)
    typeAndSend('自动分镜')
    await findAssistantText('你好')
    expect((chatBody as Record<string, unknown> | null)?.contentLanguage).toBe('en')
  })

  test('composer invites creative work instead of document operations', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/attachments')) return jsonResponse({ attachments: [] })
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    expect(await screen.findByPlaceholderText(/梳理故事与分镜/)).toBeDefined()
  })

  test('执行出错后继续同一轮并保留服务端已完成的步骤', async () => {
    const requests: { trigger: string; continueTurn?: boolean; messages: UIMessage[] }[] = []
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        requests.push(JSON.parse(String(init?.body)))
        if (requests.length > 1) return sseChatResponse()
        return sseResponse([
          { type: 'start', messageId: 'a1' },
          { type: 'text-start', id: 'partial' },
          { type: 'text-delta', id: 'partial', delta: '未保存的输出' },
          { type: 'error', errorText: 'An error occurred.' },
        ])
      }
      if (url.includes('/messages')) return jsonResponse({ messages: requests.length === 0 ? [] : [
        requests[0]?.messages[0],
        { id: 'a1', role: 'assistant', parts: [
          { type: 'text', text: '已保存的步骤', state: 'done' },
          { type: 'data-agent-turn-status', data: 'error' },
        ] },
      ] })
      return jsonResponse({}, 404)
    }
    renderPanel(fetchFn)
    await screen.findByText(/我是梦马/)
    typeAndSend('hi')
    await findAssistantText('未保存的输出')
    fireEvent.click(await screen.findByRole('button', { name: '继续' }))
    await findAssistantText('你好')
    expect(requests[1]).toMatchObject({
      trigger: 'submit-message', continueTurn: true, messages: requests[0]?.messages,
    })
    expect(screen.getByText('已保存的步骤')).toBeInTheDocument()
    expect(screen.queryByText('未保存的输出')).not.toBeInTheDocument()
  })

  test.each([
    { cause: '模型超时', code: 'AGENT_MODEL_TIMEOUT', marker: 'data-agent-model-timeout' },
    { cause: '模型连接中断', code: 'AGENT_MODEL_CONNECTION_INTERRUPTED', marker: 'data-agent-model-connection-interrupted' },
  ])('$cause 后从保存的回复续跑', async ({ code, marker }) => {
    const requests: { trigger: string; continueTurn?: boolean; messages: UIMessage[] }[] = []
    renderPanel(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/agent/chat')) {
        requests.push(JSON.parse(String(init?.body)))
        if (requests.length > 1) return sseChatResponse()
        return sseResponse([
          { type: 'start', messageId: 'a1' },
          { type: 'text-start', id: 'partial' },
          { type: 'text-delta', id: 'partial', delta: '未完成的输出' },
          { type: 'error', errorText: code },
        ])
      }
      if (url.endsWith('/messages')) return jsonResponse({ messages: requests.length === 0 ? [] : [
        requests[0]?.messages[0],
        { id: 'a1', role: 'assistant', parts: [
          { type: 'text', text: '已完成的步骤', state: 'done' },
          { type: marker, data: true },
        ] },
      ] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    })

    await screen.findByText(/我是梦马/)
    typeAndSend('继续制作分镜')
    await findAssistantText('未完成的输出')
    fireEvent.click(await screen.findByRole('button', { name: '继续' }))
    await findAssistantText('你好')

    expect(requests[1]).toMatchObject({
      continueTurn: true,
      trigger: 'submit-message',
      messages: requests[0]?.messages,
    })
    expect(screen.getByText('已完成的步骤')).toBeInTheDocument()
    expect(screen.queryByText('未完成的输出')).toBeNull()
  })

  test.each([
    { cause: '模型响应超时', marker: 'data-agent-model-timeout' },
    { cause: '模型服务连接中断', marker: 'data-agent-model-connection-interrupted' },
  ])('重新打开会话后仍然能恢复因 $cause 中断的回复', async ({ cause, marker }) => {
    const user = { id: 'u1', role: 'user', parts: [{ type: 'text', text: '继续制作分镜' }] }
    const requests: { continueTurn?: boolean; messages: UIMessage[] }[] = []
    renderPanel(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/agent/chat')) {
        requests.push(JSON.parse(String(init?.body)))
        return sseChatResponse('已恢复')
      }
      if (url.endsWith('/messages')) return jsonResponse({ messages: [user, {
        id: 'a1', role: 'assistant', parts: [{ type: marker, data: true }],
      }] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    })

    expect(await screen.findByText(new RegExp(cause))).toBeInTheDocument()
    expect(requests).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: '继续' }))
    await findAssistantText('已恢复')
    expect(requests).toEqual([expect.objectContaining({ continueTurn: true, messages: [user] })])
    await waitFor(() => expect(screen.queryByRole('button', { name: '继续' })).toBeNull())
  })

  test('自动重试只替换当前步骤的未完成输出', async () => {
    renderPanel(async (input) => {
      const url = String(input)
      if (url.endsWith('/agent/chat')) return sseResponse([
        { type: 'start', messageId: 'a1' },
        { type: 'start-step' },
        { type: 'text-start', id: 'saved' },
        { type: 'text-delta', id: 'saved', delta: '上一步已经完成' },
        { type: 'text-end', id: 'saved' },
        { type: 'finish-step' },
        { type: 'start-step' },
        { type: 'text-start', id: 'partial' },
        { type: 'text-delta', id: 'partial', delta: '被中断的内容' },
        { type: 'custom', kind: 'dreamloom.model-response-retry' },
        { type: 'text-end', id: 'partial' },
        { type: 'text-start', id: 'recovered' },
        { type: 'text-delta', id: 'recovered', delta: '自动恢复的内容' },
        { type: 'text-end', id: 'recovered' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ])
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    })

    await screen.findByText(/我是梦马/)
    typeAndSend('执行两个步骤')
    await findAssistantText('自动恢复的内容')
    expect(await findAssistantText('上一步已经完成')).toBeInTheDocument()
    expect(screen.queryByText('被中断的内容')).toBeNull()
  })

  test.each([
    {
      name: 'missing provider',
      response: () => jsonResponse({ error: { code: 'PROVIDER_NOT_CONFIGURED', message: 'no provider configured' } }, 400),
      message: /在设置页配置 Agent 大模型/,
    },
    {
      name: 'model timeout',
      response: () => sseResponse([{ type: 'error', errorText: 'AGENT_MODEL_TIMEOUT' }]),
      message: /模型响应超时/,
    },
  ])('explains a chat failure caused by $name', async ({ response, message }) => {
    renderPanel(async (input) => {
      const url = String(input)
      if (url.endsWith('/agent/chat')) return response()
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    })
    await screen.findByText(/我是梦马/)
    typeAndSend('你好')
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '继续' })).toBeInTheDocument()
  })

  test('服务端工具和最终文本在同一次请求完成', async () => {
    let chatCalls = 0
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatCalls += 1
        if (chatCalls === 1) return sseReadScriptResponse()
        return new Response('unexpected resubmit', { status: 500 })
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByText(/我是梦马/)
    typeAndSend('自动分镜')
    await findAssistantText('分镜完成')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(chatCalls).toBe(1)
    expect(screen.queryByRole('button', { name: '继续' })).toBeNull()
  })

  test.each([false, true])('再编辑用户消息并保留新文本（保存前出错 %s）', async (failsBeforeCheckpoint) => {
    const chatBodies: Record<string, unknown>[] = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        if (failsBeforeCheckpoint && chatBodies.length === 2) return new Response('unavailable', { status: 503 })
        return sseChatResponse()
      }
      if (url.includes('/messages')) return jsonResponse({ messages: chatBodies.length === 0 ? [] : [
        (chatBodies[0]?.messages as UIMessage[])[0],
        { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '你好' }] },
      ] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByText(/我是梦马/)
    typeAndSend('hi')
    await findAssistantText('你好')
    expect(chatBodies).toHaveLength(1)

    // hover 操作行 → 行内编辑 → 发送:ChatGPT 式截断重跑。
    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    const editorRoot = screen.getByLabelText('编辑消息内容').closest('div')!
    fireEvent.change(screen.getByLabelText('编辑消息内容'), { target: { value: 'hello' } })
    // 编辑器内的「发送」与输入条的金属发送按钮同名,限定作用域点编辑器内的。
    fireEvent.click(within(editorRoot).getByRole('button', { name: '发送' }))

    await waitFor(() => expect(chatBodies).toHaveLength(2))
    const messages = chatBodies[1]?.messages as UIMessage[]
    expect(chatBodies[1]?.trigger).toBe('regenerate-message')
    expect(messages).toHaveLength(1)
    expect(messages[0]?.role).toBe('user')
    expect(messages[0]?.id).toBe((chatBodies[0]?.messages as UIMessage[])[0]?.id)
    expect(messages[0]?.parts[0]).toEqual({ type: 'text', text: 'hello' })
    // 消息流里旧文本被替换
    await waitFor(() => expect(screen.queryByText('hi')).toBeNull())
    if (failsBeforeCheckpoint) {
      fireEvent.click(await screen.findByRole('button', { name: '继续' }))
      await findAssistantText('你好')
      expect(chatBodies[2]).toMatchObject({
        trigger: 'regenerate-message', continueAfterMessageId: 'a1', messages,
      })
      expect(screen.queryByText('hi')).toBeNull()
    }
  })

  test('收到服务端保存失败时提示继续并保留当前面板', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/agent/chat')) return transcriptSaveErrorResponse()
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    })
    const { activateSession } = renderPanel(fetchFn as unknown as typeof fetch, null)
    await screen.findByText(/我是梦马/)
    typeAndSend('hi')
    await screen.findByRole('button', { name: '继续' })
    expect(toast.error).toHaveBeenCalledWith('本轮对话保存失败，可以从最后保存的进度继续')
    expect(activateSession).not.toHaveBeenCalled()
  })

  test('首回合收到服务端完成事件后激活会话，无需回写消息', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) return sseChatResponse()
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    })
    const { activateSession } = renderPanel(fetchFn as unknown as typeof fetch, null)
    await screen.findByText(/我是梦马/)
    typeAndSend('hi')
    await findAssistantText('你好')
    await waitFor(() => expect(activateSession).toHaveBeenCalledWith('s1'))
    expect(fetchFn).not.toHaveBeenCalledWith(
      expect.stringContaining('/messages'),
      expect.objectContaining({ method: 'PUT' }),
    )
  })

  test('新会话首轮结束后请求 AI 标题并回传更新', async () => {
    const onSessionUpdated = vi.fn()
    const titleCalls: string[] = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) return sseChatResponse()
      if (url.endsWith('/title') && init?.method === 'POST') {
        titleCalls.push(url)
        return jsonResponse({
          session: {
            id: 's-new',
            dramaId: 'dreamloom',
            title: 'AI 总结标题',
            provider: null,
            model: null,
            pinnedAt: null,
            archivedAt: null,
            createdAt: 1,
            updatedAt: 2,
          },
        })
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <ChatPanel
          agent={{ baseUrl: '/api', dramaId: 'dreamloom', fetchFn }}
          sessionId={null}
          ensureSession={vi.fn(async () => ({ id: 's-new' }))}
          activateSession={vi.fn()}
          onSessionUpdated={onSessionUpdated}
        />
      </AppRuntimeContext.Provider>,
    )
    await screen.findByText(/我是梦马/)
    typeAndSend('hi')
    await findAssistantText('你好')
    await waitFor(() =>
      expect(onSessionUpdated).toHaveBeenCalledWith(
        expect.objectContaining({ id: 's-new', title: 'AI 总结标题' }),
      ),
    )
    expect(titleCalls).toHaveLength(1)
  })

  test('输入区为 Beautiful UI Prompt Bar 布局:左侧加号,右侧方形发送按钮', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByText(/我是梦马/)

    // 整体为一张紧凑圆角卡片容器。
    const composer = screen.getByTestId('pi-composer')
    expect(composer).toHaveClass('rounded-[14px]')

    // 左侧:加号用于添加附件,点击唤起隐藏的文件选择 input;
    // 它在 DOM 上先于发送按钮(左→右顺序)。
    const attach = screen.getByRole('button', { name: '附件' })
    const textarea = screen.getByPlaceholderText(/让梦马帮你/)
    expect(attach.compareDocumentPosition(screen.getByRole('button', { name: '发送' })) &
      Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // 文本输入独占上排;附件与发送按钮在它下方。
    expect(textarea).toHaveClass('col-span-full', 'row-start-1')
    expect(attach).toHaveClass('row-start-2')
    const fileInput = screen.getByLabelText('选择附件')
    const clickSpy = vi.spyOn(fileInput, 'click')
    fireEvent.click(attach)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    clickSpy.mockRestore()

    // 右侧:方形深色发送按钮,空输入禁用;发送语义不变。
    const send = screen.getByRole('button', { name: '发送' })
    expect(send).toHaveClass('rounded-lg', 'bg-foreground')
    expect(send.querySelector('svg')).not.toBeNull()
    expect(send).toBeDisabled()
  })

  test('文本输入始终位于附件按钮上方', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByText(/我是梦马/)

    const textarea = screen.getByPlaceholderText(/让梦马帮你/)
    const attach = screen.getByRole('button', { name: '附件' })
    expect(textarea).toHaveClass('col-span-full', 'row-start-1')
    expect(attach).toHaveClass('row-start-2')
    fireEvent.change(textarea, { target: { value: '第一行\n第二行' } })
    expect(textarea).toHaveClass('col-span-full', 'row-start-1')
  })

  test('空白占位文本折行时,输入一行文字不改变输入框高度', async () => {
    const layoutStyle = document.createElement('style')
    layoutStyle.textContent = 'textarea { line-height: 24px; padding-top: 4px; padding-bottom: 0; }'
    document.head.append(layoutStyle)
    const scrollHeight = vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLTextAreaElement) {
      return this.value === '' ? 52 : 28
    })
    try {
      const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/messages')) return jsonResponse({ messages: [] })
        return jsonResponse({}, 404)
      }) as unknown as typeof fetch
      renderPanel(fetchFn)
      await screen.findByText(/我是梦马/)
      const textarea = screen.getByPlaceholderText(/让梦马帮你/)
      const emptyHeight = textarea.style.height
      fireEvent.change(textarea, { target: { value: '测' } })
      expect(textarea.style.height).toBe(emptyHeight)
    } finally {
      scrollHeight.mockRestore()
      layoutStyle.remove()
    }
  })

  test('选择文件后先建会话,上传完成可仅附件发送', async () => {
    let chatBody: Record<string, unknown> | null = null
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/attachments') && init?.method === 'POST') return jsonResponse({ attachment: { id: 'a1', originalName: 'note.txt', mimeType: 'text/plain', sizeBytes: 5, createdAt: 1, downloadUrl: 'http://localhost/api/dramas/dreamloom/agent/sessions/s1/attachments/a1/content' } }, 201)
      if (url.includes('/agent/chat')) { chatBody = JSON.parse(String(init?.body)); return sseChatResponse() }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    const panel = renderPanel(fetchFn, null)
    await screen.findByText(/我是梦马/)
    fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [new File(['hello'], 'note.txt', { type: 'text/plain' })] } })
    await screen.findByText('note.txt')
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await findAssistantText('你好')
    expect(panel.ensureSession).toHaveBeenCalled()
    // chatBody 只在 fetch mock 闭包里赋值,主流程读取时被窄化为 null,需显式放宽。
    const body = chatBody as Record<string, unknown> | null
    const messages = body?.messages as UIMessage[]
    expect(messages.at(-1)?.parts).toEqual([expect.objectContaining({ type: 'file', filename: 'note.txt', mediaType: 'text/plain' })])
  })

  test('粘贴大段纯文本封装为本地卡片,不上传且保留输入框中的已有内容', async () => {
    const pasted = '长文本'.repeat(1000)
    let chatBody: Record<string, unknown> | null = null
    let attachmentPosts = 0
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/attachments') && init?.method === 'POST') {
        attachmentPosts += 1
        return jsonResponse({}, 500)
      }
      if (url.includes('/agent/chat')) { chatBody = JSON.parse(String(init?.body)); return sseChatResponse() }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    const title = pastedTextData(pasted).name
    const textarea = await screen.findByPlaceholderText(/让梦马帮你/)
    fireEvent.change(textarea, { target: { value: '请总结这份材料' } })
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: { files: [], getData: (type: string) => type === 'text/plain' ? pasted : '' },
    })
    fireEvent(textarea, pasteEvent)

    expect(await screen.findByTitle(title)).toBeDefined()
    expect(attachmentPosts).toBe(0)
    expect(textarea).toHaveValue('请总结这份材料')
    fireEvent.click(screen.getByRole('button', { name: '在文本框中显示' }))
    expect(textarea).toHaveValue(pasted)
    expect(screen.queryByTestId('pi-attachments')).toBeNull()
    fireEvent.change(textarea, { target: { value: '请总结这份材料' } })
    fireEvent(textarea, pasteEvent)
    await screen.findByRole('button', { name: '在文本框中显示' })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await findAssistantText('你好')
    const body = chatBody as Record<string, unknown> | null
    const messages = body?.messages as UIMessage[]
    expect(messages.at(-1)?.parts).toEqual([
      { type: 'text', text: '请总结这份材料' },
      { type: 'data-pasted-text', data: { name: title, text: pasted } },
    ])
    expect(screen.getByTestId('dl-message-chips')).toHaveTextContent('长文本')
  })

  test('短文本粘贴保持原生行为', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    const textarea = await screen.findByPlaceholderText(/让梦马帮你/)
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [], getData: (type: string) => type === 'text/plain' ? '短文本' : '' },
    })

    expect(fireEvent(textarea, event)).toBe(true)
    expect(screen.queryByTestId('pi-attachments')).toBeNull()
  })

  test('粘贴多个文件会上传为附件并保留已有提示词', async () => {
    let messages: UIMessage[] = []
    const uploadedNames: string[] = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/sessions/s1/attachments') && init?.method === 'POST') {
        const file = (init.body as FormData).get('file')
        if (!(file instanceof File)) return jsonResponse({}, 400)
        uploadedNames.push(file.name)
        return jsonResponse({
          attachment: {
            id: file.name,
            originalName: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            createdAt: 1,
            downloadUrl: `http://localhost${url}/${file.name}/content`,
          },
        }, 201)
      }
      if (url.includes('/agent/chat')) {
        messages = JSON.parse(String(init?.body)).messages
        return sseChatResponse()
      }
      if (url.endsWith('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    const panel = renderPanel(fetchFn, null)
    const textarea = await screen.findByPlaceholderText(/让梦马帮你/)
    fireEvent.change(textarea, { target: { value: '请查看这些附件' } })
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: {
        files: [
          new File(['hello'], 'note.txt', { type: 'text/plain' }),
          new File(['image'], 'image.png', { type: 'image/png' }),
        ],
        getData: (type: string) => type === 'text/plain' ? '文件文本表示'.repeat(1000) : '',
      },
    })

    expect(fireEvent(textarea, event)).toBe(false)
    expect(textarea).toHaveValue('请查看这些附件')
    const sendButton = screen.getByRole('button', { name: '发送' })
    expect(sendButton).toBeDisabled()
    await waitFor(() => expect(sendButton).toBeEnabled())
    expect(screen.getByTestId('pi-attachments')).toHaveTextContent('note.txt')
    expect(screen.getByTestId('pi-attachments')).toHaveTextContent('image.png')
    expect(panel.ensureSession).toHaveBeenCalledTimes(1)
    expect(uploadedNames.sort()).toEqual(['image.png', 'note.txt'])

    fireEvent.click(sendButton)
    await findAssistantText('你好')
    expect(messages.at(-1)?.parts).toEqual([
      { type: 'text', text: '请查看这些附件' },
      expect.objectContaining({ type: 'file', filename: 'note.txt', mediaType: 'text/plain' }),
      expect.objectContaining({ type: 'file', filename: 'image.png', mediaType: 'image/png' }),
    ])
  })

  test('仅粘贴文本包可发送,移除本地包不调用附件接口', async () => {
    const pasted = '长文本'.repeat(1000)
    let chatBody: Record<string, unknown> | null = null
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) { chatBody = JSON.parse(String(init?.body)); return sseChatResponse() }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn, null)
    const title = pastedTextData(pasted).name
    const textarea = await screen.findByPlaceholderText(/让梦马帮你/)
    const paste = () => {
      const event = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', {
        value: { files: [], getData: (type: string) => type === 'text/plain' ? pasted : '' },
      })
      fireEvent(textarea, event)
    }
    paste()
    await screen.findByRole('button', { name: '在文本框中显示' })
    const requestsBeforeRemove = vi.mocked(fetchFn).mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: `移除 ${title}` }))
    expect(screen.queryByTestId('pi-attachments')).toBeNull()
    expect(vi.mocked(fetchFn)).toHaveBeenCalledTimes(requestsBeforeRemove)
    paste()
    await screen.findByRole('button', { name: '在文本框中显示' })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await findAssistantText('你好')
    const body = chatBody as Record<string, unknown> | null
    const messages = body?.messages as UIMessage[]
    expect(messages.at(-1)?.parts).toEqual([
      { type: 'data-pasted-text', data: { name: title, text: pasted } },
    ])
  })

  test('拖拽文件到输入框会注册草稿并上传', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/attachments') && init?.method === 'POST') {
        return jsonResponse({
          attachment: {
            id: 'a1',
            originalName: 'dropped.txt',
            mimeType: 'text/plain',
            sizeBytes: 7,
            createdAt: 1,
            downloadUrl: 'http://localhost/api/dramas/dreamloom/agent/sessions/s1/attachments/a1/content',
          },
        }, 201)
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    const panel = renderPanel(fetchFn, null)
    await screen.findByText(/我是梦马/)

    const composer = screen.getByTestId('pi-composer')
    const file = new File(['dropped'], 'dropped.txt', { type: 'text/plain' })
    const dataTransfer = { types: ['Files'], files: [file], dropEffect: 'none' }

    fireEvent.dragEnter(composer, { dataTransfer })
    expect(composer).toHaveAttribute('data-dragging', 'true')
    fireEvent.dragOver(composer, { dataTransfer })
    fireEvent.drop(composer, { dataTransfer })

    expect(await screen.findByText('dropped.txt')).toBeDefined()
    expect(panel.ensureSession).toHaveBeenCalled()
    expect(composer).not.toHaveAttribute('data-dragging')
  })

  test('uploading and failed drafts block sending; removing a failure unblocks it', async () => {
    let resolveUpload!: (response: Response) => void
    const pending = new Promise<Response>((resolve) => { resolveUpload = resolve })
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/attachments') && init?.method === 'POST') return pending
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByText(/我是梦马/)
    fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [new File(['x'], 'bad.txt', { type: 'text/plain' })] } })
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeDisabled())
    resolveUpload(new Response('failed', { status: 500 }))
    await screen.findByRole('button', { name: '重试 bad.txt' })
    fireEvent.change(screen.getByPlaceholderText(/让梦马帮你/), { target: { value: 'hello' } })
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '移除 bad.txt' }))
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()
  })

  test('选择文件同步注册上传中草稿,会话创建期间阻塞发送', async () => {
    let resolveSession!: (session: { id: string }) => void
    const sessionPending = new Promise<{ id: string }>((resolve) => {
      resolveSession = resolve
    })
    const ensureSession = vi.fn(() => sessionPending)
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/attachments') && init?.method === 'POST') return jsonResponse({ attachment: { id: 'a1', originalName: 'note.txt', mimeType: 'text/plain', sizeBytes: 5, createdAt: 1, downloadUrl: 'http://localhost/api/dramas/dreamloom/agent/sessions/s1/attachments/a1/content' } }, 201)
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    })
    const fetchFn = mockFetch as unknown as typeof fetch
    renderPanel(fetchFn, null, ensureSession)
    await screen.findByText(/我是梦马/)
    fireEvent.change(screen.getByPlaceholderText(/让梦马帮你/), { target: { value: 'hi' } })
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()
    fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [new File(['hello'], 'note.txt', { type: 'text/plain' })] } })
    // 会话创建尚未完成,但上传中草稿已同步注册:即使有文本也禁止发送。
    await screen.findByText('note.txt')
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    resolveSession({ id: 's1' })
    // 会话建好后才发出 POST,上传完成回到 ready、发送解禁。
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled())
    expect(ensureSession).toHaveBeenCalledTimes(1)
    expect(
      mockFetch.mock.calls.some(
        ([input, init]) => String(input).endsWith('/attachments') && init?.method === 'POST',
      ),
    ).toBe(true)
  })

  test('建会话失败时本次上传转为可重试错误,重试成功后可发送', async () => {
    let rejectSession!: (error: Error) => void
    let sessionResult: Promise<{ id: string }> = new Promise<{ id: string }>((_, reject) => {
      rejectSession = reject
    })
    const ensureSession = vi.fn(() => sessionResult)
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/attachments') && init?.method === 'POST') return jsonResponse({ attachment: { id: 'a1', originalName: 'note.txt', mimeType: 'text/plain', sizeBytes: 5, createdAt: 1, downloadUrl: 'http://localhost/api/dramas/dreamloom/agent/sessions/s1/attachments/a1/content' } }, 201)
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn, null, ensureSession)
    await screen.findByText(/我是梦马/)
    fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [new File(['hello'], 'note.txt', { type: 'text/plain' })] } })
    await screen.findByText('note.txt')
    rejectSession(new Error('create failed'))
    // 失败不静默:草稿转为 error 并给出重试/移除入口,发送保持阻塞。
    await screen.findByRole('button', { name: '重试 note.txt' })
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    // 重试重新走 ensureSession,成功后上传完成、发送解禁。
    let resolveRetry!: (session: { id: string }) => void
    sessionResult = new Promise<{ id: string }>((resolve) => {
      resolveRetry = resolve
    })
    fireEvent.click(screen.getByRole('button', { name: '重试 note.txt' }))
    await waitFor(() => expect(ensureSession).toHaveBeenCalledTimes(2))
    resolveRetry({ id: 's1' })
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled())
  })

  test('repeated session creation failures keep retry drafts removable with their File intact', async () => {
    const ensureSession = vi.fn(async () => { throw new Error('session failed') })
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn, null, ensureSession)
    await screen.findByText(/我是梦马/)
    fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [new File(['hello'], 'note.txt', { type: 'text/plain' })] } })
    await screen.findByRole('button', { name: '重试 note.txt' })
    expect(screen.getByText('session failed')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: '重试 note.txt' }))
    await waitFor(() => expect(ensureSession).toHaveBeenCalledTimes(2))
    await screen.findByRole('button', { name: '重试 note.txt' })
    expect(screen.queryByText('上传中')).toBeNull()
    expect(screen.getByRole('button', { name: '移除 note.txt' })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '移除 note.txt' }))
    await waitFor(() => expect(screen.queryByTestId('pi-attachments')).toBeNull())
  })

  test('移除就绪附件在 DELETE 完成前阻塞发送,重复点击不会重复删除', async () => {
    let resolveDelete!: (response: Response) => void
    const deletePending = new Promise<Response>((resolve) => {
      resolveDelete = resolve
    })
    let deleteCalls = 0
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/attachments/') && init?.method === 'DELETE') {
        deleteCalls += 1
        return deletePending
      }
      if (url.endsWith('/attachments') && init?.method === 'POST') return jsonResponse({ attachment: { id: 'a1', originalName: 'note.txt', mimeType: 'text/plain', sizeBytes: 5, createdAt: 1, downloadUrl: 'http://localhost/api/dramas/dreamloom/agent/sessions/s1/attachments/a1/content' } }, 201)
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByText(/我是梦马/)
    fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [new File(['hello'], 'note.txt', { type: 'text/plain' })] } })
    await waitFor(() => expect(screen.getByRole('button', { name: '发送' })).toBeEnabled())
    fireEvent.change(screen.getByPlaceholderText(/让梦马帮你/), { target: { value: 'hi' } })
    // 点击移除后 DELETE 挂起:草稿仍在,但发送被阻塞;重复点击只发一次 DELETE。
    fireEvent.click(screen.getByRole('button', { name: '移除 note.txt' }))
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '移除 note.txt' }))
    await waitFor(() => expect(deleteCalls).toBe(1))
    // DELETE 完成后草稿消失,文本仍在,发送解禁。
    resolveDelete(new Response(null, { status: 204 }))
    await waitFor(() => expect(screen.queryByText('note.txt')).toBeNull())
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()
  })

  test('restores only unreferenced uploads as ready drafts', async () => {
    const referenced = { id: 'a1', originalName: 'sent.txt', mimeType: 'text/plain', sizeBytes: 1, createdAt: 1, downloadUrl: 'http://localhost/api/dramas/dreamloom/agent/sessions/s1/attachments/a1/content' }
    const draft = { ...referenced, id: 'a2', originalName: 'draft.txt', downloadUrl: 'http://localhost/api/dramas/dreamloom/agent/sessions/s1/attachments/a2/content' }
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/messages')) return jsonResponse({ messages: [{ id: 'm1', role: 'user', parts: [{ type: 'file', url: referenced.downloadUrl, mediaType: 'text/plain', filename: 'sent.txt' }] }] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [referenced, draft] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByText('sent.txt')
    expect(screen.getByTestId('pi-attachments')).toHaveTextContent('draft.txt')
    expect(screen.getByTestId('pi-attachments')).not.toHaveTextContent('sent.txt')
  })

  test('contextText 随 chat 请求体提交(用户当前操作状态)', async () => {    let chatBody: Record<string, unknown> | null = null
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
          agent={{ baseUrl: '/api', dramaId: 'dreamloom', fetchFn }}
          sessionId="s1"
          ensureSession={vi.fn(async () => ({ id: 's1' }))}
          activateSession={vi.fn()}
          contextText="用户正在「编剧」视图,编辑剧目《暗河》"
        />
      </AppRuntimeContext.Provider>,
    )
    await screen.findByText(/我是梦马/)
    typeAndSend('hi')
    await findAssistantText('你好')
    await waitFor(() =>
      expect(chatBody?.context).toBe('用户正在「编剧」视图,编辑剧目《暗河》'),
    )
  })

  test('胶片节点引用同时进入持久化资源 part 与兼容 metadata', async () => {
    let chatBody: Record<string, unknown> | null = null
    const reference = {
      type: 'production-node',
      nodeType: 'roll',
      label: '胶片 2',
      entityId: 'roll_001',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      rollId: 'roll_001',
    } as const
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return sseChatResponse('已调整')
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <ChatPanel
          agent={{ baseUrl: '/api', dramaId: 'dreamloom', fetchFn }}
          sessionId="s1"
          ensureSession={vi.fn(async () => ({ id: 's1' }))}
          activateSession={vi.fn()}
          pendingPrompt={{ text: '调整氛围', references: [reference] }}
          onPendingPromptSent={vi.fn()}
        />
      </AppRuntimeContext.Provider>,
    )
    await findAssistantText('已调整')
    expect(await screen.findByTestId('dl-resource-tag')).toHaveTextContent('胶片 2')
    await waitFor(() => expect(chatBody).not.toBeNull())
    const messages = (chatBody as unknown as Record<string, unknown>).messages as UIMessage[]
    const resourcePart: DramaResourceRefPart = {
      type: 'data-resource-ref',
      data: {
        role: 'context',
        groupId: 'production-node:roll_001',
        ref: {
          v: 1,
          kind: 'production-roll',
          id: 'roll_001',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          rollId: 'roll_001',
          snapshot: { label: '胶片 2' },
        },
      },
    }
    expect(messages.at(-1)?.parts).toEqual([{ type: 'text', text: '调整氛围' }, resourcePart])
    expect(messages.at(-1)?.metadata).toEqual({ references: [reference] })
    expect(screen.queryByText(/roll_001/)).toBeNull()
    cleanup()
    const reloadFetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/messages')) return jsonResponse({ messages })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(
      <AppRuntimeContext.Provider value={makeRuntime(reloadFetchFn)}>
        <ChatPanel
          agent={{ baseUrl: '/api', dramaId: 'dreamloom', fetchFn: reloadFetchFn }}
          sessionId="s1"
          ensureSession={vi.fn(async () => ({ id: 's1' }))}
          activateSession={vi.fn()}
        />
      </AppRuntimeContext.Provider>,
    )
    expect(await screen.findByTestId('dl-resource-tag')).toHaveTextContent('胶片 2')
    expect(screen.getByText('调整氛围')).toBeInTheDocument()
  })

  test('图片文本与拍摄节点保留 legacy metadata,不生成空资源上下文', async () => {
    const references = (['image', 'text', 'shoot'] as const).map((nodeType) => ({
      type: 'production-node' as const,
      nodeType,
      entityId: `${nodeType}_001`,
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      rollId: 'roll_001',
    }))
    let chatBody: Record<string, unknown> | null = null
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return sseChatResponse('已调整')
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <ChatPanel
          agent={{ baseUrl: '/api', dramaId: 'dreamloom', fetchFn }}
          sessionId="s1"
          ensureSession={vi.fn(async () => ({ id: 's1' }))}
          activateSession={vi.fn()}
          pendingPrompt={{ text: '调整氛围', references }}
        />
      </AppRuntimeContext.Provider>,
    )
    await findAssistantText('已调整')
    await waitFor(() => expect(chatBody).not.toBeNull())
    const messages = (chatBody as unknown as Record<string, unknown>).messages as UIMessage[]
    expect(messages.at(-1)?.parts).toEqual([{ type: 'text', text: '调整氛围' }])
    expect(messages.at(-1)?.metadata).toEqual({ references })
  })

  test('真实胶片节点用当前序号名称与 roll.id 发起资源上下文', async () => {
    const prompts: AgentPromptRequest[] = []
    const onPrompt = (event: Event) => prompts.push((event as CustomEvent<AgentPromptRequest>).detail)
    window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)
    const roll = {
      id: 'proll_001',
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      order: 1,
      shots: [],
      createdAt: 1,
    }
    const flow = {
      currentRoll: {
        roll,
        index: 2,
        shots: [],
        video: { versions: [], activeJob: null },
        prevLastFrameAssetId: null,
        isFirstRoll: false,
      },
      scene: { episodeId: 'episode_001', sceneId: 'scene_001' },
      scriptShots: [],
      session: {},
      nearNodeId: null,
      connecting: false,
    } as unknown as ProductionFlowContextValue
    try {
      render(
        <ProductionFlowContext.Provider value={flow}>
          <ReactFlow nodes={[{ id: 'roll-node', type: 'roll', position: { x: 0, y: 0 }, width: 760, height: 300, selected: true, data: {} }]} nodeTypes={{ roll: RollFlowNode }} />
        </ProductionFlowContext.Provider>,
      )
      fireEvent.click(screen.getByRole('button', { name: '与 Agent 讨论' }))
      fireEvent.change(screen.getByLabelText('发送给 Agent 的消息'), { target: { value: '调整这一卷' } })
      fireEvent.click(screen.getByRole('button', { name: '发送到 Agent' }))
      expect(prompts).toEqual([{
        text: '调整这一卷',
        references: [{
          type: 'production-node',
          nodeType: 'roll',
          label: '胶片 2',
          entityId: 'proll_001',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          rollId: 'proll_001',
        }],
      }])
    } finally {
      window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
    }
  })

  test('待发消息的 data 负载作为 data part 发给服务端,但不渲染', async () => {
    let chatBody: Record<string, unknown> | null = null
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return sseChatResponse('已改写')
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    const selection = {
      episodeId: 'episode_001',
      anchors: [{ blockId: 'block_002', from: 3, to: 9 }],
      preview: '这一句台词',
    }
    render(
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <ChatPanel
          agent={{ baseUrl: '/api', dramaId: 'dreamloom', fetchFn }}
          sessionId="s1"
          ensureSession={vi.fn(async () => ({ id: 's1' }))}
          activateSession={vi.fn()}
          pendingPrompt={{ text: '让这句话更像中年人说', data: { selection } }}
          onPendingPromptSent={vi.fn()}
        />
      </AppRuntimeContext.Provider>,
    )
    await findAssistantText('已改写')
    await waitFor(() => expect(chatBody).not.toBeNull())
    const messages = (chatBody as unknown as Record<string, unknown>).messages as UIMessage[]
    expect(messages.at(-1)?.parts).toEqual([
      { type: 'text', text: '让这句话更像中年人说' },
      { type: 'data-selection', data: selection },
    ])
    // 结构化锚点不上屏:用户只看到自己说的话。
    expect(screen.queryByText(/block_002/)).toBeNull()
  })

  test('自动提示词等待当前回答结束再发送,并保留输入草稿', async () => {
    const prompt = '请使用 storyboarding Skill 自动分镜'
    const chatBodies: Array<Record<string, unknown>> = []
    let finishFirstResponse: (() => void) | undefined
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        if (chatBodies.length === 1) {
          return createUIMessageStreamResponse({
            stream: new ReadableStream({
              start(controller) {
                controller.enqueue({ type: 'start', messageId: 'a1' })
                controller.enqueue({ type: 'start-step' })
                controller.enqueue({ type: 'text-start', id: 't1' })
                finishFirstResponse = () => {
                  controller.enqueue({ type: 'text-delta', id: 't1', delta: '先处理完' })
                  controller.enqueue({ type: 'text-end', id: 't1' })
                  controller.enqueue({ type: 'finish-step' })
                  controller.enqueue({ type: 'finish', finishReason: 'stop' })
                  controller.close()
                }
              },
            }),
          })
        }
        return sseResponse([
          { type: 'start', messageId: 'a2' },
          { type: 'start-step' },
          { type: 'text-start', id: 't2' },
          { type: 'text-delta', id: 't2', delta: '开始分镜' },
          { type: 'text-end', id: 't2' },
          { type: 'finish-step' },
          { type: 'finish', finishReason: 'stop' },
        ])
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    const onPendingPromptSent = vi.fn()
    const panel = (
      pendingPrompt?: string,
    ) => (
      <AppRuntimeContext.Provider value={makeRuntime(fetchFn)}>
        <ChatPanel
          agent={{ baseUrl: '/api', dramaId: 'dreamloom', fetchFn }}
          sessionId="s1"
          ensureSession={vi.fn(async () => ({ id: 's1' }))}
          activateSession={vi.fn()}
          pendingPrompt={pendingPrompt}
          onPendingPromptSent={onPendingPromptSent}
        />
      </AppRuntimeContext.Provider>
    )
    const view = render(panel())
    await screen.findByText(/我是梦马/)
    typeAndSend('先处理这条')
    await waitFor(() => expect(chatBodies).toHaveLength(1))
    fireEvent.change(screen.getByPlaceholderText(/让梦马帮你/), { target: { value: '保留这条草稿' } })

    view.rerender(panel(prompt))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(chatBodies).toHaveLength(1)

    await act(async () => {
      finishFirstResponse?.()
    })
    await findAssistantText('开始分镜')
    await waitFor(() => expect(chatBodies).toHaveLength(2))
    const messages = chatBodies[1]?.messages as Array<{
      role: string
      parts: Array<{ type: string; text?: string }>
    }>
    expect(messages.at(-1)).toMatchObject({ role: 'user', parts: [{ type: 'text', text: prompt }] })
    expect(screen.getByPlaceholderText(/让梦马帮你/)).toHaveValue('保留这条草稿')
    expect(onPendingPromptSent).toHaveBeenCalledTimes(1)
  })
})

/**
 * Minimal recorder stand-in: the change feed only reads `getRecentBatches` and
 * subscribes for updates; the recorder's own behaviour is tested in
 * `history/recorder.test.ts`.
 */
function stubHistory(batches: HistoryBatchSummary[]): HistoryRecorder {
  const listeners = new Set<() => void>()
  return {
    getRecentBatches: () => batches,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    beginAgentTurn: vi.fn(),
    setRevertOf: vi.fn(),
    endAgentTurn: vi.fn(async () => {}),
  } as unknown as HistoryRecorder
}

const changeBatch: HistoryBatchSummary = {
  id: 'b1',
  episodeId: 'ep1',
  source: 'agent',
  instruction: '精简',
  agentMessageId: 'm1',
  toolName: 'update_block',
  revertOf: null,
  baseVersion: 'v0',
  version: 'v1',
  complete: true,
  startedAt: Date.UTC(2026, 0, 1, 6, 5),
  finishedAt: Date.UTC(2026, 0, 1, 6, 6),
  blockCount: 2,
}

function timelineFetch(messages: UIMessage[]): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/attachments')) return jsonResponse({ attachments: [] })
    if (url.includes('/messages')) return jsonResponse({ messages })
    return jsonResponse({}, 404)
  }) as unknown as typeof fetch
}

/** Proves a diff request reached the cross-component store. */
function DiffProbe() {
  const request = useDiffRequest()
  return (
    <span data-testid="dl-diff-probe">
      {request ? `${request.action}:${request.batchId}` : 'none'}
    </span>
  )
}

function renderWithHistory(
  history: HistoryRecorder,
  fetchFn: typeof fetch = vi.fn(async () => jsonResponse({ messages: [], attachments: [] })) as unknown as typeof fetch,
  serverBatches: readonly HistoryBatchSummary[] = history.getRecentBatches(),
) {
  const fetchWithHistory = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/history/sessions/s1/batches')) {
      return jsonResponse({ batches: serverBatches })
    }
    return fetchFn(input, init)
  }) as unknown as typeof fetch
  const agent = { baseUrl: '/api', dramaId: 'dreamloom', fetchFn: fetchWithHistory }
  const runtime: AppRuntime = { ...createTestRuntime(), agent, history }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <ChatPanel
        agent={agent}
        sessionId="s1"
        ensureSession={vi.fn(async () => ({ id: 's1' }))}
        activateSession={vi.fn()}
      />
      <DiffProbe />
    </AppRuntimeContext.Provider>,
  )
  return runtime
}

describe('ChatPanel 剧本变更卡', () => {
  test('变更卡出现在对话信息流内,不再占用输入区上方', async () => {
    renderWithHistory(stubHistory([changeBatch]))

    const feed = await screen.findByTestId('dl-change-feed')
    expect(within(feed).getAllByTestId('dl-change-card')).toHaveLength(1)
    expect(within(feed).queryByTestId('dl-change-summary')).toBeNull()
    expect(feed).not.toHaveTextContent('2 个块')
    expect(feed).not.toHaveTextContent('精简')
    expect(screen.getByTestId('dl-message-scroll')).toContainElement(feed)
    expect(screen.queryByTestId('dl-change-strip')).toBeNull()
  })

  test('重新打开会话时从服务端恢复变更卡', async () => {
    const messages: UIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: '精简短一点' }] },
      { id: 'm1', role: 'assistant', parts: [{ type: 'text', text: '已经改好了' }] },
    ]
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/history/sessions/s1/batches')) {
        return jsonResponse({ batches: [changeBatch] })
      }
      if (url.includes('/attachments')) return jsonResponse({ attachments: [] })
      if (url.includes('/messages')) return jsonResponse({ messages })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    // The live recorder is empty after a reload; only the server copy remains.
    renderWithHistory(stubHistory([]), fetchFn, [changeBatch])

    const feed = await screen.findByTestId('dl-change-feed')
    expect(feed).toHaveAttribute('data-message-id', 'm1')
    expect(within(feed).getAllByTestId('dl-change-card')).toHaveLength(1)
  })

  test('同一回复的多个变更批次默认折叠,展开后保留逐批操作', async () => {
    const first = changeBatch
    const second = {
      ...changeBatch,
      id: 'b2',
      toolName: 'append_blocks',
      startedAt: changeBatch.startedAt + 1_000,
    }
    const messages: UIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: '导入剧本' }] },
      { id: 'm1', role: 'assistant', parts: [{ type: 'text', text: '导入完成' }] },
    ]
    renderWithHistory(stubHistory([second, first]), timelineFetch(messages))

    const feed = await screen.findByTestId('dl-change-feed')
    const toggle = within(feed).getByRole('button', { name: 'AI 修改了这段文字 · 2 项变更' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(feed).queryAllByTestId('dl-change-card')).toHaveLength(0)
    fireEvent.click(toggle)
    const cards = within(feed).getAllByTestId('dl-change-card')
    expect(cards).toHaveLength(2)
    const buttons = within(feed).getAllByTestId('dl-change-revert')
    expect(buttons[0]).toBeDisabled()
    expect(buttons[1]).toBeEnabled()
    fireEvent.click(within(feed).getAllByTestId('dl-change-show')[0]!)
    expect(screen.getByTestId('dl-diff-probe')).toHaveTextContent('show:b1')
  })

  test('同一回复跨剧集的变更批次不会混为一组', async () => {
    const second = {
      ...changeBatch,
      id: 'b2',
      episodeId: 'ep2',
      startedAt: changeBatch.startedAt + 1_000,
    }
    const messages: UIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: '改两集' }] },
      { id: 'm1', role: 'assistant', parts: [{ type: 'text', text: '改好了' }] },
    ]
    renderWithHistory(stubHistory([second, changeBatch]), timelineFetch(messages))
    const feed = await screen.findByTestId('dl-change-feed')
    expect(within(feed).getAllByTestId('dl-change-card')).toHaveLength(2)
    expect(within(feed).queryByRole('button', { name: /项变更/ })).toBeNull()
  })

  test('变更组默认折叠且展开后仍可对最新批次回退', async () => {
    const first = changeBatch
    const second = {
      ...changeBatch,
      id: 'b2',
      startedAt: changeBatch.startedAt + 1_000,
    }
    const messages: UIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: '导入剧本' }] },
      { id: 'm1', role: 'assistant', parts: [{ type: 'text', text: '导入完成' }] },
    ]
    const timeline = timelineFetch(messages)
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/history/batches/b2/events')) {
        return jsonResponse({
          batch: { ...second, blockCount: 0 },
          events: [],
        })
      }
      return timeline(input, init)
    }) as unknown as typeof fetch
    renderWithHistory(stubHistory([second, first]), fetchFn)
    const toggle = await screen.findByRole('button', { name: 'AI 修改了这段文字 · 2 项变更' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryAllByTestId('dl-change-revert')).toHaveLength(0)
    fireEvent.click(toggle)
    const buttons = screen.getAllByTestId('dl-change-revert')
    expect(buttons[0]).toBeDisabled()
    expect(buttons[1]).toBeEnabled()
    fireEvent.click(buttons[1]!)
    await waitFor(() => expect(fetchFn).toHaveBeenCalledWith(
      expect.stringContaining('/history/batches/b2/events'),
      expect.anything(),
    ))
  })

  test('回退的最新判断不会串到另一个 chat session', async () => {
    const current = {
      ...changeBatch,
      id: 'batch_current_session',
      agentMessageId: 'assistant_current',
      startedAt: changeBatch.startedAt,
    }
    const otherSession = {
      ...changeBatch,
      id: 'batch_other_session',
      agentMessageId: 'assistant_other',
      startedAt: changeBatch.startedAt + 60_000,
    }

    // The recorder is shared across the drama and still holds the other
    // session's newer batch; only the persisted current-session batch should
    // participate in the revert eligibility calculation.
    renderWithHistory(
      stubHistory([otherSession, current]),
      undefined,
      [current],
    )

    const cards = await screen.findAllByTestId('dl-change-card')
    expect(cards).toHaveLength(1)
    expect(screen.getByTestId('dl-change-revert')).toBeEnabled()
  })

  test('agent 变更卡按 agentMessageId 插在对应回复之后,不堆到信息流底部', async () => {
    const first = {
      ...changeBatch,
      id: 'b1',
      instruction: '第一处变更',
      agentMessageId: 'a1',
      startedAt: changeBatch.startedAt,
    }
    const second = {
      ...changeBatch,
      id: 'b2',
      instruction: '第二处变更',
      agentMessageId: 'a2',
      startedAt: changeBatch.startedAt + 60_000,
    }
    const messages: UIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: '先改第一处' }] },
      { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '第一处改好了' }] },
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: '再改第二处' }] },
      { id: 'a2', role: 'assistant', parts: [{ type: 'text', text: '第二处改好了' }] },
    ]
    renderWithHistory(stubHistory([second, first]), timelineFetch(messages))

    const feeds = await screen.findAllByTestId('dl-change-feed')
    const firstFeed = feeds.find((feed) => feed.dataset['messageId'] === 'a1')!
    const secondFeed = feeds.find((feed) => feed.dataset['messageId'] === 'a2')!
    expect(within(firstFeed).getAllByTestId('dl-change-card')).toHaveLength(1)
    expect(within(secondFeed).getAllByTestId('dl-change-card')).toHaveLength(1)
    expect(firstFeed).not.toHaveTextContent('第一处变更')
    expect(secondFeed).not.toHaveTextContent('第二处变更')

    const firstAnswer = screen.getByText('第一处改好了').closest('[data-role="assistant"]')!
    const secondQuestion = screen.getByText('再改第二处').closest('[data-role="user"]')!
    const secondAnswer = screen.getByText('第二处改好了').closest('[data-role="assistant"]')!
    expect(
      firstAnswer.compareDocumentPosition(firstFeed) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      firstFeed.compareDocumentPosition(secondQuestion) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      secondAnswer.compareDocumentPosition(secondFeed) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  test('回退卡跟随原变更插在同一条回复后', async () => {
    const change = { ...changeBatch, id: 'b1', instruction: '原变更', agentMessageId: 'a1' }
    const revert = {
      ...changeBatch,
      id: 'r1',
      source: 'revert' as const,
      instruction: null,
      agentMessageId: null,
      revertOf: 'b1',
      startedAt: changeBatch.startedAt + 60_000,
    }
    const messages: UIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: '改一下' }] },
      { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '改好了' }] },
    ]
    renderWithHistory(stubHistory([revert, change]), timelineFetch(messages))

    const feed = await screen.findByTestId('dl-change-feed')
    expect(feed).toHaveAttribute('data-message-id', 'a1')
    expect(within(feed).getAllByTestId('dl-change-card')).toHaveLength(2)
    expect(within(feed).queryByTestId('dl-change-summary')).toBeNull()
    expect(within(feed).getAllByTestId('dl-change-revert')[1]).toHaveAccessibleName('已回退')
  })

  test('没有批次时不渲染变更流', async () => {
    renderWithHistory(stubHistory([]))
    await screen.findByTestId('pi-composer')
    expect(screen.queryByTestId('dl-change-feed')).toBeNull()
  })

  test('「显示变更」切到该批所属剧集,再按一次隐藏 diff', async () => {
    renderWithHistory(stubHistory([changeBatch]))
    fireEvent.click(await screen.findByTestId('dl-change-show'))

    expect(location.hash).toBe('#/dramas/dreamloom/episodes/ep1')
    expect(screen.getByTestId('dl-diff-probe')).toHaveTextContent('show:b1')

    // ScriptView 加载完成后会把 active batch 回写;卡片据此切成「隐藏变更」。
    act(() => setActiveDiffBatch('b1'))
    const hide = screen.getByTestId('dl-change-show')
    expect(hide).toHaveTextContent('隐藏变更')
    fireEvent.click(hide)
    expect(screen.getByTestId('dl-diff-probe')).toHaveTextContent('hide:b1')
    expect(screen.getByTestId('dl-change-show')).toHaveTextContent('显示变更')
  })

  test('「回退」写回文本,并把被跳过的块数说给用户', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/history/batches/b1/events')) {
        return jsonResponse({
          batch: { ...changeBatch, blockCount: 1 },
          events: [
            {
              id: 'event_1',
              batchId: 'b1',
              episodeId: 'ep1',
              sceneId: null,
              blockId: 'block_skipped',
              kind: 'update',
              // 批次写下的是「批次文本」,实时文档里不是这句话 → 视为此后被手动改过。
              beforeJson: JSON.stringify({ node: { type: 'action', blockId: 'block_skipped', text: '原文' }, episodeId: 'ep1', sceneId: null, afterBlockId: null }),
              afterJson: JSON.stringify({ node: { type: 'action', blockId: 'block_skipped', text: '批次文本' }, episodeId: 'ep1', sceneId: null, afterBlockId: null }),
              sequence: 0,
              source: 'agent',
              batchStartedAt: 1,
              instruction: '精简',
              agentMessageId: 'm1',
              toolName: 'update_block',
              revertOf: null,
            },
          ],
        })
      }
      return jsonResponse({ messages: [], attachments: [] })
    }) as unknown as typeof fetch
    renderWithHistory(stubHistory([changeBatch]), fetchFn)

    fireEvent.click(await screen.findByTestId('dl-change-revert'))
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith('已跳过 1 个被手动修改过的块'),
    )
    expect(fetchFn).toHaveBeenCalledWith(
      expect.stringContaining('/history/batches/b1/events'),
      expect.anything(),
    )
  })

  test('手动打字的批次不出卡片,agent 批次照常出', async () => {
    renderWithHistory(
      stubHistory([changeBatch, { ...changeBatch, id: 'm1', source: 'manual', instruction: null }]),
    )

    const feed = await screen.findByTestId('dl-change-feed')
    // 手动输入属于用户自己的手,不占用 Agent 信息流。
    expect(within(feed).getAllByTestId('dl-change-card')).toHaveLength(1)
    expect(feed).not.toHaveTextContent('精简')
  })

  test('快捷动作已有编辑器内 diff 与审批,不再生成 Agent 变更卡', async () => {
    renderWithHistory(
      stubHistory([
        changeBatch,
        {
          ...changeBatch,
          id: 'q1',
          source: 'quick-action',
          instruction: '润色',
          agentMessageId: null,
        },
      ]),
    )

    const feed = await screen.findByTestId('dl-change-feed')
    expect(within(feed).getAllByTestId('dl-change-card')).toHaveLength(1)
    expect(feed).not.toHaveTextContent('精简')
    expect(feed).not.toHaveTextContent('润色')
  })

  test('回退失败时提示失败,卡片保持可点', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/history/batches/b1/events')
        ? new Response('boom', { status: 500 })
        : jsonResponse({ messages: [], attachments: [] }),
    ) as unknown as typeof fetch
    renderWithHistory(stubHistory([changeBatch]), fetchFn)

    const revertButton = await screen.findByTestId('dl-change-revert')
    fireEvent.click(revertButton)

    // 写失败要说「回退失败」,不能冒用加载失败的文案。
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('回退失败,剧本没有改动'))
    await waitFor(() => expect(revertButton).toBeEnabled())
    expect(revertButton).toHaveAccessibleName('回退')
    expect(screen.getByTestId('dl-change-show')).toBeEnabled()
  })

  test('只有信息流里最后一个未回退的 change 可以回退', async () => {
    const newest = {
      ...changeBatch,
      id: 'b2',
      startedAt: changeBatch.startedAt + 60_000,
    }
    renderWithHistory(stubHistory([newest, changeBatch]))

    const buttons = await screen.findAllByTestId('dl-change-revert')
    // Feed is chronological: older b1 first, newest b2 last.
    expect(buttons[0]).toBeDisabled()
    expect(buttons[1]).toBeEnabled()
  })

  test('最后一个 change 回退后,倒数第二个 change 才可回退', async () => {
    const first = changeBatch
    const second = {
      ...changeBatch,
      id: 'b2',
      startedAt: changeBatch.startedAt + 60_000,
    }
    const revertOfSecond = {
      ...changeBatch,
      id: 'r2',
      source: 'revert' as const,
      revertOf: second.id,
      startedAt: changeBatch.startedAt + 120_000,
    }
    renderWithHistory(stubHistory([revertOfSecond, second, first]))

    const buttons = await screen.findAllByTestId('dl-change-revert')
    expect(buttons[0]).toBeEnabled()
    expect(buttons[1]).toBeDisabled()
    expect(buttons[2]).toBeDisabled()
    const showButtons = screen.getAllByTestId('dl-change-show')
    // 原变更与回退记录都不能再重新打开 diff。
    expect(showButtons[1]).toBeDisabled()
    expect(showButtons[2]).toBeDisabled()
  })
})

describe('ChatPanel 剧本选区待发卡', () => {
  const selection = {
    episodeId: 'episode_001',
    blockType: 'action',
    preview: '雨水顺着铁皮屋顶滴落。',
    anchors: [{ blockId: 'block_002', from: 0, to: 10 }],
  }

  function SelectionRequestProbe() {
    const request = useSelectionRequest()
    return <span data-testid="selection-request">{JSON.stringify(request)}</span>
  }

  function renderWithSelection() {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/agent/chat')) return sseChatResponse()
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
  }

  test('发布中的选区显示在输入框内,移除后消失', async () => {
    renderWithSelection()
    await screen.findByPlaceholderText(/让梦马帮你/)
    expect(screen.queryByTestId('dl-selection-card')).toBeNull()

    act(() => publishSelectionContext(selection))

    const card = await screen.findByTestId('dl-selection-card')
    expect(card).toHaveAttribute('data-variant', 'pending')
    expect(card).toHaveTextContent('雨水顺着铁皮屋顶滴落…')
    expect(card).not.toHaveTextContent('动作')
    // 卡片在 composer 内部,与附件 chip 共用待发区。
    const composer = screen.getByTestId('pi-composer')
    expect(composer.contains(card)).toBe(true)
    expect(card.closest('[data-testid="pi-attachments"]')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '移除选区' }))
    expect(screen.queryByTestId('dl-selection-card')).toBeNull()
  })

  test('点击待发卡片请求在剧本里选中这段范围', async () => {
    renderWithSelection()
    await screen.findByPlaceholderText(/让梦马帮你/)
    act(() => publishSelectionContext(selection))
    // 请求探针跟随面板渲染,读模块级 store 的当前值。
    render(<SelectionRequestProbe />)

    fireEvent.click(await screen.findByRole('button', { name: '在剧本中选中' }))

    await waitFor(() =>
      expect(screen.getByTestId('selection-request')).toHaveTextContent(
        JSON.stringify({ episodeId: 'episode_001', anchors: [{ blockId: 'block_002', from: 0, to: 10 }] }),
      ),
    )
  })

  test('发送消息会清掉待发选区', async () => {
    renderWithSelection()
    await screen.findByPlaceholderText(/让梦马帮你/)
    act(() => publishSelectionContext(selection))
    expect(await screen.findByTestId('dl-selection-card')).toBeInTheDocument()

    typeAndSend('hi')
    await findAssistantText('你好')
    // Pending state is gone; the chip now belongs to the sent transcript turn.
    expect(screen.getByTestId('dl-selection-card')).toHaveAttribute('data-variant', 'sent')
  })

  test('发送消息会把选区作为 data-selection 发出,并继续显示在用户消息里', async () => {
    let chatBody: Record<string, unknown> | null = null
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return sseChatResponse()
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    renderPanel(fetchFn)
    await screen.findByPlaceholderText(/让梦马帮你/)
    act(() => publishSelectionContext(selection))

    typeAndSend('按这个范围改')
    await findAssistantText('你好')
    await waitFor(() => expect(chatBody).not.toBeNull())

    const messages = (chatBody as unknown as Record<string, unknown>).messages as UIMessage[]
    const user = messages.find((message) => message.role === 'user')
    expect(user?.parts).toContainEqual({ type: 'data-selection', data: selection })

    // The pending chip is gone, but the sent user turn renders the same
    // selection as a transcript card.
    const cards = screen.getAllByTestId('dl-selection-card')
    expect(cards).toHaveLength(1)
    expect(cards[0]).toHaveAttribute('data-variant', 'sent')
    expect(cards[0]).toHaveTextContent('雨水顺着铁皮屋顶滴落…')
  })
})

describe('ChatPanel 资源结果标签', () => {
  test('自动分镜入口的 storyboard 上下文随用户消息显示并发送', async () => {
    const runtime = createTestRuntime()
    let chatBody: Record<string, unknown> | null = null
    const resourcePart: DramaResourceRefPart = {
      type: 'data-resource-ref',
      data: {
        role: 'context',
        groupId: 'auto-storyboard:scene_001',
        ref: {
          v: 1,
          kind: 'storyboard',
          id: 'scene_001',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          snapshot: { label: '旧分镜板' },
        },
      },
    }
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        chatBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return sseChatResponse('开始分镜')
      }
      if (url.includes('/messages')) return jsonResponse({ messages: [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    render(
      <AppRuntimeContext.Provider value={runtime}>
        <ChatPanel
          agent={{ baseUrl: '/api', dramaId: 'dreamloom', fetchFn }}
          sessionId="s1"
          ensureSession={vi.fn(async () => ({ id: 's1' }))}
          activateSession={vi.fn()}
          pendingPrompt={{
            text: '自动分镜',
            textAfterResources: '。写清每个镜头的主要动作。',
            resourceParts: [resourcePart],
          }}
        />
      </AppRuntimeContext.Provider>,
    )

    await findAssistantText('开始分镜')
    expect(await screen.findByTestId('dl-resource-tag')).toHaveTextContent('分镜板')

    await waitFor(() => expect(chatBody).not.toBeNull())
    const sentMessages = (chatBody as unknown as Record<string, unknown>).messages as UIMessage[]
    const user = sentMessages.find((message) => message.role === 'user')!
    expect(user.parts).toEqual([
      { type: 'text', text: '自动分镜' },
      resourcePart,
      { type: 'text', text: '。写清每个镜头的主要动作。' },
    ])
    expect(screen.getByTestId('dl-resource-tag').closest('[data-testid="dl-user-text"]')).not.toBeNull()

  })

  function storyboardToolStream(input: Record<string, unknown>, failTool?: boolean): Response {
    return sseResponse([
      { type: 'start', messageId: 'a1' },
      { type: 'start-step' },
      { type: 'tool-input-available', toolCallId: 'story-1', toolName: 'create_storyboard_shots', input },
      failTool
        ? { type: 'tool-output-error', toolCallId: 'story-1', errorText: 'scene not found' }
        : { type: 'tool-output-available', toolCallId: 'story-1', output: { shotIds: ['shot_1', 'shot_2'] } },
      { type: 'finish-step' },
      { type: 'start-step' },
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', delta: '分镜已生成' },
      { type: 'text-end', id: 't1' },
      { type: 'finish-step' },
      { type: 'finish', finishReason: 'stop' },
    ])
  }

  function renderResourcePanel(fetchFn: typeof fetch) {
    const runtime = createTestRuntime()
    const activateSession = vi.fn()
    render(
      <AppRuntimeContext.Provider value={runtime}>
        <ChatPanel
          agent={{ baseUrl: '/api', dramaId: 'dreamloom', fetchFn }}
          sessionId="s1"
          ensureSession={vi.fn(async () => ({ id: 's1' }))}
          activateSession={activateSession}
        />
      </AppRuntimeContext.Provider>,
    )
    return { runtime, activateSession }
  }

  function storyboardResourceFetch(options?: {
    initialMessages?: UIMessage[]
    failTool?: boolean
  }) {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/agent/chat')) {
        return storyboardToolStream({
          episodeId: 'episode_001',
          sceneId: options?.failTool ? 'scene_missing' : 'scene_001',
          shots: [{ description: '码头全景' }, { description: '老周提灯' }],
        }, options?.failTool)
      }
      if (url.includes('/messages')) return jsonResponse({ messages: options?.initialMessages ?? [] })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch
    return fetchFn
  }

  test('create_storyboard_shots 成功后显示一个标签并可导航到画布', async () => {
    const fetchFn = storyboardResourceFetch()
    location.hash = '#/dramas/dreamloom/script'
    renderResourcePanel(fetchFn)
    await screen.findByText(/我是梦马/)
    typeAndSend('自动分镜')
    await findAssistantText('分镜已生成')

    const tags = await screen.findAllByTestId('dl-resource-tag')
    expect(tags).toHaveLength(1)
    expect(tags[0]).toHaveTextContent('分镜板')

    fireEvent.click(screen.getByRole('button', { name: /分镜板/ }))
    expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_001')
  })

  test('失败的 create_storyboard_shots 不产生资源标签', async () => {
    const fetchFn = storyboardResourceFetch({ failTool: true })
    renderResourcePanel(fetchFn)
    await screen.findByText(/我是梦马/)
    typeAndSend('自动分镜')
    await findAssistantText('分镜已生成')

    expect(screen.queryByTestId('dl-resource-tag')).toBeNull()

  })

  test('历史资源 part 不会重复', async () => {
    const toolPart = {
      type: 'tool-create_storyboard_shots',
      toolCallId: 'story-hist',
      state: 'output-available',
      input: { episodeId: 'episode_001', sceneId: 'scene_001', shots: [{ description: '旧镜头' }] },
      output: { shotIds: ['shot_hist'] },
    }
    const refPart = {
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:story-hist',
        ref: {
          v: 1,
          kind: 'storyboard',
          id: 'scene_001',
          episodeId: 'episode_001',
          sceneId: 'scene_001',
          snapshot: { label: '分镜板' },
        },
      },
    }
    const history: UIMessage[] = [
      { id: 'u-hist', role: 'user', parts: [{ type: 'text', text: '之前分镜' }] },
      { id: 'a-hist', role: 'assistant', parts: [toolPart as never, refPart as never] },
    ]
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/agent/chat')) return sseChatResponse('整理好了')
      if (url.includes('/messages')) return jsonResponse({ messages: history })
      if (url.endsWith('/attachments')) return jsonResponse({ attachments: [] })
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    location.hash = '#/dramas/dreamloom/script'
    renderResourcePanel(fetchFn)
    const tags = await screen.findAllByTestId('dl-resource-tag')
    expect(tags).toHaveLength(1)

    typeAndSend('再整理一下')
    await findAssistantText('整理好了')
    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(1)
  })
})
