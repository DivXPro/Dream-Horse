import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { DEFAULT_CHARACTER_COLOR } from '@dreamloom/script-core'
import { CharactersView } from '../src/views/CharactersView.js'
import { renderWithRuntime } from './helpers.js'

test('总览展示角色卡片与统计徽章，新建角色出现在列表', async () => {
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
  expect(await screen.findByText('未命名角色')).toBeInTheDocument()
  // 卡片数 +1
  expect(container.querySelectorAll('[data-testid^="entity-card-"]')).toHaveLength(3)
  const characters = runtime.entityStore.getCharacters()
  expect(characters).toHaveLength(3)
  // 2 个现有角色 → 2 % 8 取色板第 3 项（slate），即默认色。
  expect(characters[2]?.color).toBe(DEFAULT_CHARACTER_COLOR)
  expect(characters[2]?.name).toBe('未命名角色')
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

test('关系图谱 tab 渲染占位，编辑按钮打开编辑抽屉', async () => {
  renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  fireEvent.click(screen.getByRole('tab', { name: '关系图谱' }))
  expect(await screen.findByTestId('relation-graph-slot')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('tab', { name: '总览' }))
  const card = await screen.findByTestId('entity-card-character_001')
  expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument()
  fireEvent.click(within(card).getByRole('button', { name: '编辑' }))
  expect(await screen.findByTestId('entity-edit-drawer')).toBeInTheDocument()
  expect(screen.getByLabelText('角色名称')).toHaveValue('林萧')
})
