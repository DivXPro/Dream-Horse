import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import type { ComponentProps } from 'react'
import { webcrypto } from 'node:crypto'
import { describe, expect, test, vi } from 'vitest'
import { createDramaSession, createMemoryEntityStore, INTERACTIVE_SCRIPT_ID } from '@dreamloom/script-core'
import type { InteractiveFlow, InteractiveNode, InteractiveProject, NodeRef } from '@dreamloom/script-core'
import type { FilmPlayerSnapshot } from '@dreamloom/wrangler'
import type { FilmPlayerViewState } from '@dreamloom/wrangler-player'
import { selectBlockRanges } from '@dreamloom/script-react'
import type { Editor } from '@tiptap/core'
import { AGENT_PROMPT_EVENT } from '../agent/prompt-request.js'
import { InteractiveProjectView } from '../views/InteractiveProjectView.js'
import type { ImageAssetPicker } from '../components/ImageEditReferences.js'
import type { InteractiveFlowCanvas } from './InteractiveFlowCanvas.js'

vi.mock('../runtime.js', () => ({
  useAppRuntime: () => runtime,
}))

vi.mock('../router.js', () => ({
  useHashRoute: () => ({ route: { name: 'script' }, navigate: vi.fn() }),
  buildHash: () => '',
}))

vi.mock('../components/ImageEditReferences.js', () => ({
  ImageAssetPicker: ({ onConfirm }: ComponentProps<typeof ImageAssetPicker>) => (
    <button type="button" onClick={() => onConfirm([{
      assetId: 'drama-asset:shared%20drama/rare%2Fart', title: 'Rare art', source: 'media', path: [],
    }])}>使用测试素材</button>
  ),
}))

vi.mock('./InteractiveFlowCanvas.js', () => ({
  InteractiveFlowCanvas: ({ flow, onEdgeMenu }: ComponentProps<typeof InteractiveFlowCanvas>) => (
    <div>{flow.edges.map((edge) => <button key={edge.id} type="button"
      onContextMenu={(event) => onEdgeMenu?.(event, edge)}>画布连线 {edge.id}</button>)}</div>
  ),
}))

vi.mock('./InteractivePlayPanel.js', () => ({
  InteractivePlayPanel: ({ view }: { view: { current?: { nodeId: string } } }) => <span>{view.current?.nodeId}</span>,
  InteractivePlayStage: ({ startAt, onState }: {
    startAt: NodeRef
    onState: (state: FilmPlayerViewState) => void
  }) => {
    useEffect(() => {
      onState({
        film: { current: startAt, trail: [] } as unknown as FilmPlayerSnapshot,
        mediaStatus: 'idle',
        paused: true,
        mediaTimeMs: 0,
        durationMs: undefined,
        pluginIssue: undefined,
      })
    }, [onState, startAt])
    return null
  },
}))

const node: InteractiveNode = {
  id: 'opening',
  name: '开场',
  sceneId: 'opening-scene',
  x: 0,
  y: 0,
  media: { kind: 'video' },
}

const flow: InteractiveFlow = {
  id: 'warehouse',
  name: '旧仓库',
  variables: [],
  nodes: [node],
  edges: [{
    id: 'route',
    label: '去码头',
    kind: 'choice',
    order: 0,
    from: { flowId: 'warehouse', nodeId: node.id },
    to: { flowId: 'pier', nodeId: 'arrival' },
  }],
}

const project: InteractiveProject = {
  variables: [],
  flows: [flow, {
    id: 'pier', name: '码头', variables: [], edges: [],
    nodes: [{ ...node, id: 'arrival', name: '抵达码头', sceneId: 'arrival-scene' }],
  }],
  entry: { flowId: flow.id, nodeId: node.id },
}

const runtime = {
  dramaId: 'drama',
  assetStore: { url: (id: string) => `/assets/${id}`, upload: vi.fn() },
  agent: {
    baseUrl: '/api',
    dramaId: 'drama',
    fetchFn: vi.fn<typeof fetch>(),
  },
  session: Object.assign(createDramaSession({
    dramaId: 'drama',
    interactiveProject: project,
    episodes: {
      [INTERACTIVE_SCRIPT_ID]: {
        episodeId: INTERACTIVE_SCRIPT_ID,
        order: 0,
        title: '旧仓库',
        blocks: [
          { type: 'sceneHeading', blockId: 'opening-heading', sceneId: node.sceneId, intExt: 'INT', setId: null, timeOfDay: '夜', omitted: false, text: '旧仓库' },
          { type: 'action', blockId: 'opening-text', text: '雨水打在旧仓库的门上。' },
        ],
      },
    },
  }), {
    getInteractiveProject: vi.fn(() => project),
    updateInteractiveNode: vi.fn(),
    setInteractiveEntry: vi.fn(),
    addInteractiveJumpNode: vi.fn(),
    upsertInteractiveEdge: vi.fn(),
    setInteractiveResultTarget: vi.fn(),
    removeInteractiveEdge: vi.fn(),
    removeInteractiveNode: vi.fn(),
    recordInteractiveEdit: <Value,>(edit: () => Value) => edit(),
  }),
  entityStore: createMemoryEntityStore(),
}

async function openNode() {
  const user = userEvent.setup()
  render(<InteractiveProjectView />)
  await user.click(within(screen.getByRole('navigation', { name: '场次节点' })).getByRole('button', { name: /开场/ }))
  return user
}

async function editConnection(user: Awaited<ReturnType<typeof openNode>>, edge: HTMLElement) {
  fireEvent.contextMenu(edge)
  await user.click(within(screen.getByRole('menu', { name: '连线操作' })).getByRole('menuitem', { name: '编辑连线' }))
}

describe('interactive inspector', () => {
  test('keeps the inspector out of the workspace until a node is selected', async () => {
    const user = userEvent.setup()
    render(<InteractiveProjectView />)

    const workspace = screen.getByTestId('interactive-project-view')
    expect(workspace).toHaveAttribute('data-inspector', 'closed')
    expect(screen.queryByRole('complementary', { name: '节点属性' })).not.toBeInTheDocument()

    await user.click(within(screen.getByRole('navigation', { name: '场次节点' })).getByRole('button', { name: /开场/ }))
    expect(workspace).toHaveAttribute('data-inspector', 'open')
    expect(screen.getByRole('complementary', { name: '节点属性' })).toBeVisible()
  })

  test('edits the node name inline without repeating a second name field', async () => {
    const user = await openNode()

    const heading = screen.getByRole('heading', { name: '开场' })
    const name = within(heading).getByRole('textbox', { name: '节点名称' })
    expect(screen.getAllByRole('textbox', { name: '节点名称' })).toHaveLength(1)

    await user.clear(name)
    await user.type(name, '雨夜开场')
    await user.tab()

    expect(runtime.session.updateInteractiveNode).toHaveBeenCalledWith(project.entry, { name: '雨夜开场' })
  })

  test('shows the video source card directly under playback media', async () => {
    await openNode()

    const playback = within(screen.getByRole('region', { name: '播放素材' }))
    expect(playback.queryByText('播放类型')).not.toBeInTheDocument()
    const source = within(playback.getByRole('region', { name: '视频来源' }))
    expect(source.getByRole('button', { name: '选择视频' })).toHaveTextContent('从本项目制片或媒体集选择')
  })

  test('groups content, playback, connections, components, and variables in the approved order', async () => {
    await openNode()
    const inspector = within(screen.getByRole('complementary', { name: '节点属性' }))

    expect(inspector.getByRole('region', { name: '场次内容' })).toBeVisible()
    expect(inspector.getByRole('region', { name: '播放素材' })).toBeVisible()
    expect(inspector.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
      .toEqual(['剧情连线', '交互组件', '变量'])
    expect(inspector.getByText('起点', { exact: true })).toBeVisible()
    expect(inspector.queryByRole('button', { name: '设为起点' })).not.toBeInTheDocument()
    expect(inspector.queryByRole('link', { name: /分镜/ })).not.toBeInTheDocument()
    expect(inspector.queryByText('来向')).not.toBeInTheDocument()
  })

  test('switches screenplay formats and toggles Agent from the side toolbar', async () => {
    runtime.session.setPreferredFormat('hollywood')
    const user = await openNode()
    await user.click(screen.getByRole('button', { name: '编辑剧本' }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveClass('dl-node-script-dialog')
    const toolbar = within(within(dialog).getByRole('group', { name: '剧本工具' }))
    const hollywood = toolbar.getByRole('button', { name: '好莱坞' })
    const asian = toolbar.getByRole('button', { name: '亚洲' })
    expect(hollywood).toHaveAttribute('aria-pressed', 'true')
    await user.click(asian)
    expect(asian).toHaveAttribute('aria-pressed', 'true')
    expect(hollywood).toHaveAttribute('aria-pressed', 'false')
    expect(runtime.session.getPreferredFormat()).toBe('asian')
    expect(within(dialog).getByTestId('dl-script-editor')).toHaveClass('dl-format-asian')

    const agent = toolbar.getByRole('button', { name: 'Agent' })
    expect(agent).toHaveAttribute('aria-expanded', 'false')
    expect(within(dialog).queryByRole('complementary', { name: 'Agent' })).toBeNull()
    await user.click(agent)
    expect(dialog).toBeVisible()
    expect(agent).toHaveAttribute('aria-expanded', 'true')
    expect(agent).toHaveAttribute('aria-controls', within(dialog).getByRole('complementary', { name: 'Agent' }).id)
    expect(within(dialog).getByTestId('dl-script-editor')).toHaveClass('dl-format-asian')
    await user.click(agent)
    expect(agent).toHaveAttribute('aria-expanded', 'false')
    expect(agent).toHaveFocus()
  })

  test.each([
    { action: 'rephrase', instruction: '换个说法:保持语义不变,重写表达方式' },
    { action: 'custom', instruction: '改得更简洁' },
  ])('previews the $action instruction in the node editor', async ({ action, instruction }) => {
    const user = await openNode()
    runtime.agent.fetchFn.mockReset().mockResolvedValue(new Response('风声'))
    await user.click(screen.getByRole('button', { name: '编辑剧本' }))
    const dialog = await screen.findByRole('dialog')
    const editor = await waitFor(() => {
      const element = dialog.querySelector<HTMLElement & { editor?: Editor }>('.ProseMirror')
      if (!element?.editor) throw new Error('Editor not mounted')
      return element.editor
    })
    act(() => { selectBlockRanges(editor, [{ blockId: 'opening-text', from: 0, to: 2 }]) })

    const side = within(within(dialog).getByRole('group', { name: '剧本工具' }))
    expect(side.queryByRole('button', { name: '选区交给 Agent' })).not.toBeInTheDocument()
    const bar = within(await within(dialog).findByTestId('dl-selection-bar'))
    const onPrompt = vi.fn<(event: Event) => void>()
    window.addEventListener(AGENT_PROMPT_EVENT, onPrompt)
    try {
      await user.click(bar.getByTestId('dl-selection-action-rewrite'))
      await user.click(bar.getByTestId(`dl-selection-menu-${action}`))
      if (action === 'custom') {
        await user.type(bar.getByTestId('dl-selection-custom-prompt'), instruction)
        await user.click(bar.getByTestId('dl-selection-custom-submit'))
      }
      const review = await within(dialog).findByTestId('dl-rewrite-apply')
      expect(review).toBeVisible()
      expect(dialog.querySelector('.dl-diff-insert')).toHaveTextContent('风声')
      expect(runtime.session.getBlockText('opening-text' as never)).toBe('雨水打在旧仓库的门上。')
      expect(side.getByRole('button', { name: 'Agent' })).toHaveAttribute('aria-expanded', 'false')
      expect(onPrompt).not.toHaveBeenCalled()
      const [url, request] = runtime.agent.fetchFn.mock.calls[0]!
      expect(url).toBe('/api/dramas/drama/script/rewrite')
      expect(JSON.parse(request!.body as string)).toMatchObject({
        action,
        instruction,
        selection: { text: '雨水', blockType: 'action' },
      })
      if (action === 'custom') {
        await user.click(review)
        expect(runtime.session.getBlockText('opening-text' as never)).toBe('风声打在旧仓库的门上。')
      } else {
        await user.click(within(dialog).getByTestId('dl-rewrite-discard'))
        expect(runtime.session.getBlockText('opening-text' as never)).toBe('雨水打在旧仓库的门上。')
      }
    } finally {
      window.removeEventListener(AGENT_PROMPT_EVENT, onPrompt)
      if (runtime.session.getBlockText('opening-text' as never) !== '雨水打在旧仓库的门上。') {
        await act(async () => { runtime.session.undo() })
      }
    }
  })

  test('keeps destination selection and navigation to one row', async () => {
    const user = await openNode()

    const edge = screen.getByRole('button', { name: /去码头/ })
    await user.click(edge)
    expect(screen.queryByRole('dialog', { name: '连线属性' })).not.toBeInTheDocument()
    await editConnection(user, edge)

    const inspector = within(screen.getByRole('dialog', { name: '连线属性' }))
    const target = inspector.getByRole('combobox', { name: '目标节点' })
    const locate = inspector.getByRole('button', { name: '定位目标节点' })
    expect(target.parentElement?.contains(locate)).toBe(true)
    await user.click(target)
    expect(within(await screen.findByRole('group', { name: '码头' })).getByRole('option', { name: /抵达码头/ })).toBeInTheDocument()
  })

  test('configures an in-video choice as a default second-based window', async () => {
    const user = await openNode()
    const inspector = within(screen.getByRole('complementary', { name: '节点属性' }))
    expect(inspector.getByText('片尾')).toBeInTheDocument()

    runtime.session.updateInteractiveNode.mockClear()
    await user.click(inspector.getByRole('button', { name: '选择组件' }))
    const dialog = within(screen.getByRole('dialog'))
    await user.click(dialog.getByRole('button', { name: '标准选择' }))
    expect(dialog.getByRole('spinbutton', { name: '出现时间（秒）' })).toHaveValue(1)
    await user.click(dialog.getByRole('button', { name: '取消' }))
    expect(runtime.session.updateInteractiveNode).not.toHaveBeenCalled()

    await user.click(inspector.getByRole('button', { name: '选择组件' }))
    const next = within(screen.getByRole('dialog'))
    await user.click(next.getByRole('button', { name: '标准选择' }))
    await user.click(next.getByRole('button', { name: /^保存$/ }))
    expect(runtime.session.updateInteractiveNode).toHaveBeenLastCalledWith(project.entry,
      expect.objectContaining({ interactionTemplate: 'choice', choiceWindow: { openAtMs: 1000 } }))
  })

  test('edits the time in seconds and saves the default target as an unconditional continuation', async () => {
    runtime.session.getInteractiveProject.mockReturnValueOnce({
      ...project,
      flows: [{ ...flow, nodes: [{ ...node, choiceWindow: { openAtMs: 1000 } }] }, project.flows[1]!],
    })
    const user = await openNode()
    const inspector = within(screen.getByRole('complementary', { name: '节点属性' }))

    const seconds = inspector.getByRole('spinbutton', { name: '出现时间（秒）' })
    await user.clear(seconds)
    await user.type(seconds, '2.5')
    await user.tab()
    expect(runtime.session.updateInteractiveNode).toHaveBeenLastCalledWith(project.entry, {
      choiceWindow: { openAtMs: 2500 },
    })

    await user.click(inspector.getByRole('button', { name: /^配置$/ }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText('请设置片尾默认去向。')).toBeInTheDocument()
    await user.click(dialog.getByRole('combobox', { name: '没有可用选项时' }))
    await user.click(await screen.findByRole('option', { name: /抵达码头/ }))
    await user.click(dialog.getByRole('button', { name: /^保存$/ }))
    expect(runtime.session.upsertInteractiveEdge).toHaveBeenLastCalledWith(expect.objectContaining({
      from: project.entry,
      to: { flowId: 'pier', nodeId: 'arrival' },
      kind: 'continue',
    }))
  })

  test('edits an existing password lock and saves a digest that preserves leading zeros', async () => {
    runtime.session.getInteractiveProject.mockReturnValueOnce({
      ...project, flows: [{ ...flow, edges: [], nodes: [{ ...node, interactionTemplate: 'unlock', challenge: {
        id: 'safe', kind: 'unlock', label: '保险柜', openAtMs: 0, maxAttempts: 3, digits: 4,
        answerHash: `sha256:${'a'.repeat(64)}`, successEffects: [],
      } }] }, project.flows[1]!],
    })
    vi.stubGlobal('crypto', webcrypto)
    try {
      const user = await openNode()
      await user.click(screen.getByRole('button', { name: /^配置$/ }))
      expect(screen.queryByRole('spinbutton', { name: /关闭时间|操作时限/ })).not.toBeInTheDocument()
      const password = screen.getByLabelText('数字密码')
      const save = screen.getByRole('button', { name: '保存密码' })
      runtime.session.updateInteractiveNode.mockClear()
      await user.type(password, '04a7')
      await user.click(save)
      expect(password).toHaveAccessibleDescription(/1 到 12 位数字/)
      expect(runtime.session.updateInteractiveNode).not.toHaveBeenCalled()

      await user.clear(password)
      await user.type(password, '0427')
      await user.click(save)
      const saveNode = screen.getByRole('button', { name: /^保存$/ })
      await waitFor(() => expect(saveNode).toBeEnabled())
      await user.click(saveNode)
      await waitFor(() => expect(runtime.session.updateInteractiveNode).toHaveBeenCalledWith(project.entry,
        expect.objectContaining({
          challenge: expect.objectContaining({
            kind: 'unlock', id: 'safe', digits: 4,
            answerHash: 'sha256:e4782cfc2b471cd4e24686f692188416d8a313cccb62679dc08c348447c2507b',
          }),
        })))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('edits immediate choice effects and routes a response through its own result reference', async () => {
    const response = { id: 'parking', label: '去停车场', resultEdgeId: 'parking-result' }
    const choice = {
      ...flow.edges[0]!,
      followUp: {
        timeoutMs: 6000, defaultOptionId: response.id,
        options: [response, { id: 'stay', label: '留在这里' }],
      },
    }
    runtime.session.getInteractiveProject.mockReturnValueOnce({
      ...project,
      variables: [{ id: 'answered', name: '已接听', type: 'boolean', initial: false }],
      flows: [{
        ...flow, nodes: [{ ...node, choiceWindow: { openAtMs: 0 } }],
        edges: [choice, { ...choice, id: 'parking-result', kind: 'result', label: '旧连线名称', followUp: undefined }],
      }, project.flows[1]!],
    })
    const user = await openNode()
    expect(screen.getByRole('button', { name: /去停车场/ })).toBeInTheDocument()
    await editConnection(user, screen.getByRole('button', { name: /去码头/ }))
    const immediate = screen.getByText('选择时更新', { selector: 'summary span' })
    await user.click(immediate)
    await user.click(within(immediate.closest('details')!).getByRole('button', { name: '添加变量更新' }))
    const followUpSummary = screen.getByText('后续选择', { selector: 'summary span' })
    expect(followUpSummary.closest('summary')).toHaveTextContent('去停车场 · 留在这里')
    await user.click(followUpSummary)
    expect(screen.queryByLabelText('回应时限（秒）')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '超时默认回应' })).not.toBeInTheDocument()
    const resultRef = { kind: 'response', edgeId: 'route', optionId: 'parking' }
    const firstResponse = within(screen.getByRole('group', { name: '回应 1 配置' }))
    await user.click(firstResponse.getByRole('combobox', { name: '独立去向' }))
    await user.click(await screen.findByRole('option', { name: /开场/ }))
    await user.click(screen.getByRole('button', { name: /^保存$/ }))
    expect(runtime.session.upsertInteractiveEdge).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'route',
      onAcceptEffects: [{ variableId: 'answered', operation: 'set', value: false }],
    }))
    expect(runtime.session.setInteractiveResultTarget).toHaveBeenLastCalledWith(project.entry, resultRef, project.entry)
    await editConnection(user, screen.getByRole('button', { name: /去码头/ }))
    await user.click(screen.getByText('后续选择', { selector: 'summary span' }))
    await user.click(screen.getByRole('button', { name: '清除独立去向' }))
    await user.click(screen.getByRole('button', { name: /^保存$/ }))
    expect(runtime.session.setInteractiveResultTarget).toHaveBeenLastCalledWith(project.entry, resultRef, undefined)
  })

  test('edits a 3D phone response list and keeps the surviving audio without adding a timer', async () => {
    runtime.session.getInteractiveProject.mockReturnValueOnce({
      ...project, flows: [{
        ...flow, nodes: [{
          ...node, choiceWindow: { openAtMs: 0 }, interactionTemplate: 'choice-with-follow-up',
          interactionPlugin: { id: 'incoming-call-3d', version: '1.1.0', config: {} },
        }],
      }, project.flows[1]!],
    })
    const user = await openNode()
    let finishUpload!: (file: { assetId: string }) => void
    runtime.assetStore.upload.mockReturnValueOnce(new Promise((resolve) => { finishUpload = resolve }))
    await editConnection(user, screen.getByRole('button', { name: /去码头/ }))
    await user.click(screen.getByText('后续选择', { selector: 'summary span' }))
    await user.click(screen.getByRole('button', { name: '添加后续选择' }))
    const first = within(screen.getByRole('group', { name: '回应 1 配置' }))
    expect(first.getByRole('button', { name: '移除回应' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '添加回应' }))
    const second = within(screen.getByRole('group', { name: '回应 2 配置' }))
    await user.clear(second.getByRole('textbox', { name: '回应 2' }))
    await user.type(second.getByRole('textbox', { name: '回应 2' }), '我马上来')
    await user.upload(second.getByLabelText('回应音频'), new File(['audio'], 'reply.wav', { type: 'audio/wav' }))
    expect(second.getByText('正在上传…')).toBeInTheDocument()
    await user.click(first.getByRole('button', { name: '移除回应' }))
    const remaining = within(screen.getByRole('group', { name: '回应 1 配置' }))
    expect(remaining.getByRole('textbox', { name: '回应 1' })).toHaveValue('我马上来')
    expect(remaining.getByRole('button', { name: '移除回应' })).toBeDisabled()
    await act(async () => { finishUpload({ assetId: 'response-audio' }) })
    expect(await remaining.findByText('已添加音频')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^保存$/ }))
    expect(runtime.session.upsertInteractiveEdge).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'route', followUp: { options: [{ id: expect.any(String), label: '我马上来', audioRef: 'response-audio' }] },
    }))
  })

  test.each([
    { result: { kind: 'draw', outcomeId: 'rare' }, label: '稀有卡', uncompleted: false },
    { result: { kind: 'draw-incomplete' }, label: '未完成', uncompleted: true },
  ] as const)('opens $label result edges and clears through the result command', async ({ result, label, uncompleted }) => {
    runtime.session.getInteractiveProject.mockReturnValueOnce({
      ...project,
      flows: [{
        ...flow,
        nodes: [{ ...node, interactionTemplate: 'draw', challenge: {
          id: 'pack', kind: 'draw', label: '拆卡包', openAtMs: 0,
          ...(uncompleted && { allowIncomplete: true, incompleteResultEdgeId: 'draw-result' }),
          outcomes: [{ id: 'rare', label: '稀有卡', weight: 1, ...(!uncompleted && { resultEdgeId: 'draw-result' }) }],
        } }],
        edges: [{ ...flow.edges[0]!, id: 'draw-result', kind: 'result' }],
      }, project.flows[1]!],
    })
    const user = await openNode()
    await editConnection(user, screen.getByRole('button', { name: `结果 · ${label}` }))
    const inspector = within(screen.getByRole('dialog', { name: '连线属性' }))
    expect(inspector.queryByRole('combobox', { name: '连线类型' })).not.toBeInTheDocument()
    expect(inspector.queryByText('出现条件')).not.toBeInTheDocument()
    expect(inspector.queryByRole('button', { name: '删除连线' })).not.toBeInTheDocument()
    await user.click(inspector.getByRole('button', { name: '取消' }))
    fireEvent.contextMenu(screen.getByRole('button', { name: '画布连线 draw-result' }))
    await user.click(within(screen.getByRole('menu', { name: '连线操作' })).getByRole('menuitem', { name: '删除连线' }))
    expect(runtime.session.setInteractiveResultTarget).toHaveBeenLastCalledWith(project.entry, result, undefined)
  })

  test('deletes an ordinary route from the canvas menu without opening its settings', async () => {
    const user = await openNode()
    fireEvent.contextMenu(screen.getByRole('button', { name: '画布连线 route' }))
    expect(screen.queryByRole('dialog', { name: '连线属性' })).not.toBeInTheDocument()
    await user.click(within(screen.getByRole('menu', { name: '连线操作' })).getByRole('menuitem', { name: '删除连线' }))
    expect(runtime.session.removeInteractiveEdge).toHaveBeenLastCalledWith(flow.id, 'route')
  })

  test('validates draw weights and can configure a counter and a cross-flow outcome target', async () => {
    runtime.session.getInteractiveProject.mockReturnValueOnce({
      ...project,
      variables: [{ id: 'misses', name: '未抽中次数', type: 'integer', initial: 0 }],
      flows: [{
        ...flow, edges: [],
        nodes: [{ ...node, interactionTemplate: 'draw', challenge: {
          id: 'pack', kind: 'draw', label: '拆卡包', openAtMs: 0,
          outcomes: [{ id: 'rare', label: '稀有卡', weight: 1 }],
        } }],
      }, project.flows[1]!],
    })
    const user = await openNode()
    runtime.session.updateInteractiveNode.mockClear()
    await user.click(screen.getByRole('button', { name: /^配置$/ }))
    const weight = screen.getByRole('spinbutton', { name: '权重' })
    await user.clear(weight)
    await user.type(weight, '0')
    await user.tab()
    expect(weight).toHaveAccessibleDescription(/总权重/)
    expect(runtime.session.updateInteractiveNode).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '启用保底' }))
    await user.click(screen.getByRole('combobox', { name: '独立去向' }))
    await user.click(await screen.findByRole('option', { name: /抵达码头/ }))
    await user.click(screen.getByRole('button', { name: /^保存$/ }))
    expect(runtime.session.updateInteractiveNode).toHaveBeenLastCalledWith(project.entry,
      expect.objectContaining({ challenge: expect.objectContaining({
        pity: { variableId: 'misses', afterMisses: 5, outcomeId: 'rare' },
      }) }))
    expect(runtime.session.setInteractiveResultTarget).toHaveBeenLastCalledWith(project.entry,
      { kind: 'draw', outcomeId: 'rare' }, { flowId: 'pier', nodeId: 'arrival' })
  })

  test('starts with a required draw and saves the incomplete route separately from normal continuation', async () => {
    runtime.session.getInteractiveProject.mockReturnValueOnce({
      ...project, flows: [{
        ...flow, edges: [{ ...flow.edges[0]!, kind: 'continue' }],
        nodes: [{ ...node, interactionTemplate: 'draw', challenge: {
          id: 'pack', kind: 'draw', label: '拆卡包', openAtMs: 0,
          outcomes: [{ id: 'rare', label: '稀有卡', weight: 1 }],
        } }],
      }, project.flows[1]!],
    })
    const user = await openNode()
    await user.click(screen.getByRole('button', { name: /^配置$/ }))
    expect(screen.getByRole('combobox', { name: '默认去向' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '未完成去向' })).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton', { name: /操作时限/ })).not.toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: '允许未抽牌时继续' }))
    expect(screen.getByRole('spinbutton', { name: /关闭时间/ })).toBeInTheDocument()
    const timeout = screen.getByRole('spinbutton', { name: /操作时限/ })
    await user.type(timeout, '3')
    await user.tab()
    await user.click(screen.getByRole('combobox', { name: '未完成去向' }))
    await user.click(await screen.findByRole('option', { name: /开场/ }))
    await user.click(screen.getByRole('combobox', { name: '抽牌方式' }))
    await user.click(await screen.findByRole('option', { name: '固定抽牌' }))
    expect(screen.getByRole('combobox', { name: '固定卡片' })).toHaveTextContent('稀有卡')
    runtime.assetStore.upload.mockClear()
    await user.click(screen.getByRole('button', { name: '选择图片' }))
    await user.click(await screen.findByRole('menuitem', { name: '选择资源' }))
    await user.click(screen.getByRole('button', { name: '使用测试素材' }))
    expect(screen.getByRole('img', { name: '稀有卡 · 卡片图片' })).toHaveAttribute('src',
      expect.stringContaining('/dramas/shared%20drama/assets/rare%2Fart'))
    expect(runtime.assetStore.upload).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '移除卡片' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: /^保存$/ }))
    expect(runtime.session.updateInteractiveNode).toHaveBeenLastCalledWith(project.entry,
      expect.objectContaining({ challenge: expect.objectContaining({
        allowIncomplete: true, timeoutMs: 3000, fixedOutcomeId: 'rare',
        outcomes: [{ id: 'rare', label: '稀有卡', weight: 1, imageRef: 'drama-asset:shared%20drama/rare%2Fart' }],
      }) }))
    expect(runtime.session.setInteractiveResultTarget).toHaveBeenLastCalledWith(project.entry,
      { kind: 'draw-incomplete' }, project.entry)
  })

  test.each([false, true])('blocks an oversized deck when changing the renderer is %s', async (changing) => {
    const original = [{ id: 'rare', label: '稀有卡', weight: 1 }, { id: 'common', label: '普通卡', weight: 1 }]
    const configured = {
      ...node, interactionTemplate: 'draw' as const,
      interactionPlugin: { id: changing ? 'large-deck' : 'small-deck', version: '1.0.0', config: {} },
      challenge: { id: 'pack', kind: 'draw' as const, label: '拆卡包', openAtMs: 0, outcomes: original },
    }
    runtime.session.getInteractiveProject.mockReturnValueOnce({
      ...project, flows: [{ ...flow, nodes: [configured], edges: [] }, project.flows[1]!],
    })
    vi.stubGlobal('fetch', vi.fn(async (path: string) => path.endsWith('/install')
      ? new Response(null, { status: 204 }) : Response.json({
      schemaVersion: 1,
      plugins: [{
        id: 'small-deck', version: '1.0.0', moduleUrl: '/small-deck.mjs',
        authoring: {
          schemaVersion: 1, name: '小牌组', templates: ['draw'], maxDrawOutcomes: 1,
          paramsSchema: { type: 'object', properties: {}, additionalProperties: false }, defaultConfig: {},
          preview: { manifestUrl: '/demo.json', startAt: project.entry, media: {} },
        },
      }],
    })))
    try {
      const user = await openNode()
      runtime.session.updateInteractiveNode.mockClear()
      if (changing) {
        await user.click(screen.getByRole('button', { name: '更换组件' }))
        await user.click(await screen.findByRole('button', { name: '小牌组 · 1.0.0' }))
      } else await user.click(screen.getByRole('button', { name: /^配置$/ }))
      expect(await screen.findByText(/此组件最多支持 1 张卡片。请在/)).toBeInTheDocument()
      const save = screen.getByRole('button', { name: /^保存$/ })
      expect(save).toBeDisabled()
      expect(screen.getByRole('button', { name: '添加卡片' })).toBeDisabled()
      expect(screen.getAllByRole('button', { name: '移除卡片' })).toHaveLength(2)
      expect(runtime.session.updateInteractiveNode).not.toHaveBeenCalled()

      await user.click(within(screen.getByRole('group', { name: '普通卡' })).getByRole('button', { name: '移除卡片' }))
      await waitFor(() => expect(save).toBeEnabled())
      await user.click(save)
      expect(original).toHaveLength(2)
      expect(runtime.session.updateInteractiveNode).toHaveBeenCalledWith(project.entry,
        expect.objectContaining({ challenge: expect.objectContaining({ outcomes: [original[0]] }) }))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('sets the project entry separately from trial playback', async () => {
    const user = await openNode()
    const inspector = within(screen.getByRole('complementary', { name: '节点属性' }))
    expect(inspector.queryByRole('button', { name: '从这里试播' })).not.toBeInTheDocument()
    const toolbar = within(screen.getByRole('toolbar', { name: '剧情流程' }))
    expect(toolbar.queryByRole('button', { name: '项目起点' })).not.toBeInTheDocument()

    await user.click(within(screen.getByRole('navigation', { name: '剧情流程' })).getByRole('button', { name: '码头' }))
    const arrival = within(screen.getByRole('navigation', { name: '场次节点' })).getByRole('button', { name: /抵达码头/ })
    await user.click(arrival)
    expect(inspector.queryByRole('button', { name: '设为起点' })).not.toBeInTheDocument()

    fireEvent.contextMenu(arrival, { button: 2, clientX: 120, clientY: 80 })
    const menu = within(await screen.findByRole('menu', { name: '节点操作' }))
    expect(menu.getByRole('menuitem', { name: '从这里试播' })).toBeInTheDocument()
    await user.click(menu.getByRole('menuitem', { name: '设为项目起点' }))
    expect(runtime.session.setInteractiveEntry).toHaveBeenLastCalledWith({ flowId: 'pier', nodeId: 'arrival' })

    await user.click(within(screen.getByRole('toolbar', { name: '剧情流程' })).getByRole('button', { name: 'Play' }))
    expect(await within(screen.getByRole('complementary', { name: 'Play' })).findByText('arrival')).toBeInTheDocument()
  })

  test('chooses a different flow’s scene when adding a jump node', async () => {
    const user = userEvent.setup()
    render(<InteractiveProjectView />)
    await user.click(screen.getByRole('button', { name: '新增跳转节点' }))
    const dialog = within(await screen.findByRole('dialog', { name: '新增跳转节点' }))
    await user.click(dialog.getByRole('combobox', { name: '目标节点' }))
    expect(screen.queryByRole('option', { name: /开场/ })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('option', { name: /抵达码头/ }))
    await user.click(dialog.getByRole('button', { name: '新增跳转节点' }))

    expect(runtime.session.addInteractiveJumpNode).toHaveBeenCalledWith(flow.id, expect.objectContaining({
      jumpTarget: { flowId: 'pier', nodeId: 'arrival' },
    }))
  })

  test('moves node deletion to the context menu and confirms before deleting', async () => {
    const user = await openNode()
    const inspector = within(screen.getByRole('complementary', { name: '节点属性' }))
    expect(inspector.queryByRole('button', { name: '删除节点' })).not.toBeInTheDocument()
    const opening = within(screen.getByRole('navigation', { name: '场次节点' })).getByRole('button', { name: /开场/ })

    fireEvent.contextMenu(opening, { button: 2, clientX: 120, clientY: 80 })
    const menu = within(await screen.findByRole('menu', { name: '节点操作' }))
    const deleteItem = menu.getByRole('menuitem', { name: '删除节点' })
    expect(menu.getAllByRole('menuitem').at(-1)).toBe(deleteItem)
    expect(menu.queryAllByRole('separator')).toHaveLength(0)
    await user.click(deleteItem)

    const confirm = within(await screen.findByRole('dialog'))
    expect(confirm.getByRole('heading', { name: '确认删除这个节点？' })).toBeInTheDocument()
    expect(runtime.session.removeInteractiveNode).not.toHaveBeenCalled()
    await user.click(confirm.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(runtime.session.removeInteractiveNode).not.toHaveBeenCalled()

    fireEvent.contextMenu(opening, { button: 2, clientX: 120, clientY: 80 })
    await user.click(within(await screen.findByRole('menu', { name: '节点操作' })).getByRole('menuitem', { name: '删除节点' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '删除节点' }))

    expect(runtime.session.removeInteractiveNode).toHaveBeenCalledTimes(1)
    expect(runtime.session.removeInteractiveNode).toHaveBeenCalledWith(project.entry)
  })
})
