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

test('卡片服化道 tab:切换展示描述,上传定妆照更新 stylingAssetId', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')

  const card = screen.getByTestId('entity-card-character_001')
  // 默认「形象」tab:统计与上传形象;切到「服化道」显示描述兜底
  const lookTab = within(card).getByRole('tab', { name: '服化道' })
  fireEvent.click(lookTab)
  expect(within(card).getByText('暂无服化道描述…')).toBeInTheDocument()
  expect(within(card).getByText('尚无定妆照')).toBeInTheDocument()
  // 服化道 tab 下不显示场/句统计
  expect(within(card).queryByText('2场')).not.toBeInTheDocument()
  // 服化道 tab 只有图片操作:无「编辑」,「生图」为置灰占位
  expect(within(card).queryByRole('button', { name: '编辑' })).not.toBeInTheDocument()
  expect(within(card).getByRole('button', { name: '生图' })).toBeDisabled()
  expect(within(card).getByRole('button', { name: '上传林萧定妆照' })).toBeInTheDocument()
  // 上传/生图 横向同排(共享同一个 flex 行容器,均分宽度)
  const lookGenButton = within(card).getByTestId('gen-look-character_001')
  const lookRow = lookGenButton.parentElement!
  expect(lookRow).not.toHaveClass('flex-col')
  expect(within(lookRow as HTMLElement).getByRole('button', { name: '上传林萧定妆照' })).toBeInTheDocument()

  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  const file = new File(['png-bytes'], 'look.png', { type: 'image/png' })
  fireEvent.change(screen.getByTestId('styling-input-character_001'), {
    target: { files: [file] },
  })
  await waitFor(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(linxiao?.stylingAssetId).toBe('asset_test')
  })
  expect(uploadSpy).toHaveBeenCalledWith(file, 'character_styling')
  // 定妆照立即出现在服化道 tab 的媒体区,操作变为「替换/删除」
  expect(await within(card).findByRole('img', { name: '林萧定妆照' })).toHaveAttribute(
    'src',
    '/api/assets/asset_test',
  )
  expect(within(card).getByRole('button', { name: '替换林萧定妆照' })).toBeInTheDocument()
  // 有定妆照时:替换/删除/生图 三个按钮也在同一横向行内
  const lookRowWithImage = within(card).getByTestId('gen-look-character_001').parentElement!
  expect(within(lookRowWithImage as HTMLElement).getByRole('button', { name: '替换林萧定妆照' })).toBeInTheDocument()
  expect(within(lookRowWithImage as HTMLElement).getByRole('button', { name: '删除林萧定妆照' })).toBeInTheDocument()

  // 删除定妆照:清掉 stylingAssetId,回到「上传」
  fireEvent.click(within(card).getByRole('button', { name: '删除林萧定妆照' }))
  await waitFor(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(linxiao?.stylingAssetId).toBeUndefined()
  })
  expect(within(card).getByRole('button', { name: '上传林萧定妆照' })).toBeInTheDocument()

  // 切回形象 tab 恢复统计与编辑
  fireEvent.click(within(card).getByRole('tab', { name: '形象' }))
  expect(within(card).getByText('2场')).toBeInTheDocument()
  expect(within(card).getByRole('button', { name: '编辑' })).toBeInTheDocument()
})

test('关系图谱 tab 渲染图谱与空态提示,编辑按钮打开编辑抽屉', async () => {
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
