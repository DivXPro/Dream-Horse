import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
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

vi.mock('../runtime.js', () => ({
  useAppRuntime: () => runtime,
}))

vi.mock('../router.js', () => ({
  useHashRoute: () => ({ route: { name: 'script' }, navigate: vi.fn() }),
  buildHash: () => '',
}))

vi.mock('./InteractiveFlowCanvas.js', () => ({
  InteractiveFlowCanvas: () => <div>剧情流程图</div>,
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

  test('uses project select controls instead of native selects', async () => {
    await openNode()

    expect(document.querySelector('select')).toBeNull()
    expect(screen.getByRole('combobox', { name: '播放类型' })).toBeInTheDocument()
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

    await user.click(screen.getByRole('button', { name: /去码头/ }))

    const inspector = within(screen.getByRole('complementary', { name: '连线属性' }))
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

    await user.click(inspector.getByRole('combobox', { name: '选择出现时机' }))
    await user.click(await screen.findByRole('option', { name: '片中弹出' }))
    expect(runtime.session.updateInteractiveNode).toHaveBeenLastCalledWith(project.entry, {
      choiceWindow: { openAtMs: 1000 },
    })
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

    expect(inspector.getByText('请设置片尾默认去向。')).toBeInTheDocument()
    await user.click(inspector.getByRole('combobox', { name: '无人选择时' }))
    await user.click(await screen.findByRole('option', { name: /抵达码头/ }))
    expect(runtime.session.upsertInteractiveEdge).toHaveBeenLastCalledWith(expect.objectContaining({
      from: project.entry,
      to: { flowId: 'pier', nodeId: 'arrival' },
      kind: 'continue',
    }))
  })

  test('validates numeric passwords and saves a digest that preserves leading zeros', async () => {
    runtime.session.getInteractiveProject.mockReturnValueOnce({
      ...project, flows: [{ ...flow, edges: [] }, project.flows[1]!],
    })
    vi.stubGlobal('crypto', webcrypto)
    try {
      const user = await openNode()
      await user.click(screen.getByRole('combobox', { name: '交互模板' }))
      await user.click(await screen.findByRole('option', { name: '密码锁' }))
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
      await waitFor(() => expect(runtime.session.updateInteractiveNode).toHaveBeenCalledWith(project.entry,
        expect.objectContaining({
          interactionTemplate: 'unlock',
          challenge: expect.objectContaining({
            kind: 'unlock', digits: 4,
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
      followUp: { timeoutMs: 6000, defaultOptionId: response.id, options: [response] },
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
    const result = screen.getByText('去码头', { selector: 'summary span' })
    await user.click(result)
    const immediate = within(result.closest('details')!).getByText('选择时更新')
    await user.click(immediate)
    await user.click(within(immediate.closest('details')!).getByRole('button', { name: '添加变量更新' }))
    expect(runtime.session.upsertInteractiveEdge).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'route',
      onAcceptEffects: [{ variableId: 'answered', operation: 'set', value: false }],
    }))

    await user.click(screen.getByRole('button', { name: /去码头/ }))
    await user.click(screen.getByText('后续选择', { selector: 'summary span' }))
    const resultRef = { kind: 'response', edgeId: 'route', optionId: 'parking' }
    await user.click(screen.getByRole('combobox', { name: '独立去向' }))
    await user.click(await screen.findByRole('option', { name: /开场/ }))
    expect(runtime.session.setInteractiveResultTarget).toHaveBeenLastCalledWith(project.entry, resultRef, project.entry)
    await user.click(screen.getByRole('button', { name: '清除独立去向' }))
    expect(runtime.session.setInteractiveResultTarget).toHaveBeenLastCalledWith(project.entry, resultRef, undefined)
  })

  test('opens result edges without offering primary route settings and clears through the result command', async () => {
    runtime.session.getInteractiveProject.mockReturnValueOnce({
      ...project,
      flows: [{
        ...flow,
        nodes: [{ ...node, interactionTemplate: 'draw', challenge: {
          id: 'pack', kind: 'draw', label: '拆卡包', openAtMs: 0,
          outcomes: [{ id: 'rare', label: '稀有卡', weight: 1, resultEdgeId: 'rare-result' }],
        } }],
        edges: [{ ...flow.edges[0]!, id: 'rare-result', kind: 'result' }],
      }, project.flows[1]!],
    })
    const user = await openNode()
    await user.click(screen.getByRole('button', { name: '结果 · 稀有卡' }))
    const inspector = within(screen.getByRole('complementary', { name: '连线属性' }))
    expect(inspector.queryByRole('combobox', { name: '连线类型' })).not.toBeInTheDocument()
    expect(inspector.queryByText('出现条件')).not.toBeInTheDocument()
    await user.click(inspector.getByRole('button', { name: '删除连线' }))
    expect(runtime.session.setInteractiveResultTarget).toHaveBeenLastCalledWith(project.entry, { kind: 'draw', outcomeId: 'rare' }, undefined)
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
    const weight = screen.getByRole('spinbutton', { name: '权重' })
    await user.clear(weight)
    await user.type(weight, '0')
    await user.tab()
    expect(weight).toHaveAccessibleDescription(/总权重/)
    expect(runtime.session.updateInteractiveNode).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '启用保底' }))
    expect(runtime.session.updateInteractiveNode).toHaveBeenLastCalledWith(project.entry,
      expect.objectContaining({ challenge: expect.objectContaining({
        pity: { variableId: 'misses', afterMisses: 5, outcomeId: 'rare' },
      }) }))
    await user.click(screen.getByRole('combobox', { name: '独立去向' }))
    await user.click(await screen.findByRole('option', { name: /抵达码头/ }))
    expect(runtime.session.setInteractiveResultTarget).toHaveBeenLastCalledWith(project.entry,
      { kind: 'draw', outcomeId: 'rare' }, { flowId: 'pier', nodeId: 'arrival' })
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
    await user.click(within(await screen.findByRole('menu', { name: '节点操作' })).getByRole('menuitem', { name: '删除节点' }))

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
