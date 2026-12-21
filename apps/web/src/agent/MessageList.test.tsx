import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { UIMessage } from 'ai'
import { emptyScriptTaskCounts } from '@dreamloom/script-core'
import { initI18n } from '../i18n/index.js'
import { MessageList } from './MessageList.js'
import {
  clearSelectionRequest,
  useSelectionRequest,
} from '../views/selection-request.js'
import { AppRuntimeContext } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import { groupDramaResourceRefParts } from './resource-ref.js'

afterEach(() => {
  cleanup()
  clearSelectionRequest()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Reads the module-level selection request the sent card asks for. */
function SelectionRequestProbe() {
  const request = useSelectionRequest()
  return <span data-testid="selection-request">{JSON.stringify(request)}</span>
}

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const userMsg = (id: string, text: string): UIMessage => ({
  id,
  role: 'user',
  parts: [{ type: 'text', text }],
})

test('用户要求查看时，助手回复中的图片可预览并保留资产地址', () => {
  const reply: UIMessage = {
    id: 'image-reply',
    role: 'assistant',
    parts: [{ type: 'text', text: '这张分镜图：\n\n![分镜图](/api/dramas/drama-1/assets/asset-1)' }],
  }
  render(<MessageList messages={[userMsg('request', '看看分镜图'), reply]} status="ready" />)
  const image = screen.getByRole('img', { name: '分镜图' })
  expect(image).toHaveAttribute('src', '/api/dramas/drama-1/assets/asset-1')
  fireEvent.click(screen.getByRole('button', { name: /分镜图/ }))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

test('Todo List tool results stay out of the transcript', () => {
  const todos = [
    { id: 'read', content: '读原文', status: 'completed' },
    { id: 'translate', content: '续译第 7–9 场', status: 'in_progress' },
  ]
  const reply: UIMessage = {
    id: 'todo-reply',
    role: 'assistant',
    parts: [
      { type: 'text', text: '正在翻译。' },
      {
        type: 'tool-write_todos', toolCallId: 'create', state: 'output-available',
        input: { todos }, output: { todos },
      },
    ],
  }
  render(<MessageList messages={[reply]} status="ready" />)
  expect(screen.getByText('正在翻译。')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /任务计划/ })).not.toBeInTheDocument()
})

test('folds work by its public objective across reads and writes, preserving disclosure and failures', async () => {
  const title = '核对渡口两条路线的触发条件'
  const reply: UIMessage = { id: 'ferry', role: 'assistant', parts: [
    { type: 'tool-describe_work', toolCallId: 'heading', state: 'output-available', input: { title }, output: { title } },
    { type: 'tool-read_script', toolCallId: 'read', state: 'output-available', input: {},
      output: { episodes: [{ scenes: [{ sceneId: 'a' }, { sceneId: 'b' }] }] } },
  ] }
  const { rerender } = render(<MessageList messages={[reply]} status="streaming" />)
  const toggle = screen.getByRole('button', { name: new RegExp(title) })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).not.toHaveTextContent('已查阅')
  expect(screen.queryByText('读取剧本')).toBeNull()
  fireEvent.click(toggle)
  expect(screen.getByText('读取剧本')).toBeVisible()
  const finished: UIMessage = { ...reply, parts: [...reply.parts,
    { type: 'step-start' },
    { type: 'tool-read_script', toolCallId: 'reread', state: 'output-available', input: {},
      output: { episodes: [{ scenes: [{ sceneId: 'b' }, { sceneId: 'c' }] }] } },
    { type: 'tool-update_interactive_node', toolCallId: 'edit', state: 'output-error', input: {},
      toolMetadata: { impact: 'write', resource: 'interactive-node' }, errorText: '节点已删除' },
    { type: 'text', text: '第二条路线需要重新指定节点。' },
  ] }
  rerender(<MessageList messages={[finished]} status="streaming" />)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(toggle).toHaveTextContent('已查阅 3 个场景')
  expect(toggle).toHaveTextContent('1 次写入失败')
  fireEvent.click(toggle)
  rerender(<MessageList messages={[finished]} status="ready" />)
  expect(toggle).toHaveTextContent('已查阅 3 个场景')
  expect(screen.queryByText('读取剧本')).toBeNull()
  expect(await screen.findByText('第二条路线需要重新指定节点。')).toBeVisible()
  expect(screen.queryByText('describe_work')).toBeNull()
})

test('summarizes only final receipts when a work group stops halfway through', () => {
  const title = '整理渡口场景'
  const parts: UIMessage['parts'] = [
    { type: 'tool-describe_work', toolCallId: 'heading', state: 'output-available', input: { title }, output: { title } },
    { type: 'tool-append_blocks', toolCallId: 'write', state: 'output-available', input: {}, output: { blockIds: ['a', 'b'] } },
    { type: 'tool-read_script', toolCallId: 'partial', state: 'output-available', preliminary: true, input: {},
      output: { episodes: [{ scenes: [{ sceneId: 'a' }] }] } },
    { type: 'tool-read_attachment', toolCallId: 'error', state: 'output-available', input: {}, output: { code: 'ATTACHMENT_TEXT_UNSUPPORTED' } },
  ]
  render(<MessageList messages={[{ id: 'interrupted', role: 'assistant', parts }]} status="ready" />)
  const toggle = screen.getByRole('button', { name: new RegExp(title) })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).toHaveTextContent('已写入 2 个剧本块')
  expect(toggle).toHaveTextContent('1 次读取失败')
  expect(toggle).toHaveTextContent('未完成')
  expect(toggle).not.toHaveTextContent('已查阅')
})

test('consecutive Camera Studio edits fold into one expandable activity row', () => {
  const edit = (toolCallId: string): UIMessage['parts'][number] => ({
    type: 'tool-edit_camera_studio_stage',
    toolCallId,
    state: 'output-available',
    input: {},
    output: { type: 'editStage', sceneId: 'scene-1', revision: 2 },
    toolMetadata: { impact: 'write', resource: 'camera-studio' },
  })
  const reply: UIMessage = {
    id: 'stage-reply',
    role: 'assistant',
    parts: [edit('edit-1'), edit('edit-2'), edit('edit-3')],
  }

  render(<MessageList messages={[reply]} status="ready" />)
  const toggle = screen.getByRole('button', { name: /已编辑 3D 场景/ })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).toHaveTextContent('已编辑 3D 场景 · 3 项操作')
  expect(screen.queryByText('编辑 3D 布景台')).not.toBeInTheDocument()

  fireEvent.click(toggle)
  expect(screen.getAllByText('编辑 3D 布景台')).toHaveLength(3)
})

test('a single interactive film edit starts collapsed and preserves its expanded state as more edits arrive', () => {
  const message = (stage: 'single' | 'running' | 'finished'): UIMessage => {
    const parts: UIMessage['parts'] = [
      {
        type: 'tool-update_interactive_node', toolCallId: 'node', state: 'output-available',
        input: {}, output: { name: '旧仓库', updated: true },
        toolMetadata: { impact: 'write', resource: 'interactive-node' },
      },
    ]
    if (stage !== 'single') {
      parts.push({ type: 'step-start' }, {
        type: 'tool-upsert_interactive_edge', toolCallId: 'edge', input: {},
        toolMetadata: { impact: 'write', resource: 'interactive-edge' },
        ...(stage === 'finished'
          ? { state: 'output-available', output: { error: '目标节点已删除' } }
          : { state: 'input-available' }),
      })
    }
    return { id: 'interactive-reply', role: 'assistant', parts }
  }
  const { rerender } = render(<MessageList messages={[message('single')]} status="streaming" />)
  const single = screen.getByRole('button', { name: '已编辑互动影游 · 1 项操作' })
  expect(single).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('旧仓库')).not.toBeInTheDocument()

  fireEvent.click(single)
  expect(screen.getByText('旧仓库')).toBeInTheDocument()
  rerender(<MessageList messages={[message('running')]} status="streaming" />)
  expect(screen.getByRole('button', { name: '正在编辑互动影游 · 已完成 1/2 项' })).toHaveAttribute('aria-expanded', 'true')
  rerender(<MessageList messages={[message('finished')]} status="ready" />)

  const summary = screen.getByRole('button', { name: /已编辑互动影游 · 1 项操作.*1 个失败/ })
  expect(summary).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText(/目标节点已删除/)).toBeInTheDocument()
  fireEvent.click(summary)
  expect(summary).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('旧仓库')).not.toBeInTheDocument()
  expect(screen.queryByText(/目标节点已删除/)).not.toBeInTheDocument()
})

test('shows progress on expansion and keeps final counts on the collapsed script task', () => {
  const title = '续译渡口重逢的三场戏'
  const reply: UIMessage = { id: 'translation', role: 'assistant', parts: [
    { type: 'data-script-task', id: 'translate', data: {
      kind: 'continue_translation', title, startToolCallId: 'start', status: 'running',
      activeCount: 1, currentTool: 'append_blocks', counts: { ...emptyScriptTaskCounts(), appendedBlocks: 6 },
    } },
  ] }
  const { rerender } = render(<MessageList messages={[reply]} status="streaming" />)
  const toggle = screen.getByRole('button', { name: new RegExp(title) })
  expect(screen.queryByText(/写入 6 块/)).toBeNull()
  fireEvent.click(toggle)
  expect(screen.getByText(/正在写入译文.*写入 6 块/)).toBeVisible()
  fireEvent.click(toggle)
  const completed: UIMessage = { ...reply, parts: [
    { type: 'data-script-task', id: 'translate', data: {
      kind: 'continue_translation', title, startToolCallId: 'start', status: 'completed',
      activeCount: 0, counts: { ...emptyScriptTaskCounts(), appendedBlocks: 6 },
    } },
  ] }
  rerender(<MessageList messages={[completed]} status="ready" />)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).toHaveTextContent('已完成 · 写入 6 块')
})

test('one script task keeps a live activity line and preserves expanded details across updates', async () => {
  const reply = (moves: number, completed = false): UIMessage => ({
    id: 'task-reply',
    role: 'assistant',
    parts: [
      { type: 'text', text: '后续都接在第 1 集。' },
      { type: 'data-script-task', id: 'script-task', data: {
        kind: 'reorganize', startToolCallId: 'start', episodeLabel: '第 1 集',
        status: completed ? 'completed' : 'running',
        activeCount: completed ? 0 : 2,
        ...(!completed && { currentTool: 'move_block' }),
        counts: { ...emptyScriptTaskCounts(), moveOperations: moves },
      } },
      ...Array.from({ length: moves }, (_, index): UIMessage['parts'] => [
        { type: 'data-script-task-tool', id: `move-${index}`, data: { taskId: 'script-task' } },
        { type: 'tool-move_block', toolCallId: `move-${index}`, state: 'output-available', input: {}, output: { moved: true } },
      ]).flat(),
      { type: 'text', text: '继续处理译文。' },
    ],
  })
  const { rerender } = render(<MessageList messages={[reply(7)]} status="streaming" />)
  const toggle = screen.getByRole('button', { name: '整理剧本 · 第 1 集' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByText('正在移动剧本块 · 另有 1 项进行中 · 移动 7 块')).toBeInTheDocument()
  expect(screen.queryByText('移动剧本块')).not.toBeInTheDocument()
  expect(await screen.findByText('继续处理译文。')).toBeInTheDocument()

  fireEvent.click(toggle)
  expect(screen.getAllByText('移动剧本块')).toHaveLength(7)
  rerender(<MessageList messages={[reply(8, true)]} status="ready" />)
  expect(screen.getByRole('button', { name: '整理剧本 · 第 1 集 · 已完成 · 移动 8 块' })).toHaveAttribute('aria-expanded', 'true')
  expect(screen.queryByText(/正在移动剧本块/)).not.toBeInTheDocument()
  expect(screen.getAllByText('移动剧本块')).toHaveLength(8)
  fireEvent.click(screen.getByRole('button', { name: /整理剧本.*已完成/ }))
  rerender(<MessageList messages={[reply(100, true)]} status="ready" />)
  expect(screen.getByRole('button', { name: /整理剧本.*移动 100 块/ })).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('移动剧本块')).not.toBeInTheDocument()
})

describe('MessageList error & edit interactions', () => {
  test('error status attaches the failure notice and continue action to the transcript end', () => {
    const onContinueTurn = vi.fn()
    render(<MessageList messages={[userMsg('m1', 'hi')]} status="error" onContinueTurn={onContinueTurn} />)
    expect(screen.getByRole('alert')).toHaveTextContent('执行中断')
    fireEvent.click(screen.getByRole('button', { name: '继续' }))
    expect(onContinueTurn).toHaveBeenCalledTimes(1)
    // error 态不再显示思考点
    expect(screen.queryByRole('status', { name: '梦马正在思考' })).toBeNull()
  })

  test('pencil opens the inline editor with the full text; 发送 submits the edit', () => {
    const onEdit = vi.fn()
    render(
      <MessageList
        messages={[userMsg('m1', '帮我分镜'), { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: '好的' }] }]}
        status="ready"
        onEditMessage={onEdit}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    const textarea = screen.getByLabelText('编辑消息内容')
    expect(textarea).toHaveValue('帮我分镜')
    // 气泡被编辑器取代
    expect(screen.queryByRole('button', { name: '编辑消息' })).toBeNull()

    fireEvent.change(textarea, { target: { value: '改成自动分镜' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onEdit).toHaveBeenCalledWith('m1', '改成自动分镜')
    // 编辑器关闭,回到气泡渲染
    expect(screen.queryByLabelText('编辑消息内容')).toBeNull()
  })

  test('取消与 Escape 都放弃编辑且不触发回调', () => {
    const onEdit = vi.fn()
    render(<MessageList messages={[userMsg('m1', '原文')]} status="ready" onEditMessage={onEdit} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    fireEvent.change(screen.getByLabelText('编辑消息内容'), { target: { value: '改过的' } })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onEdit).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('编辑消息内容')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    fireEvent.keyDown(screen.getByLabelText('编辑消息内容'), { key: 'Escape' })
    expect(onEdit).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('编辑消息内容')).toBeNull()
  })

  test('busy (submitted/streaming) hides the edit entry', () => {
    render(<MessageList messages={[userMsg('m1', 'hi')]} status="streaming" onEditMessage={vi.fn()} />)
    expect(screen.queryByRole('button', { name: '编辑消息' })).toBeNull()
  })

  test('renders file parts as download cards and allows file-only empty-text edit', () => {
    const onEdit = vi.fn()
    const message: UIMessage = {
      id: 'm1',
      role: 'user',
      parts: [{ type: 'file', url: 'http://localhost/api/a1/content', mediaType: 'text/plain', filename: 'note.txt' }],
    }
    render(
      <MessageList
        messages={[message]}
        attachments={[{
          id: 'a1',
          originalName: 'note.txt',
          mimeType: 'text/plain',
          sizeBytes: 5,
          createdAt: 1,
          downloadUrl: 'http://localhost/api/a1/content',
        }]}
        status="ready"
        onEditMessage={onEdit}
      />,
    )
    const link = screen.getByRole('link', { name: /note.txt/ })
    expect(link).toHaveAttribute('href', 'http://localhost/api/a1/content')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noreferrer')
    expect(link).toHaveTextContent('TXT')
    expect(link).toHaveTextContent('5B')
    expect(link.closest('[data-testid="dl-message-chips"]')).not.toBeNull()
    expect(screen.queryByTestId('dl-user-text')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onEdit).toHaveBeenCalledWith('m1', '')
  })

  test.each(['user', 'assistant'] as const)('shows a %s image inline and opens its preview', async (role) => {
    const url = 'http://localhost/api/frame/content'
    render(<MessageList status="ready" messages={[{
      id: 'image-message',
      role,
      parts: [{ type: 'file', url, mediaType: 'image/png', filename: 'frame.png' }],
    }]} />)

    const trigger = screen.getByRole('button', { name: 'frame.png预览' })
    expect(within(trigger).getByRole('img', { name: 'frame.png' })).toHaveAttribute('src', url)
    expect(screen.queryByRole('link', { name: /frame\.png/ })).not.toBeInTheDocument()
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'frame.png预览' })
    expect(dialog).toBe(screen.getByTestId('image-preview-overlay'))
    expect(within(dialog).getByRole('img', { name: 'frame.png' })).toHaveAttribute('src', url)
    const download = within(dialog).getByRole('link', { name: '下载图片' })
    expect(download).toHaveAttribute('href', url)
    expect(download).toHaveAttribute('download', 'frame.png')
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭预览' }))
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
  })

  test('falls back to an attachment download if the image cannot load', () => {
    const url = 'http://localhost/api/frame/content'
    render(<MessageList status="ready" messages={[{
      id: 'image-message',
      role: 'user',
      parts: [{ type: 'file', url, mediaType: 'image/tiff', filename: 'frame.tiff' }],
    }]} />)
    fireEvent.error(screen.getByRole('img', { name: 'frame.tiff' }))
    expect(screen.getByRole('link', { name: /frame\.tiff/ })).toHaveAttribute('href', url)
  })

  test('uses the current attachment URL for an image saved before a desktop restart', () => {
    const url = 'http://127.0.0.1:42002/api/frame/content'
    render(<MessageList status="ready" messages={[{
      id: 'restored-image-message',
      role: 'user',
      parts: [{
        type: 'file',
        url: 'http://127.0.0.1:42001/api/frame/content',
        mediaType: 'image/png',
        filename: 'frame.png',
      }],
    }]} attachments={[{
      id: 'frame',
      originalName: 'frame.png',
      mimeType: 'image/png',
      sizeBytes: 5,
      createdAt: 1,
      downloadUrl: url,
    }]} />)
    expect(screen.getByRole('img', { name: 'frame.png' })).toHaveAttribute('src', url)
  })

  test('renders pasted text as a local card without exposing the full text or a link', () => {
    const onEdit = vi.fn()
    const message: UIMessage = {
      id: 'm1',
      role: 'user',
      parts: [{
        type: 'data-pasted-text',
        data: { name: '外. 城郊河滩 - 日 天', text: '很长的正文'.repeat(500) },
      }],
    }
    render(<MessageList messages={[message]} status="ready" onEditMessage={onEdit} />)
    expect(screen.getByTestId('dl-message-chips')).toHaveTextContent('外. 城郊河滩 - 日 天')
    expect(screen.getByTestId('dl-message-chips')).toHaveTextContent('在文本框中显示')
    expect(screen.queryByText('TXT')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByTestId('dl-user-text')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onEdit).toHaveBeenCalledWith('m1', '')
  })

  test('blank edit cannot be submitted', () => {
    const onEdit = vi.fn()
    render(<MessageList messages={[userMsg('m1', '原文')]} status="ready" onEditMessage={onEdit} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    fireEvent.change(screen.getByLabelText('编辑消息内容'), { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    expect(onEdit).not.toHaveBeenCalled()
  })
})

describe('MessageList', () => {
  test('empty conversation introduces creative collaboration', () => {
    render(<MessageList messages={[]} status="ready" />)
    expect(screen.getByText(/你的创作搭档/)).toBeDefined()
    expect(screen.getByText(/梳理故事、打磨角色/)).toBeDefined()
    expect(screen.getByText(/设计分镜和镜头/)).toBeDefined()
  })

  test('user messages align right, assistant renders markdown text', () => {
    const trial = '#/dramas/film/script?flow=pier&node=door&trial=1'
    const messages: UIMessage[] = [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: '帮我分镜' }] },
      { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: `**好的**，[从侧门试播](${trial})` }] },
    ]
    const { container } = render(<MessageList messages={messages} status="ready" />)
    expect(screen.getByText('帮我分镜').closest('[data-role="user"]')).not.toBeNull()
    expect(screen.getByText('好的').tagName).toBe('STRONG')
    expect(screen.getByRole('link', { name: '从侧门试播' })).toHaveAttribute('href', trial)
    expect(container.querySelectorAll('[data-role="assistant"]').length).toBe(1)
  })

  test('renders anchored activity after its message and before the next message', () => {
    const messages: UIMessage[] = [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: '第一问' }] },
      { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '第一答' }] },
      { id: 'm2', role: 'user', parts: [{ type: 'text', text: '第二问' }] },
    ]
    render(
      <MessageList
        messages={messages}
        status="ready"
        renderAfterMessage={(message) =>
          message.id === 'a1' ? <span data-testid="anchored-activity">变更卡</span> : null
        }
      />,
    )

    const answer = screen.getByText('第一答').closest('[data-role="assistant"]')!
    const activity = screen.getByTestId('anchored-activity')
    const nextQuestion = screen.getByText('第二问').closest('[data-role="user"]')!
    expect(answer.compareDocumentPosition(activity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(activity.compareDocumentPosition(nextQuestion) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('selection and attachment chips render above the text bubble', () => {
    const messages: UIMessage[] = [
      {
        id: 'm1',
        role: 'user',
        parts: [
          { type: 'text', text: '精简一下' },
          {
            type: 'data-selection',
            data: {
              episodeId: 'episode_001',
              blockType: 'dialogue',
              anchors: [{ blockId: 'block_004', from: 0, to: 5 }],
              preview: '她轻轻推开窗。',
            },
          },
          {
            type: 'file',
            url: 'http://localhost/api/a1/content',
            mediaType: 'text/plain',
            filename: 'note.txt',
          },
        ],
      },
    ]
    render(
      <>
        <MessageList messages={messages} status="ready" />
        <SelectionRequestProbe />
      </>,
    )

    const card = screen.getByTestId('dl-selection-card')
    expect(card).toHaveAttribute('data-variant', 'sent')
    expect(card).toHaveTextContent('她轻轻推开窗。')
    // 标签只保留摘要,不显示块类型。
    expect(card).not.toHaveTextContent('台词')
    const chips = screen.getByTestId('dl-message-chips')
    const textBubble = screen.getByTestId('dl-user-text')
    const file = screen.getByRole('link', { name: /note.txt/ })
    expect(textBubble).toHaveClass('bg-accent-tint', 'text-foreground')
    expect(chips.contains(card)).toBe(true)
    expect(chips).toContainElement(file)
    expect(chips).toHaveClass('mb-2')
    expect(file).toHaveClass('rounded-xl', 'bg-muted/55', 'p-2')
    expect(chips.compareDocumentPosition(textBubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(textBubble.contains(screen.getByText('精简一下'))).toBe(true)
    expect(textBubble.contains(card)).toBe(false)
    expect(card.closest('[data-role="user"]')).not.toBeNull()

    // 点击卡片 = 请剧本视图选中这段范围(卡片带着锚点,不只是文字)。
    fireEvent.click(screen.getByRole('button', { name: '在剧本中选中' }))
    expect(screen.getByTestId('selection-request')).toHaveTextContent(
      JSON.stringify({ episodeId: 'episode_001', anchors: [{ blockId: 'block_004', from: 0, to: 5 }] }),
    )
  })

  test('tool parts render as ToolCard inside the flow', () => {
    const messages: UIMessage[] = [
      {
        id: 'm1',
        role: 'assistant',
        parts: [
          { type: 'tool-read_script', toolCallId: 'tc1', state: 'input-available', input: {} },
        ],
      },
    ]
    render(<MessageList messages={messages} status="streaming" />)
    expect(screen.getByText('查阅剧本')).toBeDefined()
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('读取剧本')).toBeDefined()
  })

  test('streaming status shows the 16-dot matrix thinking loader', () => {
    const messages: UIMessage[] = []
    const { container } = render(<MessageList messages={messages} status="streaming" />)
    const loader = screen.getByRole('status', { name: '梦马正在思考' })
    expect(loader.querySelectorAll('.pi-thinking-dot')).toHaveLength(16)
    // 内圈 4 点(索引 5,6,9,10)先亮,外圈延迟 192ms 跟进
    const inner = [5, 6, 9, 10]
    const dots = [...loader.querySelectorAll<HTMLSpanElement>('.pi-thinking-dot')]
    dots.forEach((dot, i) => {
      expect(dot.style.getPropertyValue('--d')).toBe(inner.includes(i) ? '0' : '192')
    })
    expect(container.querySelector('[data-role]')).toBeNull()
  })

  test('long user text folds with an expand toggle, short text stays plain', async () => {
    const { fireEvent } = await import('@testing-library/react')
    const longText = '这段文本很长。'.repeat(30) // 210 字,超过折叠阈值
    const shortText = '帮我分镜'
    const messages: UIMessage[] = [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: longText }] },
      { id: 'm2', role: 'user', parts: [{ type: 'text', text: shortText }] },
    ]
    const { container } = render(<MessageList messages={messages} status="ready" />)

    // 长文本默认折叠为 5 行:开关是箭头图标,在最后一行文字下面独立一行,
    // 不绝对定位、文本列不留白
    const longP = screen.getByText(longText)
    expect(longP.parentElement).toHaveClass('line-clamp-5')
    expect(longP.parentElement).not.toHaveClass('pr-6')
    const toggle = screen.getByRole('button', { name: '展开' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle.textContent).toBe('')
    expect(toggle.querySelector('svg')).not.toBeNull()
    expect(toggle).not.toHaveClass('absolute')
    // 按钮紧跟在文本块之后 = 独占一行,位于最后一行文字下面
    expect(toggle.previousElementSibling?.tagName).toBe('DIV')

    // 短文本保持原有渲染,无折叠、无切换按钮
    const shortP = screen.getByText(shortText)
    expect(shortP.parentElement).not.toHaveClass('line-clamp-5')
    expect(shortP.closest('[data-role="user"]')?.querySelector('button')).toBeNull()

    // 点击展开 → 去掉 clamp、开关变「收起」;再点收起 → 恢复折叠
    fireEvent.click(toggle)
    expect(screen.getByText(longText).parentElement).not.toHaveClass('line-clamp-5')
    const collapse = screen.getByRole('button', { name: '收起' })
    expect(collapse).toHaveAttribute('aria-expanded', 'true')
    expect(collapse.querySelector('svg')).not.toBeNull()
    fireEvent.click(collapse)
    expect(container.querySelector('div.line-clamp-5')).not.toBeNull()
    expect(screen.getByRole('button', { name: '展开' })).toHaveAttribute('aria-expanded', 'false')
  })

  test('collapse preview merges hard newlines so every clamped line stays text', () => {
    // 多空行长文本:空行也占 line-clamp 行数,不合并的话原生省略号会落在
    // 某行行首,那一行就只剩「…」没有字。
    const paragraphy = `${'第一段内容，字里行间有信息。'.repeat(6)}\n\n`.repeat(8)
    const messages: UIMessage[] = [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: paragraphy }] },
    ]
    const { container } = render(<MessageList messages={messages} status="ready" />)
    const clamped = container.querySelector('div.line-clamp-5')
    expect(clamped).not.toBeNull()
    // 折叠预览合并硬换行:每行都是真实文字
    expect(clamped!.textContent).not.toContain('\n')
  })

  test('assistant markdown renders GFM tables as real table elements', () => {
    const messages: UIMessage[] = [
      {
        id: 'm1',
        role: 'assistant',
        parts: [
          { type: 'text', text: '| 角色 | 备注 |\n| --- | --- |\n| 林萧 | 复古风 |' },
        ],
      },
    ]
    const { container } = render(<MessageList messages={messages} status="ready" />)
    const table = container.querySelector('table')
    expect(table).not.toBeNull()
    expect(table?.querySelector('th')?.textContent).toBe('角色')
    expect(table?.querySelector('td')?.textContent).toBe('林萧')
  })

  describe('scroll following', () => {
    const scrollEl = (container: HTMLElement) =>
      container.querySelector<HTMLElement>('.overflow-y-auto')!

    // jsdom 的 scrollHeight/clientHeight 恒为 0,按场景注入视口度量。
    const setMetrics = (el: HTMLElement, scrollHeight: number, clientHeight: number) => {
      Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
      Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight })
      el.getBoundingClientRect = () => ({ height: clientHeight }) as DOMRect
    }

    const chat = (n: number): UIMessage[] =>
      Array.from({ length: n }, (_, i) => ({
        id: `m${i}`,
        role: 'assistant' as const,
        parts: [{ type: 'text' as const, text: `回复 ${i}` }],
      }))

    test('streaming chunks keep the view pinned while at the bottom', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)
      expect(el.scrollTop).toBe(1000)
      setMetrics(el, 1400, 400)
      rerender(<MessageList messages={chat(5)} status="streaming" />)
      expect(el.scrollTop).toBe(1400)
    })

    test('coalesces content-growth pins into one animation frame', () => {
      const frameCallbacks = new Map<number, FrameRequestCallback>()
      let nextFrameId = 0
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        const id = ++nextFrameId
        frameCallbacks.set(id, callback)
        return id
      })
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
        frameCallbacks.delete(id)
      })
      let observerCallback: ResizeObserverCallback | undefined
      vi.stubGlobal('ResizeObserver', class {
        constructor(callback: ResizeObserverCallback) {
          observerCallback = callback
        }
        observe() {}
        disconnect() {}
      })

      const { container } = render(<MessageList messages={chat(3)} status="ready" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      const scrollWrites: number[] = []
      Object.defineProperty(el, 'scrollTop', {
        configurable: true,
        get: () => scrollWrites.at(-1) ?? 0,
        set: (value: number) => scrollWrites.push(value),
      })

      observerCallback?.([], {} as ResizeObserver)
      observerCallback?.([], {} as ResizeObserver)
      observerCallback?.([], {} as ResizeObserver)
      expect(scrollWrites).toHaveLength(0)

      frameCallbacks.forEach((callback) => callback(performance.now()))
      expect(scrollWrites).toEqual([1000])
    })

    test('fractional viewport heights do not detach a programmatically pinned view', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="ready" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 343)
      el.getBoundingClientRect = () => ({ height: 343.3984375 }) as DOMRect
      // 分数 CSS 视口下浏览器把 scrollTop 钳到 656.5;整数 clientHeight 算出
      // 0.5px 的虚假离底,曾让 detached=true、下一轮停止跟随。
      el.scrollTop = 656.5
      fireEvent.scroll(el)

      expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull()
      setMetrics(el, 1400, 343)
      rerender(<MessageList messages={chat(4)} status="streaming" />)
      expect(el.scrollTop).toBe(1400)
    })

    test('a delayed scroll event after content growth does not detach the view', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)

      // 真实浏览器会把 pin 写入的 1000 钳到最大值 600。
      el.scrollTop = 600
      fireEvent.scroll(el)
      // 内容随后长高,但延迟到达的 scroll 事件仍带着旧的 scrollTop。
      // 这不是用户上翻,不能关闭跟随。
      setMetrics(el, 1400, 400)
      fireEvent.scroll(el)

      expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull()
      rerender(<MessageList messages={chat(5)} status="streaming" />)
      expect(el.scrollTop).toBe(1400)
    })

    test('smoothed assistant text growth stays pinned without a messages update', async () => {
      const messages: UIMessage[] = [{
        id: 'a1',
        role: 'assistant',
        parts: [{ type: 'text', text: '港口在深夜醒着。'.repeat(20) }],
      }]
      const { container } = render(<MessageList messages={messages} status="streaming" />)
      const el = scrollEl(container)
      const assistant = container.querySelector('[data-role="assistant"]')!
      Object.defineProperty(el, 'clientHeight', { configurable: true, value: 200 })
      Object.defineProperty(el, 'scrollHeight', {
        configurable: true,
        get: () => 200 + (assistant.textContent?.length ?? 0) * 20,
      })

      await waitFor(() => expect(assistant.textContent!.length).toBeGreaterThan(8), {
        timeout: 5000,
        interval: 50,
      })
      // jsdom 不会把 scrollTop 钳制到 scrollHeight - clientHeight;与上方
      // 滚动测试一致,断言 pin 写入的值,真实浏览器会自行钳制到最大位置。
      await waitFor(() => expect(el.scrollTop).toBe(el.scrollHeight))
    })

    test('wheeling up detaches at once, so the next chunk leaves the view alone', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)
      expect(el.scrollTop).toBe(1000)

      // 意图事件先于位置判断:即刻停止跟随,不等滚出任何缓冲区
      fireEvent.wheel(el, { deltaY: -120 })
      el.scrollTop = 200
      setMetrics(el, 1400, 400)
      rerender(<MessageList messages={chat(5)} status="streaming" />)
      expect(el.scrollTop).toBe(200)
    })

    test('dragging the scrollbar away from the bottom also detaches', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)

      // 拖滚动条没有 wheel 事件,只能靠 scroll 事件的位置兜底
      el.scrollTop = 400
      fireEvent.scroll(el)
      setMetrics(el, 1400, 400)
      rerender(<MessageList messages={chat(5)} status="streaming" />)
      expect(el.scrollTop).toBe(400)
    })

    test('returning to within the bottom epsilon resumes following', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)

      fireEvent.wheel(el, { deltaY: -120 })
      el.scrollTop = 200
      fireEvent.scroll(el)
      setMetrics(el, 1400, 400)
      rerender(<MessageList messages={chat(5)} status="streaming" />)
      expect(el.scrollTop).toBe(200)

      // 用户自己回到距底 8px 内(1400 - 1000 - 400 = 0)→ 恢复跟随
      el.scrollTop = 1000
      fireEvent.scroll(el)
      setMetrics(el, 1800, 400)
      rerender(<MessageList messages={chat(6)} status="streaming" />)
      expect(el.scrollTop).toBe(1800)
    })

    test('detaching reveals a jump-to-bottom control that re-pins on click', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)
      expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull()

      fireEvent.wheel(el, { deltaY: -200 })
      el.scrollTop = 100
      setMetrics(el, 1600, 400)
      rerender(<MessageList messages={chat(5)} status="streaming" />)
      expect(el.scrollTop).toBe(100)

      const jump = screen.getByRole('button', { name: '回到底部' })
      fireEvent.click(jump)
      expect(el.scrollTop).toBe(1600)
      // 自己滚回底部后提示收起,跟随重新开启
      expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull()
      setMetrics(el, 2000, 400)
      rerender(<MessageList messages={chat(6)} status="streaming" />)
      expect(el.scrollTop).toBe(2000)
    })

    test('sending a new message re-pins the view to the bottom', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)
      // 用户上翻,暂停跟随
      fireEvent.wheel(el, { deltaY: -120 })
      el.scrollTop = 200
      setMetrics(el, 1400, 400)
      const withUser: UIMessage[] = [
        ...chat(4),
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: '继续' }] },
      ]
      rerender(<MessageList messages={withUser} status="submitted" />)
      expect(el.scrollTop).toBe(1400)
    })

    test('a user message still re-pins when an assistant placeholder arrives with it', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)

      fireEvent.wheel(el, { deltaY: -120 })
      el.scrollTop = 200
      setMetrics(el, 1400, 400)
      const batched: UIMessage[] = [
        ...chat(4),
        userMsg('u1', '用 AI 改这一句'),
        { id: 'a-next', role: 'assistant', parts: [] },
      ]
      rerender(<MessageList messages={batched} status="submitted" />)

      // The last item is already the assistant placeholder, but the new user
      // message still owns the jump to the latest turn.
      expect(el.scrollTop).toBe(1400)
    })
  })
})

describe('assistant streaming text pacing', () => {
  const assistant = (text: string): UIMessage => ({
    id: 'a1',
    role: 'assistant',
    parts: [{ type: 'text', text }],
  })

  test('a burst of arrived text is revealed progressively, not in one frame', async () => {
    // 上游实测会在 ~0.5s 内把整段正文推完,界面需要按节奏吐字。
    const text = '港口在深夜醒着。'.repeat(20)
    const { container, rerender } = render(
      <MessageList messages={[assistant(text)]} status="streaming" />,
    )
    const node = container.querySelector('[data-role="assistant"]')!
    expect(node.textContent!.length).toBeLessThan(text.length)

    await waitFor(() => expect(node.textContent!.length).toBeGreaterThan(0), { timeout: 2000 })

    // 流结束后立即补齐,不留下「还在打字」的尾巴。
    rerender(<MessageList messages={[assistant(text)]} status="ready" />)
    await waitFor(() => expect(node.textContent).toBe(text), { timeout: 3000 })
  })

  test('finished history renders the full text on first paint', () => {
    const text = '历史回复内容。'.repeat(30)
    const { container } = render(<MessageList messages={[assistant(text)]} status="ready" />)
    expect(container.querySelector('[data-role="assistant"]')!.textContent).toBe(text)
  })
})

test('reduced motion renders streamed assistant text in full immediately', () => {
  const text = '减少动态效果时不应有打字节奏。'.repeat(10)
  const original = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
  try {
    const { container } = render(
      <MessageList
        messages={[{ id: 'a1', role: 'assistant', parts: [{ type: 'text', text }] }]}
        status="streaming"
      />,
    )
    expect(container.querySelector('[data-role="assistant"]')!.textContent).toBe(text)
  } finally {
    window.matchMedia = original
  }
})

describe('activity feed', () => {
  const readTool = (id: string, name: string, over: Record<string, unknown> = {}) => ({
    type: `tool-${name}`,
    toolCallId: id,
    state: 'output-available' as const,
    output: {},
    toolMetadata: { impact: 'read' },
    ...over,
  })
  const writeTool = (id: string, name: string, over: Record<string, unknown> = {}) => ({
    type: `tool-${name}`,
    toolCallId: id,
    state: 'output-available' as const,
    output: {},
    toolMetadata: { impact: 'write', resource: 'character' },
    ...over,
  })
  const assistant = (parts: UIMessage['parts'], id = 'a1'): UIMessage => ({ id, role: 'assistant', parts })

  test('adjacent read calls render one collapsed group', () => {
    render(
      <MessageList
        messages={[
          assistant([
            readTool('t1', 'list_characters') as never,
            readTool('t2', 'list_props') as never,
          ]),
        ]}
        status="ready"
      />,
    )
    expect(screen.getByText('查阅角色和道具')).toBeInTheDocument()
    expect(screen.queryByText('查询角色')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('查询角色')).toBeInTheDocument()
    expect(screen.getByText('查询道具')).toBeInTheDocument()
  })

  test('write calls render a resource change card with the entity name', () => {
    render(
      <MessageList
        messages={[
          assistant([
            writeTool('w1', 'upsert_character', { output: { character: { id: 'c1', name: '老周' } } }) as never,
          ]),
        ]}
        status="ready"
      />,
    )
    expect(screen.getByText('已保存角色')).toBeInTheDocument()
    expect(screen.getByText('老周')).toBeInTheDocument()
  })

  test('reasoning renders as a single line and expands on demand', () => {
    render(
      <MessageList
        messages={[assistant([{ type: 'reasoning', text: '先梳理角色动机', state: 'done' }])]}
        status="ready"
      />,
    )
    expect(screen.getByText('思考过程')).toBeInTheDocument()
    expect(screen.queryByText('先梳理角色动机')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('先梳理角色动机')).toBeInTheDocument()
  })

  test('text between read calls breaks the fold group', () => {
    render(
      <MessageList
        messages={[
          assistant([
            readTool('t1', 'list_characters') as never,
            { type: 'text', text: '先查角色,再查道具。' },
            readTool('t2', 'list_props') as never,
          ]),
        ]}
        status="ready"
      />,
    )
    expect(screen.getByText('查阅角色')).toBeVisible()
    expect(screen.getByText('查阅道具')).toBeVisible()
  })

  test('legacy history folds only whitelisted reads and keeps writes visible', () => {
    render(
      <MessageList
        messages={[
          assistant([
            { type: 'tool-read_script', toolCallId: 'r1', state: 'output-available', input: {}, output: {} } as never,
            { type: 'tool-delete_character', toolCallId: 'd1', state: 'output-available', input: {}, output: {} } as never,
          ]),
        ]}
        status="ready"
      />,
    )
    expect(screen.getByText('查阅剧本')).toBeInTheDocument()
    expect(screen.getByText('删除角色')).toBeInTheDocument()
  })

  test('the dots loader only appears before any visible activity', () => {
    const { rerender } = render(<MessageList messages={[]} status="submitted" />)
    expect(screen.getByRole('status', { name: '梦马正在思考' })).toBeInTheDocument()

    rerender(
      <MessageList messages={[assistant([{ type: 'text', text: '开始处理' }])]} status="streaming" />,
    )
    expect(screen.queryByRole('status', { name: '梦马正在思考' })).not.toBeInTheDocument()

    rerender(<MessageList messages={[assistant([readTool('t1', 'list_characters') as never])]} status="streaming" />)
    expect(screen.queryByRole('status', { name: '梦马正在思考' })).not.toBeInTheDocument()
  })
})

describe('resource refs', () => {
  const userContextRef = (id: string, label = id) => ({
    type: 'data-resource-ref',
    data: {
      role: 'context',
      groupId: 'canvas:user-roll',
      ref: {
        v: 1,
        kind: 'production-roll',
        id,
        episodeId: 'episode_001',
        sceneId: 'scene_001',
        rollId: id,
        snapshot: { label },
      },
    },
  }) as const

  test('renders user context before bubble text, navigates, and ignores malformed refs', async () => {
    const runtime = createTestRuntime()
    const episodeId = runtime.session.getEpisodeIds()[0]!
    const scene = runtime.session.getSceneProjection(runtime.entityStore, 'scene_001' as never)!
    runtime.session.upsertProductionRoll({ id: 'proll_001', episodeId, sceneId: scene.sceneId, order: 0, createdAt: 1 })
    const onNavigate = vi.fn()
    const malformed = {
      type: 'data-resource-ref',
      data: { role: 'context', groupId: 'bad', ref: { kind: 'production-roll' } },
    }
    const messages: UIMessage[] = [{
      id: 'user-context',
      role: 'user',
      parts: [
        { type: 'text', text: '文本 A' },
        userContextRef('proll_001', '胶片 1'),
        { type: 'text', text: '文本 B' },
        malformed,
        { type: 'file', url: 'http://localhost/api/a1/content', mediaType: 'text/plain', filename: 'note.txt' },
        {
          type: 'data-selection',
          data: {
            episodeId: 'episode_001',
            blockType: 'dialogue',
            anchors: [{ blockId: 'block_004', from: 0, to: 5 }],
            preview: '她轻轻推开窗。',
          },
        },
      ] as never,
    }]
    const originalParts = [...messages[0]!.parts]
    render(
      <AppRuntimeContext.Provider value={runtime}>
        <MessageList messages={messages} status="ready" onResourceNavigate={onNavigate} />
      </AppRuntimeContext.Provider>,
    )

    const tag = await screen.findByRole('button', { name: /胶片 1/ })
    expect(tag.closest('[data-role="user"]')).not.toBeNull()
    expect(tag.closest('[data-testid="dl-user-text"]')).not.toBeNull()
    expect(screen.getAllByTestId('dl-resource-tag')).toHaveLength(1)
    expect(groupDramaResourceRefParts(messages[0]!.parts)).toHaveLength(1)
    expect(messages[0]!.parts).toEqual(originalParts)
    const user = tag.closest('[data-role="user"]')!
    const renderedParts = [...user.querySelectorAll('[data-testid="dl-user-text"], [data-testid="dl-message-chips"]')]
      .filter((element) => !element.parentElement?.closest('[data-testid="dl-message-chips"]'))
    expect(renderedParts[0]).toHaveTextContent('note.txt')
    expect(renderedParts[0]).toHaveTextContent('她轻轻推开窗。')
    const bubbleText = renderedParts[1]!.textContent ?? ''
    expect(bubbleText.indexOf('胶片 1')).toBeGreaterThanOrEqual(0)
    expect(bubbleText.indexOf('胶片 1')).toBeLessThan(bubbleText.indexOf('文本 A'))
    expect(bubbleText.indexOf('文本 A')).toBeLessThan(bubbleText.indexOf('文本 B'))
    expect(renderedParts[1]).toContainElement(tag)
    fireEvent.click(tag)
    expect(onNavigate).toHaveBeenCalledWith({
      view: 'production', episodeId, sceneId: scene.sceneId, focusId: 'proll_001',
    })
  })

  test('nonadjacent user context runs keep independent folding without key collisions', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const runtime = createTestRuntime()
    const firstRun = [1, 2, 3, 4].map((index) => userContextRef(`missing_${index}`))
    const secondRun = [5, 6, 7, 8].map((index) => userContextRef(`missing_${index}`))
    render(
      <AppRuntimeContext.Provider value={runtime}>
        <MessageList messages={[{
          id: 'user-context-runs', role: 'user',
          parts: [...firstRun, { type: 'text', text: '两组引用' }, ...secondRun] as never,
        }]} status="ready" />
      </AppRuntimeContext.Provider>,
    )
    await screen.findAllByRole('button', { name: '展开其余 1 个资源标签' })
    fireEvent.click(screen.getAllByRole('button', { name: '展开其余 1 个资源标签' })[0]!)
    expect(screen.queryByText('missing_8')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '展开其余 1 个资源标签' }))
    expect(screen.getAllByRole('button', { name: '收起资源标签' })).toHaveLength(2)
    expect(consoleError).not.toHaveBeenCalled()
  })

  test('places interleaved attachments above all text parts and preserves text order', () => {
    const messages: UIMessage[] = [{
      id: 'ordered-file', role: 'user',
      parts: [
        { type: 'text', text: '前文' },
        { type: 'file', url: 'http://localhost/api/a1/content', mediaType: 'text/plain', filename: 'note.txt' },
        { type: 'text', text: '后文' },
      ],
    }]
    render(<MessageList messages={messages} status="ready" />)
    const user = document.querySelector('[data-role="user"]')!
    const rendered = [...user.querySelectorAll('[data-testid="dl-user-text"], [data-testid="dl-message-chips"]')]
    expect(rendered).toHaveLength(3)
    expect(rendered[0]).toHaveTextContent('note.txt')
    expect(rendered[1]).toHaveTextContent('前文')
    expect(rendered[2]).toHaveTextContent('后文')
  })

  const storyboardToolPart = (over: Record<string, unknown> = {}) => ({
    type: 'tool-create_storyboard_shots',
    toolCallId: 'story-1',
    state: 'output-available',
    input: {
      episodeId: 'episode_001',
      sceneId: 'scene_001',
      shots: [{ description: 'a' }, { description: 'b' }],
    },
    output: { shotIds: ['shot_1', 'shot_2'] },
    ...over,
  })
  const storyboardRefPart = {
    type: 'data-resource-ref',
    data: {
      role: 'result',
      groupId: 'tool-result:story-1',
      ref: {
        v: 1,
        kind: 'storyboard',
        id: 'scene_001',
        episodeId: 'episode_001',
        sceneId: 'scene_001',
        snapshot: { label: '分镜板' },
      },
    },
  } as const

  test('renders a resource tag after its tool and navigates on click', async () => {
    const runtime = createTestRuntime()
    const onNavigate = vi.fn()
    const messages: UIMessage[] = [
      {
        id: 'm1',
        role: 'assistant',
        parts: [storyboardToolPart() as never, storyboardRefPart as never],
      },
    ]
    render(
      <AppRuntimeContext.Provider value={runtime}>
        <MessageList messages={messages} status="ready" onResourceNavigate={onNavigate} />
      </AppRuntimeContext.Provider>,
    )

    const tag = await screen.findByRole('button', { name: /分镜板/ })
    expect(tag).toHaveTextContent('分镜板')
    fireEvent.click(tag)
    expect(onNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ view: 'storyboard', sceneId: 'scene_001' }),
    )
    // The component renders the tag without stripping the ref part or
    // reordering the tool/text parts it was given.
    expect(messages[0]!.parts).toContainEqual(storyboardRefPart)
    expect(messages[0]!.parts[0]).toMatchObject({ type: 'tool-create_storyboard_shots' })
  })

  test('nonadjacent runs of the same group keep independent expansion state', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const runtime = createTestRuntime()
    const episodeId = runtime.session.getEpisodeIds()[0]!
    const shotRef = (id: string) => ({
      type: 'data-resource-ref',
      data: {
        role: 'result',
        groupId: 'tool-result:story-1',
        ref: {
          v: 1,
          kind: 'shot',
          id,
          episodeId,
          sceneId: 'scene_001',
          snapshot: { label: id },
        },
      },
    }) as const
    const firstRun = [1, 2, 3, 4].map((index) => shotRef(`shot_${index}`))
    const secondRun = [5, 6, 7, 8].map((index) => shotRef(`shot_${index}`))
    const view = render(
      <AppRuntimeContext.Provider value={runtime}>
        <MessageList
          messages={[{
            id: 'm1',
            role: 'assistant',
            parts: [...firstRun, { type: 'text', text: '两轮结果' }, ...secondRun] as never,
          }]}
          status="ready"
          onResourceNavigate={vi.fn()}
        />
      </AppRuntimeContext.Provider>,
    )
    await screen.findAllByRole('button', { name: '展开其余 1 个资源标签' })
    const expandFirst = screen.getAllByRole('button', { name: '展开其余 1 个资源标签' })[0]!
    fireEvent.click(expandFirst)
    expect(screen.queryByText('shot_8')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '展开其余 1 个资源标签' }))
    expect(screen.getAllByRole('button', { name: '收起资源标签' })).toHaveLength(2)
    fireEvent.click(screen.getAllByRole('button', { name: '收起资源标签' })[0]!)
    expect(screen.getAllByRole('button', { name: '展开其余 1 个资源标签' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: '收起资源标签' })).toHaveAttribute('aria-expanded', 'true')

    view.rerender(
      <AppRuntimeContext.Provider value={runtime}>
        <MessageList
          messages={[{
            id: 'm1',
            role: 'assistant',
            parts: [...firstRun, shotRef('shot_9'), { type: 'text', text: '两轮结果' }, ...secondRun] as never,
          }]}
          status="ready"
          onResourceNavigate={vi.fn()}
        />
      </AppRuntimeContext.Provider>,
    )
    expect(screen.getByRole('button', { name: '展开其余 2 个资源标签' })).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('button', { name: '展开其余 1 个资源标签' }))
    expect(screen.getByText('shot_8')).toBeInTheDocument()
    expect(screen.queryByText('shot_9')).not.toBeInTheDocument()
    expect(consoleError).not.toHaveBeenCalled()
  })
})
