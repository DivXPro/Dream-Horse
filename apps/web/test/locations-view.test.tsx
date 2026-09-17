import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { LocationsView } from '../src/views/LocationsView.js'
import { renderWithRuntime } from './helpers.js'

test('总览展示场地卡片与统计徽章，新建场地出现在列表', async () => {
  const { runtime, container } = renderWithRuntime(<LocationsView />)
  expect(await screen.findByText('旧货码头')).toBeInTheDocument()
  expect(screen.getByText('茶馆后门')).toBeInTheDocument()
  // 统计徽章(纯数字,单位由图标表达):旧货码头 2 场 1 人;茶馆后门 1 场 0 人。
  const dockCard = screen.getByTestId('entity-card-location_001')
  expect(within(dockCard).getAllByText('2')).toHaveLength(1)
  expect(within(dockCard).getAllByText('1')).toHaveLength(1)
  const teaCard = screen.getByTestId('entity-card-location_002')
  expect(within(teaCard).getAllByText('1')).toHaveLength(1)
  expect(within(teaCard).getAllByText('0')).toHaveLength(1)
  // 描述兜底文案
  expect(screen.getAllByText('暂无场地描述…').length).toBeGreaterThan(0)
  // 场地无颜色：占位区用虚线边框而非渐变。
  const card = screen.getByTestId('entity-card-location_001')
  expect(card.querySelector('[data-placeholder-variant="dashed"]')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: '新建场地' }))
  expect(await screen.findByText('未命名场地')).toBeInTheDocument()
  // 卡片数 +1
  expect(container.querySelectorAll('[data-testid^="entity-card-"]')).toHaveLength(3)
  const locations = runtime.entityStore.getLocations()
  expect(locations).toHaveLength(3)
  expect(locations[2]?.name).toBe('未命名场地')
})

test('上传场地图走 assetStore.upload 并更新场地卡片图片', async () => {
  const { runtime } = renderWithRuntime(<LocationsView />)
  await screen.findByText('旧货码头')
  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  const file = new File(['png-bytes'], 'matou.png', { type: 'image/png' })
  fireEvent.change(screen.getByTestId('avatar-input-location_001'), {
    target: { files: [file] },
  })
  await waitFor(() => {
    const matou = runtime.entityStore.getLocations().find((l) => l.id === 'location_001')
    expect(matou?.imageAssetId).toBe('asset_test')
  })
  expect(uploadSpy).toHaveBeenCalledWith(file, 'location_image')
  const image = await screen.findByRole('img', { name: '旧货码头' })
  expect(image).toHaveAttribute('src', '/api/assets/asset_test')
  // 未上传的茶馆后门仍是虚线占位，无 img。
  const chaguanCard = screen.getByTestId('entity-card-location_002')
  expect(within(chaguanCard).queryByRole('img')).not.toBeInTheDocument()
})

test('编辑按钮打开场地抽屉，分组字段可编辑并保存', async () => {
  const { runtime } = renderWithRuntime(<LocationsView />)
  const card = await screen.findByTestId('entity-card-location_001')
  expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument()
  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(within(drawer).getByLabelText('场地名称')).toHaveValue('旧货码头')

  const groupInput = within(drawer).getByLabelText('场地分组')
  fireEvent.change(groupInput, { target: { value: '城外' } })
  fireEvent.click(within(drawer).getByRole('button', { name: '保存' }))
  await waitFor(() => {
    const matou = runtime.entityStore.getLocations().find((l) => l.id === 'location_001')
    expect(matou?.groupName).toBe('城外')
  })
})

test('关系图谱 tab 渲染图谱、过滤孤儿关系，点击节点打开场地抽屉', async () => {
  const { runtime } = renderWithRuntime(<LocationsView />)
  await screen.findByText('旧货码头')
  fireEvent.click(screen.getByRole('tab', { name: '关系图谱' }))
  const graph = await screen.findByTestId('relation-graph')
  // 无关系时节点仍渲染 + 场地措辞的中央提示
  expect(within(graph).getByText('旧货码头')).toBeInTheDocument()
  expect(screen.getByText('暂无关系，去编辑场地添加')).toBeInTheDocument()

  // 一条正常关系 + 一条孤儿关系（不级联删除）
  act(() => {
    runtime.entityStore.upsertLocationRelation({
      id: 'rel_loc_ok',
      fromId: 'location_001',
      toId: 'location_002',
      label: '相邻',
      createdAt: 0,
    })
    runtime.entityStore.upsertLocationRelation({
      id: 'rel_loc_orphan',
      fromId: 'location_001',
      toId: 'location_ghost',
      label: '幽灵',
      createdAt: 0,
    })
  })
  expect(await within(graph).findByText('相邻')).toBeInTheDocument()
  expect(within(graph).queryByText('幽灵')).not.toBeInTheDocument()
  expect(screen.queryByText('暂无关系，去编辑场地添加')).not.toBeInTheDocument()

  fireEvent.click(within(graph).getByText('茶馆后门'))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(within(drawer).getByLabelText('场地名称')).toHaveValue('茶馆后门')
})
