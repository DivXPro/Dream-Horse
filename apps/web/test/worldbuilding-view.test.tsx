import '@testing-library/jest-dom/vitest'
import { afterEach, expect, test } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { WorldbuildingView } from '../src/views/WorldbuildingView.js'
import { renderWithRuntime } from './helpers.js'

function seed(id: string, name: string, sortOrder: number) {
  return { id, name, content: `${name}内容`, sortOrder, createdAt: sortOrder + 1 }
}

const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect

// jsdom 没有真实布局：为卡片提供确定矩形，其余元素返回零矩形，保证 dnd-kit 的 KeyboardSensor 能找到目标
function mockCardRects(positions: Record<string, { x: number, y: number }>) {
  Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element): DOMRect {
    const testid = this.getAttribute('data-testid')
    const position = testid ? positions[testid] : undefined
    if (!position) {
      return { x: 0, y: 0, top: 0, right: 0, bottom: 0, left: 0, width: 0, height: 0, toJSON: () => ({}) } as DOMRect
    }
    const { x, y } = position
    return {
      x, y, top: y, left: x, right: x + 280, bottom: y + 240, width: 280, height: 240,
      toJSON: () => ({}),
    } as DOMRect
  }
}

afterEach(() => {
  Element.prototype.getBoundingClientRect = originalGetBoundingClientRect
})

test('official templates have decorative artwork and a grid with room for more templates', () => {
  renderWithRuntime(<WorldbuildingView />)

  expect(screen.getByTestId('worldbuilding-template-grid')).toHaveClass('xl:grid-cols-3')
  for (const id of ['short-drama', 'feature-film']) {
    const card = screen.getByTestId(`worldbuilding-template-${id}`)
    const image = within(card).getByTestId('worldbuilding-template-artwork')
    expect(image).toHaveAttribute('aria-hidden', 'true')
    expect(image.style.backgroundImage).toContain(`/worldbuilding/${id}.webp`)
    expect(image).toHaveClass('bg-cover')
    expect(image).toHaveClass('[mask-image:linear-gradient(to_right,transparent_0%,black_32%)]')
    expect(image).toHaveClass('dark:opacity-70')
    expect(card).toHaveClass('bg-card')
    expect(within(card).getByRole('button')).toHaveTextContent('应用')
  }
})

async function openEditor(name: string) {
  fireEvent.click(screen.getByRole('button', { name: `查看${name}` }))
  return await screen.findByLabelText('设定内容')
}

function closeEditor() {
  fireEvent.click(screen.getByRole('button', { name: '关闭' }))
}

test('empty state, cancel create writes nothing, and create asks only for a name', async () => {
  const { runtime } = renderWithRuntime(<WorldbuildingView />)
  expect(screen.getByText('还没有世界观设定')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '新建设定' }))
  let sheet = await screen.findByTestId('worldbuilding-setting-edit-sheet')
  expect(within(sheet).getByLabelText('设定名称')).toBeInTheDocument()
  expect(within(sheet).queryByLabelText('设定内容')).not.toBeInTheDocument()
  fireEvent.click(within(sheet).getByRole('button', { name: '取消' }))
  expect(runtime.entityStore.getWorldbuildingSettings()).toHaveLength(0)

  fireEvent.click(screen.getByRole('button', { name: '新建设定' }))
  sheet = await screen.findByTestId('worldbuilding-setting-edit-sheet')
  fireEvent.change(within(sheet).getByLabelText('设定名称'), { target: { value: '  核心规则  ' } })
  fireEvent.click(within(sheet).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(runtime.entityStore.getWorldbuildingSettings()).toHaveLength(1))
  expect(runtime.entityStore.getWorldbuildingSettings()[0]).toMatchObject({ name: '核心规则', content: '', sortOrder: 0 })

  // 新卡片名称只读、正文为空，等待卡片渲染后再断言只读契约
  expect(screen.getByText('核心规则')).toBeInTheDocument()
  expect(screen.queryByDisplayValue('核心规则')).not.toBeInTheDocument()
})

test('template appends without replacing content and delete requires confirmation', async () => {
  const { runtime } = renderWithRuntime(<WorldbuildingView />)
  act(() => { runtime.entityStore.upsertWorldbuildingSetting(seed('world_a', '已有设定', 0)) })
  fireEvent.click(screen.getByRole('button', { name: '应用短剧模板' }))
  await waitFor(() => expect(runtime.entityStore.getWorldbuildingSettings()).toHaveLength(5))
  expect(runtime.entityStore.getWorldbuildingSetting('world_a')?.content).toBe('已有设定内容')

  const remove = () => within(screen.getByTestId('worldbuilding-setting-card-world_a')).getByRole('button', { name: '删除已有设定' })
  fireEvent.click(remove())
  expect(runtime.entityStore.getWorldbuildingSetting('world_a')).toBeDefined()
  fireEvent.click(await screen.findByRole('button', { name: '取消' }))
  expect(runtime.entityStore.getWorldbuildingSetting('world_a')).toBeDefined()
  fireEvent.click(remove())
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  await waitFor(() => expect(runtime.entityStore.getWorldbuildingSetting('world_a')).toBeUndefined())
})

test('content edit through the card editor and dnd reorder persist without replacing data', async () => {
  mockCardRects({
    'worldbuilding-setting-card-world_a': { x: 0, y: 0 },
    'worldbuilding-setting-card-world_b': { x: 320, y: 0 },
    'worldbuilding-setting-card-world_c': { x: 640, y: 0 },
  })
  const { runtime } = renderWithRuntime(<WorldbuildingView />)
  act(() => {
    runtime.entityStore.upsertWorldbuildingSetting(seed('world_a', '设定 A', 0))
    runtime.entityStore.upsertWorldbuildingSetting(seed('world_b', '设定 B', 1))
    runtime.entityStore.upsertWorldbuildingSetting(seed('world_c', '设定 C', 2))
  })
  const contentA = await openEditor('设定 A')
  fireEvent.change(contentA, { target: { value: '新的正文' } })
  closeEditor()
  await waitFor(() => expect(runtime.entityStore.getWorldbuildingSetting('world_a')?.content).toBe('新的正文'))
  expect(runtime.entityStore.getWorldbuildingSetting('world_a')?.name).toBe('设定 A')
  expect(runtime.entityStore.getWorldbuildingSetting('world_b')?.content).toBe('设定 B内容')

  // KeyboardSensor 在激活后用 setTimeout 挂 document 监听，键与键之间需要让出宏任务
  const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  // Task 1 后无独立手柄按钮：整个 CardHeader 是拖拽把手，role=button 且名为标题文本
  const handle = screen.getByRole('button', { name: '设定 A' })
  fireEvent.keyDown(handle, { key: ' ', code: 'Space' })
  await tick()
  // 三张卡片模拟为同一行（y 均为 0），向右即与下一张交换
  fireEvent.keyDown(handle, { key: 'ArrowRight', code: 'ArrowRight' })
  await tick()
  fireEvent.keyDown(handle, { key: ' ', code: 'Space' })
  await tick()
  await waitFor(() => {
    expect(runtime.entityStore.getWorldbuildingSetting('world_a')?.sortOrder).toBe(1)
    expect(runtime.entityStore.getWorldbuildingSetting('world_b')?.sortOrder).toBe(0)
    expect(runtime.entityStore.getWorldbuildingSetting('world_c')?.sortOrder).toBe(2)
  })
  expect(runtime.entityStore.getWorldbuildingSetting('world_a')?.content).toBe('新的正文')
  expect(screen.queryByRole('button', { name: '上移' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '下移' })).not.toBeInTheDocument()
})

test('opening and closing the editor without changes does not write', async () => {
  const { runtime } = renderWithRuntime(<WorldbuildingView />)
  act(() => { runtime.entityStore.upsertWorldbuildingSetting(seed('world_only', '唯一设定', 0)) })
  const card = screen.getByTestId('worldbuilding-setting-card-world_only')
  await openEditor('唯一设定')
  closeEditor()
  expect(runtime.entityStore.getWorldbuildingSetting('world_only')?.content).toBe('唯一设定内容')
  expect(within(card).getByText('唯一设定')).toBeInTheDocument()
})

test('external store update refreshes the card preview', () => {
  const { runtime } = renderWithRuntime(<WorldbuildingView />)
  act(() => { runtime.entityStore.upsertWorldbuildingSetting(seed('world_ext', '外部设定', 0)) })
  const card = () => screen.getByTestId('worldbuilding-setting-card-world_ext')
  expect(within(card()).getByText('外部设定内容')).toBeInTheDocument()
  act(() => {
    runtime.entityStore.upsertWorldbuildingSetting({ id: 'world_ext', name: '外部设定', content: '外部新正文', sortOrder: 0, createdAt: 1 })
  })
  expect(within(card()).getByText('外部新正文')).toBeInTheDocument()
})

test('clearing content in the editor saves an empty string', async () => {
  const { runtime } = renderWithRuntime(<WorldbuildingView />)
  act(() => { runtime.entityStore.upsertWorldbuildingSetting(seed('world_clear', '待清空', 0)) })
  const content = await openEditor('待清空')
  fireEvent.change(content, { target: { value: '' } })
  closeEditor()
  await waitFor(() => expect(runtime.entityStore.getWorldbuildingSetting('world_clear')?.content).toBe(''))
})
