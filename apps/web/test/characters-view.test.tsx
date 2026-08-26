import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { DEFAULT_CHARACTER_COLOR } from '@dreamloom/script-core'
import { CharactersView } from '../src/views/CharactersView.js'
import { renderWithRuntime } from './helpers.js'

test('总览展示角色卡片与统计徽章，新建角色保存后出现在列表', async () => {
  const { runtime, container } = renderWithRuntime(<CharactersView />)
  expect(await screen.findByText('林萧')).toBeInTheDocument()
  expect(screen.getByText('老周')).toBeInTheDocument()
  // 统计徽章：林萧 2 场 2 句；无 cue 的老周显示 0 场 0 句。
  expect(screen.getByText('2场')).toBeInTheDocument()
  expect(screen.getByText('2句')).toBeInTheDocument()
  expect(screen.getByText('0场')).toBeInTheDocument()
  expect(screen.getByText('0句')).toBeInTheDocument()
  // 简介兜底文案
  expect(screen.getAllByText('暂无人物小传…').length).toBeGreaterThan(0)

  fireEvent.click(screen.getByRole('button', { name: '新建角色' }))
  await screen.findByTestId('entity-edit-drawer')
  // 新建时不应直接写入 store
  expect(runtime.entityStore.getCharacters()).toHaveLength(2)

  fireEvent.change(screen.getByLabelText('角色名称'), { target: { value: '新角色' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))

  // 保存后卡片数 +1
  expect(await screen.findByText('新角色')).toBeInTheDocument()
  expect(container.querySelectorAll('[data-testid^="entity-card-"]')).toHaveLength(3)
  const characters = runtime.entityStore.getCharacters()
  expect(characters).toHaveLength(3)
  expect(characters[2]?.name).toBe('新角色')
})

test('上传头像走 assetStore.upload 并更新角色卡片图片', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  const file = new File(['png-bytes'], 'linxiao.png', { type: 'image/png' })
  fireEvent.change(screen.getByTestId('avatar-input-character_001'), {
    target: { files: [file] },
  })
  await waitFor(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(linxiao?.avatarAssetId).toBe('asset_test')
  })
  expect(uploadSpy).toHaveBeenCalledWith(file, 'character_avatar')
  const avatar = await screen.findByRole('img', { name: '林萧' })
  expect(avatar).toHaveAttribute('src', '/api/assets/asset_test')
  // 未上传的老周仍是渐变色占位，无 img。
  const laozhouCard = screen.getByTestId('entity-card-character_002')
  expect(within(laozhouCard).queryByRole('img')).not.toBeInTheDocument()
  expect(within(laozhouCard).getByRole('button', { name: '上传老周形象' })).toBeInTheDocument()
})

test('关系图谱 tab 渲染图谱与空态提示，编辑按钮打开编辑抽屉', async () => {
  renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  fireEvent.click(screen.getByRole('tab', { name: '关系图谱' }))
  const graph = await screen.findByTestId('relation-graph')
  // 无关系时节点仍渲染 + 中央提示
  expect(within(graph).getByText('林萧')).toBeInTheDocument()
  expect(within(graph).getByText('老周')).toBeInTheDocument()
  expect(screen.getByText('暂无关系，去编辑角色添加')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('tab', { name: '总览' }))
  const card = await screen.findByTestId('entity-card-character_001')
  expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument()
  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  expect(await screen.findByTestId('entity-edit-drawer')).toBeInTheDocument()
  expect(screen.getByLabelText('角色名称')).toHaveValue('林萧')
})

test('关系图谱过滤孤儿关系；点击节点打开对应编辑抽屉', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  // 一条正常关系 + 一条孤儿关系（指向已删除/不存在的角色，不级联删除）
  act(() => {
    runtime.entityStore.upsertCharacterRelation({
      id: 'rel_ok',
      fromId: 'character_001',
      toId: 'character_002',
      label: '旧识',
      createdAt: 0,
    })
    runtime.entityStore.upsertCharacterRelation({
      id: 'rel_orphan',
      fromId: 'character_001',
      toId: 'character_ghost',
      label: '幽灵',
      createdAt: 0,
    })
  })
  fireEvent.click(screen.getByRole('tab', { name: '关系图谱' }))
  const graph = await screen.findByTestId('relation-graph')
  expect(within(graph).getByText('旧识')).toBeInTheDocument()
  expect(within(graph).queryByText('幽灵')).not.toBeInTheDocument()
  // 有边时空态提示不出现
  expect(screen.queryByText('暂无关系，去编辑角色添加')).not.toBeInTheDocument()

  fireEvent.click(within(graph).getByText('老周'))
  expect(await screen.findByTestId('entity-edit-drawer')).toBeInTheDocument()
  expect(screen.getByLabelText('角色名称')).toHaveValue('老周')
})
