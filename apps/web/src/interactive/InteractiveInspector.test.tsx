import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import type { InteractiveFlow, InteractiveNode, InteractiveProject } from '@dreamloom/script-core'
import { InteractiveProjectView } from '../views/InteractiveProjectView.js'

vi.mock('@dreamloom/script-react', async (importOriginal) => ({
  ...await importOriginal<typeof import('@dreamloom/script-react')>(),
  ScriptEditor: ({ paged }: { paged?: boolean }) => (
    <div data-testid="script-editor" data-paged={paged ? 'true' : 'false'}>剧本编辑器</div>
  ),
  useScriptProjection: () => ({ scenes: [] }),
}))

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
  InteractivePlayStage: () => null,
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
    nodes: [{ ...node, id: 'arrival', name: '抵达码头' }],
  }],
  entry: { flowId: flow.id, nodeId: node.id },
}

const runtime = {
  dramaId: 'drama',
  session: {
    subscribe: () => () => {},
    getInteractiveProject: vi.fn(() => project),
    getEpisodeBlocks: () => [],
    getPreferredFormat: () => 'cn',
    getShotsByScene: () => [],
    getProductionRollsByScene: () => [],
    getScene: () => undefined,
    updateInteractiveNode: vi.fn(),
    setInteractiveEntry: vi.fn(),
    addInteractiveJumpNode: vi.fn(),
    upsertInteractiveEdge: vi.fn(),
    removeInteractiveNode: vi.fn(),
    recordInteractiveEdit: <Value,>(edit: () => Value) => edit(),
  },
  entityStore: {},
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

  test('switches screenplay modes and toggles Agent from the side toolbar', async () => {
    const user = await openNode()
    await user.click(screen.getByRole('button', { name: '编辑剧本' }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveClass('dl-node-script-dialog')
    expect(within(dialog).getByTestId('script-editor')).toHaveAttribute('data-paged', 'false')

    const toolbar = within(within(dialog).getByRole('group', { name: '剧本工具' }))
    const normal = toolbar.getByRole('button', { name: '普通' })
    const paged = toolbar.getByRole('button', { name: '分页' })
    expect(normal).toHaveAttribute('aria-pressed', 'true')
    await user.click(paged)
    expect(paged).toHaveAttribute('aria-pressed', 'true')
    expect(normal).toHaveAttribute('aria-pressed', 'false')
    expect(within(dialog).getByTestId('script-editor')).toHaveAttribute('data-paged', 'true')

    const agent = toolbar.getByRole('button', { name: 'Agent' })
    expect(agent).toHaveAttribute('aria-expanded', 'false')
    expect(within(dialog).queryByRole('complementary', { name: 'Agent' })).toBeNull()
    await user.click(agent)
    expect(dialog).toBeVisible()
    expect(agent).toHaveAttribute('aria-expanded', 'true')
    expect(agent).toHaveAttribute('aria-controls', within(dialog).getByRole('complementary', { name: 'Agent' }).id)
    expect(within(dialog).getByTestId('script-editor')).toHaveAttribute('data-paged', 'true')
    await user.click(agent)
    expect(agent).toHaveAttribute('aria-expanded', 'false')
    expect(agent).toHaveFocus()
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

  test('sets the project entry separately from trial playback', async () => {
    const user = await openNode()
    const inspector = within(screen.getByRole('complementary', { name: '节点属性' }))
    expect(inspector.queryByRole('button', { name: '从这里试播' })).not.toBeInTheDocument()

    await user.click(within(screen.getByRole('navigation', { name: '剧情流程' })).getByRole('button', { name: '码头' }))
    const arrival = within(screen.getByRole('navigation', { name: '场次节点' })).getByRole('button', { name: /抵达码头/ })
    await user.click(arrival)
    expect(inspector.queryByRole('button', { name: '设为起点' })).not.toBeInTheDocument()

    fireEvent.contextMenu(arrival, { button: 2, clientX: 120, clientY: 80 })
    const menu = within(await screen.findByRole('menu', { name: '节点操作' }))
    expect(menu.getByRole('menuitem', { name: '从这里试播' })).toBeInTheDocument()
    expect(menu.queryByRole('menuitem', { name: '设为起点' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: '项目起点' }))
    await user.click(within(await screen.findByRole('dialog', { name: '项目起点' }))
      .getByRole('combobox', { name: '项目起点' }))
    await user.click(await screen.findByRole('option', { name: /抵达码头/ }))
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(runtime.session.setInteractiveEntry).toHaveBeenLastCalledWith({ flowId: 'pier', nodeId: 'arrival' })

    await user.click(within(screen.getByRole('toolbar', { name: '剧情流程' })).getByRole('button', { name: 'Play' }))
    expect(within(screen.getByRole('complementary', { name: 'Play' })).getByText('arrival')).toBeInTheDocument()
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
