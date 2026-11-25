import '@testing-library/jest-dom/vitest'
import { beforeAll, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { CharactersView } from '../src/views/CharactersView.js'
import { EntityEditDrawer } from '../src/components/EntityEditDrawer.js'
import { AppRuntimeContext } from '../src/runtime.js'
import type { AppRuntime } from '../src/runtime.js'
import { initI18n } from '../src/i18n/index.js'
import { createTestRuntime, renderWithRuntime } from './helpers.js'

// jsdom lacks these; Base UI's select popup positioning touches them.
beforeAll(async () => {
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
  // The drawer resolves enum labels through the host i18n bundle
  // (gender.male → 男), same as the app bootstrap; pin zh-CN (jsdom's
  // navigator.language would otherwise detect en).
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

test('编辑抽屉改名保存、删除有出场角色需确认', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]!)

  // 抽屉打开，表单载入林萧的现值
  const nameInput = await screen.findByLabelText('角色名称')
  expect(nameInput).toHaveValue('林萧')
  expect(nameInput).toHaveAttribute('autocomplete', 'off')
  expect(nameInput).toHaveAttribute('autocorrect', 'off')
  expect(nameInput).toHaveAttribute('spellcheck', 'false')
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

test('新增关系以单行卡片显示，随角色资料一起保存', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]!)
  await screen.findByLabelText('角色名称')

  fireEvent.click(screen.getByRole('button', { name: '添加关系' }))
  const target = screen.getByRole('combobox', { name: '对方角色' })
  fireEvent.input(target, { inputType: 'insertText', target: { value: '老' } })
  fireEvent.click(await screen.findByRole('option', { name: '老周' }))
  expect(screen.getByRole('combobox', { name: '对方角色' })).toHaveValue('老周')
  fireEvent.change(screen.getByLabelText('关系描述'), { target: { value: '师从' } })
  fireEvent.click(screen.getByRole('button', { name: '添加到列表' }))

  const row = await screen.findByRole('button', { name: /林萧.*老周.*师从/ })
  expect(within(row).getByText('待保存')).toBeInTheDocument()
  expect(runtime.entityStore.getCharacterRelations()).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: '保存', exact: true }))

  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
  const relations = runtime.entityStore.getCharacterRelations()
  expect(relations).toHaveLength(1)
  expect(relations[0]).toMatchObject({
    fromId: 'character_001',
    toId: 'character_002',
    label: '师从',
  })
})

test('关键词搜索包含来向关系，修改方向时保留关系 ID', async () => {
  const { runtime } = renderWithRuntime(<EntityEditDrawer kind="character" entityId="character_001" open onOpenChange={() => {}} />)
  act(() => {
    runtime.entityStore.upsertCharacterRelation({ id: 'incoming', fromId: 'character_002', toId: 'character_001', label: '暗中保护', createdAt: 1 })
    runtime.entityStore.upsertCharacterRelation({ id: 'outgoing', fromId: 'character_001', toId: 'character_002', label: '昔日搭档', createdAt: 2 })
  })
  fireEvent.change(await screen.findByRole('searchbox', { name: '搜索已有关系' }), { target: { value: '老周 暗中' } })
  expect(screen.queryByRole('button', { name: /昔日搭档/ })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /老周.*林萧.*暗中保护/ }))
  fireEvent.click(screen.getByRole('button', { name: '换方向' }))
  fireEvent.click(screen.getByRole('button', { name: '完成', exact: true }))
  expect(screen.getByRole('button', { name: /林萧.*老周.*暗中保护/ })).toBeInTheDocument()
  expect(runtime.entityStore.getCharacterRelations().find((relation) => relation.id === 'incoming')?.fromId).toBe('character_002')
  fireEvent.click(screen.getByRole('button', { name: '保存', exact: true }))
  await waitFor(() => expect(runtime.entityStore.getCharacterRelations().find((relation) => relation.id === 'incoming')).toMatchObject({
    fromId: 'character_001', toId: 'character_002', label: '暗中保护', createdAt: 1,
  }))
})

test('移除关系可撤销，关闭抽屉会丢弃未保存的移除', async () => {
  const { runtime } = renderWithRuntime(<CharactersView />)
  act(() => runtime.entityStore.upsertCharacterRelation({ id: 'relation_existing', fromId: 'character_001', toId: 'character_002', label: '暗中保护', createdAt: 1 }))
  const editCharacter = within(await screen.findByTestId('entity-card-character_001')).getByRole('button', { name: '编辑' })
  fireEvent.click(editCharacter)
  fireEvent.click(await screen.findByRole('button', { name: /暗中保护/ }))
  fireEvent.click(screen.getByRole('button', { name: '移除关系' }))
  expect(screen.queryByRole('button', { name: /暗中保护/ })).not.toBeInTheDocument()
  expect(runtime.entityStore.getCharacterRelations()).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '撤销', exact: true }))
  fireEvent.click(screen.getByRole('button', { name: /暗中保护/ }))
  fireEvent.click(screen.getByRole('button', { name: '移除关系' }))
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
  fireEvent.click(editCharacter)
  fireEvent.click(await screen.findByRole('button', { name: /暗中保护/ }))
  fireEvent.click(screen.getByRole('button', { name: '移除关系' }))
  fireEvent.click(screen.getByRole('button', { name: '保存', exact: true }))
  await waitFor(() => expect(runtime.entityStore.getCharacterRelations()).toHaveLength(0))
})

test('关系提交失败后保留草稿，可用原关系 ID 重试', async () => {
  const onOpenChange = vi.fn()
  const { runtime } = renderWithRuntime(<EntityEditDrawer kind="character" entityId="character_001" open onOpenChange={onOpenChange} />)
  const upsert = vi.spyOn(runtime.entityStore, 'upsertCharacterRelation').mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(await screen.findByRole('button', { name: '添加关系' }))
  const target = screen.getByRole('combobox', { name: '对方角色' })
  fireEvent.input(target, { inputType: 'insertText', target: { value: '老' } })
  fireEvent.click(await screen.findByRole('option', { name: '老周' }))
  fireEvent.change(screen.getByLabelText('关系描述'), { target: { value: '师从' } })
  fireEvent.click(screen.getByRole('button', { name: '添加到列表' }))
  fireEvent.click(screen.getByRole('button', { name: '保存', exact: true }))

  expect(await screen.findByRole('alert')).toHaveTextContent('有改动未保存，请重试')
  expect(screen.getByRole('button', { name: /师从.*待保存/ })).toBeInTheDocument()
  expect(onOpenChange).not.toHaveBeenCalled()
  const firstAttempt = upsert.mock.calls[0]?.[0]
  fireEvent.click(screen.getByRole('button', { name: '保存', exact: true }))
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  expect(runtime.entityStore.getCharacterRelations()).toEqual([firstAttempt])
})

test('布景保存等待写入，失败时保留名称，重试成功再关闭', async () => {
  const onOpenChange = vi.fn()
  const { runtime } = renderWithRuntime(
    <EntityEditDrawer kind="set" entityId="set_001" open onOpenChange={onOpenChange} />,
  )
  let fail!: () => void
  vi.spyOn(runtime.entityStore, 'upsertSet').mockImplementationOnce(() =>
    new Promise<void>((_, reject) => { fail = () => reject(new Error('offline')) }),
  )
  const name = await screen.findByLabelText('布景名称')
  fireEvent.change(name, { target: { value: '屋顶' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(onOpenChange).not.toHaveBeenCalled()
  await act(async () => fail())
  expect(await screen.findByRole('alert')).toHaveTextContent('有改动未保存，请重试')
  expect(name).toHaveValue('屋顶')
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  expect(runtime.entityStore.getSet('set_001')?.name).toBe('屋顶')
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
      look: {
        id: 'look_1', name: '默认造型', stylingNote: '墨绿旗袍、珍珠耳坠、复古波浪发', isDefault: true,
        assets: [{ assetId: 'asset_test', role: 'reference', sortOrder: 0 }],
      },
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
    expect(linxiao?.look?.stylingNote).toBe('墨绿旗袍、珍珠耳坠、复古波浪发')
    expect(linxiao?.look?.assets[0]?.assetId).toBe('asset_test')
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

// ── 道具抽屉（kind="prop"） ───────────────────────────────────────────────────

/** 造一个带运行时上下文的抽屉渲染：seed 先写进 store，表单在 open 时载入。 */
function renderPropDrawer(
  entityId: string,
  seed?: {
    id: string
    name: string
    category?: string
    description?: string
    imageAssetId?: string
  },
): { runtime: AppRuntime; onOpenChange: ReturnType<typeof vi.fn> } {
  const onOpenChange = vi.fn()
  const runtime = createTestRuntime()
  if (seed) {
    act(() => {
      runtime.entityStore.upsertProp({ ...seed, createdAt: 0 })
    })
  }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <EntityEditDrawer kind="prop" entityId={entityId} open onOpenChange={onOpenChange} />
    </AppRuntimeContext.Provider>,
  )
  return { runtime, onOpenChange }
}

test('道具抽屉:载入名称/分类,无关系区块,保存分类并清空描述,保留 imageAssetId', async () => {
  const { runtime, onOpenChange } = renderPropDrawer('prop_1', {
    id: 'prop_1',
    name: '旧怀表',
    category: '随身物品',
    imageAssetId: 'asset_prop',
  })

  expect(screen.getByLabelText('道具名称')).toHaveValue('旧怀表')
  expect(screen.getByLabelText('道具分类')).toHaveValue('随身物品')
  expect(screen.queryByText('关系')).not.toBeInTheDocument()

  fireEvent.change(screen.getByLabelText('道具分类'), { target: { value: '关键道具' } })
  fireEvent.change(screen.getByLabelText('道具描述'), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))

  expect(runtime.entityStore.getProp('prop_1')).toMatchObject({ category: '关键道具' })
  expect(runtime.entityStore.getProp('prop_1')?.description).toBeUndefined()
  // 抽屉不编辑形象图,既有 imageAssetId 必须原样保留。
  expect(runtime.entityStore.getProp('prop_1')?.imageAssetId).toBe('asset_prop')
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

test('道具抽屉:非空描述保存时去除首尾空白', async () => {
  const { runtime } = renderPropDrawer('prop_1', {
    id: 'prop_1',
    name: '旧怀表',
    description: '  表盖内侧刻着一行小字  ',
  })
  // 表单载入原始值(不去空白);改成带首尾空白的非空文本后保存。
  expect(screen.getByLabelText('道具描述')).toHaveValue('  表盖内侧刻着一行小字  ')
  fireEvent.change(screen.getByLabelText('道具描述'), { target: { value: '  镀金表壳  ' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(runtime.entityStore.getProp('prop_1')?.description).toBe('镀金表壳')
})

test('道具抽屉:全空白描述保存后字段删除(不存空格串)', async () => {
  const { runtime } = renderPropDrawer('prop_1', {
    id: 'prop_1',
    name: '旧怀表',
    description: '表盖内侧刻着一行小字',
  })
  fireEvent.change(await screen.findByLabelText('道具描述'), { target: { value: '   ' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(runtime.entityStore.getProp('prop_1')?.description).toBeUndefined()
})

test('道具抽屉新建:保存前无实体,空名称存为「未命名道具」,空描述不落地', async () => {
  const onOpenChange = vi.fn()
  const { runtime } = renderWithRuntime(
    <EntityEditDrawer kind="prop" isNew open onOpenChange={onOpenChange} />,
  )
  // fixture 种子仅 prop_001,新建未保存前不得多出实体。
  expect(runtime.entityStore.getProps()).toHaveLength(1)

  fireEvent.change(screen.getByLabelText('道具分类'), { target: { value: '关键道具' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))

  const created = runtime.entityStore.getProps().find((prop) => prop.id !== 'prop_001')
  expect(created).toBeDefined()
  expect(created?.name).toBe('未命名道具')
  expect(created?.category).toBe('关键道具')
  expect(created?.description).toBeUndefined()
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

test('道具抽屉新建:initialName 预填名称,保存后 onSaved 收到实际新 ID 且字段完整', async () => {
  const onSaved = vi.fn()
  const onOpenChange = vi.fn()
  const { runtime } = renderWithRuntime(
    <EntityEditDrawer
      kind="prop"
      isNew
      initialName="青铜剑"
      open
      onOpenChange={onOpenChange}
      onSaved={onSaved}
    />,
  )

  // 新建打开即预填查询名。
  expect(screen.getByLabelText('道具名称')).toHaveValue('青铜剑')

  fireEvent.change(screen.getByLabelText('道具分类'), { target: { value: '兵器' } })
  fireEvent.change(screen.getByLabelText('道具描述'), { target: { value: '战国青铜短剑,刃身布满铜绿' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))

  const created = runtime.entityStore.getProps().find((prop) => prop.id !== 'prop_001')
  expect(created).toMatchObject({
    name: '青铜剑',
    category: '兵器',
    description: '战国青铜短剑,刃身布满铜绿',
  })
  expect(onSaved).toHaveBeenCalledTimes(1)
  expect(onSaved).toHaveBeenCalledWith(created!.id)
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

test('道具抽屉新建:取消不写库、不调用 onSaved', async () => {
  const onSaved = vi.fn()
  const onOpenChange = vi.fn()
  const { runtime } = renderWithRuntime(
    <EntityEditDrawer
      kind="prop"
      isNew
      initialName="青铜剑"
      open
      onOpenChange={onOpenChange}
      onSaved={onSaved}
    />,
  )
  expect(screen.getByLabelText('道具名称')).toHaveValue('青铜剑')

  // 新建无实体可删:删除按钮退化为「取消创建」确认。
  fireEvent.click(screen.getByRole('button', { name: '删除' }))
  expect(await screen.findByText('确定取消创建吗？未保存的信息将丢失。')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }))

  // 不写库、不触发 onSaved,只关闭抽屉。
  expect(runtime.entityStore.getProps()).toHaveLength(1)
  expect(onSaved).not.toHaveBeenCalled()
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

test('道具抽屉删除需确认,确认后实体移除并关闭抽屉', async () => {
  const { runtime, onOpenChange } = renderPropDrawer('prop_1', { id: 'prop_1', name: '旧怀表' })
  await screen.findByLabelText('道具名称')

  fireEvent.click(screen.getByRole('button', { name: '删除' }))
  // 道具不统计出场,确认文案退化为普通删除提示。
  expect(await screen.findByText('确定删除该道具吗？此操作不可撤销。')).toBeInTheDocument()
  expect(runtime.entityStore.getProp('prop_1')).toBeDefined()

  fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
  expect(runtime.entityStore.getProp('prop_1')).toBeUndefined()
  expect(onOpenChange).toHaveBeenCalledWith(false)
})
