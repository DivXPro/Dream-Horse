import '@testing-library/jest-dom/vitest'
import { beforeAll, expect, test } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { CharactersView } from '../src/views/CharactersView.js'
import { renderWithRuntime } from './helpers.js'

// jsdom lacks these; Base UI's select popup positioning touches them.
beforeAll(() => {
  if (Element.prototype.scrollIntoView === undefined) {
    Element.prototype.scrollIntoView = () => {}
  }
  if (globalThis.ResizeObserver === undefined) {
    class ResizeObserverStub {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver
  }
})

test('编辑抽屉改名保存、删除有出场角色需确认', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]!)

  // 抽屉打开，表单载入林萧的现值
  const nameInput = await screen.findByLabelText('角色名称')
  expect(nameInput).toHaveValue('林萧')
  fireEvent.change(nameInput, { target: { value: '林萧改' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))

  // 保存后抽屉关闭，卡片同步新名字
  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
  const renamedCard = await screen.findByTestId('entity-card-character_001')
  expect(within(renamedCard).getByText('林萧改')).toBeInTheDocument()
  expect(runtime.entityStore.getCharacters()[0]?.name).toBe('林萧改')

  // 重新打开抽屉删除：AlertDialog 文案含「N 场」，确认后卡片消失且抽屉关闭
  fireEvent.click(within(renamedCard).getByRole('button', { name: '编辑' }))
  await screen.findByLabelText('角色名称')
  fireEvent.click(screen.getByRole('button', { name: '删除' }))
  expect(
    await screen.findByText('该角色在 2 场中出场，删除后剧本中的引用将显示为未知'),
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
  await waitFor(() => expect(screen.queryByText('林萧改')).not.toBeInTheDocument())
  expect(screen.queryByLabelText('角色名称')).not.toBeInTheDocument()
  expect(runtime.entityStore.getCharacters()).toHaveLength(1)
  expect(runtime.entityStore.getCharacters()[0]?.name).toBe('老周')
})

test('抽屉内添加关系后显示在关系列表', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]!)
  await screen.findByLabelText('角色名称')

  // 选对方角色（林萧之外只剩老周）+ 输入标签「师徒」→ 添加 → 关系行可见
  fireEvent.click(screen.getByRole('combobox', { name: '对方角色' }))
  fireEvent.click(await screen.findByRole('option', { name: '老周' }))
  fireEvent.change(screen.getByLabelText('关系标签'), { target: { value: '师徒' } })
  fireEvent.click(screen.getByRole('button', { name: '添加关系' }))

  const row = await screen.findByTestId(/^relation-row-/)
  expect(within(row).getByText('老周')).toBeInTheDocument()
  expect(within(row).getByText('师徒')).toBeInTheDocument()

  const relations = runtime.entityStore.getCharacterRelations()
  expect(relations).toHaveLength(1)
  expect(relations[0]).toMatchObject({
    fromId: 'character_001',
    toId: 'character_002',
    label: '师徒',
  })

  // 删除关系行
  fireEvent.click(within(row).getByRole('button', { name: '删除与老周的关系' }))
  await waitFor(() => expect(screen.queryByTestId(/^relation-row-/)).not.toBeInTheDocument())
  expect(runtime.entityStore.getCharacterRelations()).toHaveLength(0)
})

test('档案字段与颜色保存；无出场角色删除退化为普通确认', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  // 第二张卡片是老周（0 场 0 句）
  const laozhouCard = await screen.findByTestId('entity-card-character_002')
  fireEvent.click(within(laozhouCard).getByRole('button', { name: '编辑' }))
  await screen.findByLabelText('角色名称')

  // 固定档案字段：性别=男、年龄=58、职业/身份、形象描述
  fireEvent.click(screen.getByRole('combobox', { name: '性别' }))
  const genderOption = await screen.findByRole('option', { name: '男' })
  // Base UI 需要先 pointer 经过选项完成高亮,click 才会提交(jsdom 不合成该序列;
  // 首项因打开即高亮所以直接 click 可行)。
  fireEvent.mouseMove(genderOption)
  fireEvent.click(genderOption)
  fireEvent.change(screen.getByLabelText('年龄'), { target: { value: '58' } })
  fireEvent.change(screen.getByLabelText('职业/身份'), { target: { value: '茶馆老板' } })
  fireEvent.change(screen.getByLabelText('形象描述'), {
    target: { value: '清瘦，山羊胡，常年一件对襟褂子' },
  })

  // 色板：改选 rose
  fireEvent.click(screen.getByRole('button', { name: '颜色 rose' }))
  fireEvent.click(screen.getByRole('button', { name: '保存' }))

  await waitFor(() => {
    const laozhou = runtime.entityStore.getCharacters().find((c) => c.id === 'character_002')
    expect(laozhou?.gender).toBe('male')
    expect(laozhou?.age).toBe(58)
    expect(laozhou?.occupation).toBe('茶馆老板')
    expect(laozhou?.appearance).toBe('清瘦，山羊胡，常年一件对襟褂子')
    expect(laozhou?.color).toBe('rose')
  })

  // 保存后抽屉关闭；重新打开删除。
  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
  fireEvent.click(within(laozhouCard).getByRole('button', { name: '编辑' }))
  await screen.findByLabelText('角色名称')

  // 0 场 → 普通确认文案（不含「N 场」）
  fireEvent.click(screen.getByRole('button', { name: '删除' }))
  expect(await screen.findByText('确定删除该角色吗？此操作不可撤销。')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
  await waitFor(() => expect(screen.queryByText('老周')).not.toBeInTheDocument())
  expect(runtime.entityStore.getCharacters()).toHaveLength(1)
})

test('抽屉已分离服化道:不再渲染服化道区,保存不覆盖卡片编辑的服化道字段', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  await screen.findByText('林萧')
  // 模拟卡片直接编辑的服化道数据(描述 + 定妆照)。
  act(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')!
    runtime.entityStore.upsertCharacter({
      ...linxiao,
      stylingNote: '墨绿旗袍、珍珠耳坠、复古波浪发',
      stylingAssetId: 'asset_test',
    })
  })

  fireEvent.click(within(screen.getByTestId('entity-card-character_001')).getByRole('button', { name: '编辑' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  await screen.findByLabelText('角色名称')
  // 抽屉中没有任何服化道编辑入口(卡片自身的「服化道」tab 不受影响)。
  expect(within(drawer).queryByLabelText('服化道描述')).not.toBeInTheDocument()
  expect(within(drawer).queryByTestId('styling-drawer-input')).not.toBeInTheDocument()
  expect(within(drawer).queryByTestId('styling-preview')).not.toBeInTheDocument()
  expect(within(drawer).queryByText('服化道')).not.toBeInTheDocument()

  // 改名字并保存:服化道字段原样保留(不被表单清空/覆盖)。
  fireEvent.change(screen.getByLabelText('角色名称'), { target: { value: '林萧(改)' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => {
    const linxiao = runtime.entityStore.getCharacters().find((c) => c.id === 'character_001')
    expect(linxiao?.name).toBe('林萧(改)')
    expect(linxiao?.stylingNote).toBe('墨绿旗袍、珍珠耳坠、复古波浪发')
    expect(linxiao?.stylingAssetId).toBe('asset_test')
  })
})

test('点击抽屉遮罩区可关闭抽屉（取消编辑）', async () => {
  renderWithRuntime(<CharactersView />)
  fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]!)
  await screen.findByTestId('entity-edit-drawer')

  // Base UI Sheet 的遮罩是 data-slot="sheet-overlay" 的 backdrop
  const overlay = document.querySelector('[data-slot="sheet-overlay"]')
  expect(overlay).toBeInTheDocument()
  fireEvent.click(overlay!)

  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
})
