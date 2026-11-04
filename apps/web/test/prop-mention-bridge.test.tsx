import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { getScriptComponents } from '@dreamloom/script-react'
import type { CreatePropArgs } from '@dreamloom/script-react'
import type { PropId } from '@dreamloom/script-core'
import { PropMentionBridge } from '../src/components/PropMentionBridge.js'
import { AppRuntimeContext } from '../src/runtime.js'
import type { AppRuntime } from '../src/runtime.js'
import { createTestRuntime } from './helpers.js'

function renderBridge(runtime?: AppRuntime) {
  const value = runtime ?? createTestRuntime()
  return {
    runtime: value,
    ...render(
      <AppRuntimeContext.Provider value={value}>
        <PropMentionBridge />
      </AppRuntimeContext.Provider>,
    ),
  }
}

function callCreateProp(args: CreatePropArgs) {
  const createProp = getScriptComponents().propActions?.createProp
  if (!createProp) throw new Error('propActions.createProp not registered')
  act(() => {
    createProp(args)
  })
}

test('createProp 打开完整道具抽屉并预填查询名;保存后 onCreated 恰好一次,不写 onClose', async () => {
  const onCreated = vi.fn()
  const onClose = vi.fn()
  const { runtime } = renderBridge()

  callCreateProp({ name: '青铜剑', onCreated, onClose })

  // 完整抽屉(名称/分类/描述都在),名称预填查询词。
  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(drawer).toHaveTextContent('新建道具')
  expect(screen.getByLabelText('道具名称')).toHaveValue('青铜剑')
  expect(screen.getByLabelText('道具分类')).toBeInTheDocument()
  expect(screen.getByLabelText('道具描述')).toBeInTheDocument()

  fireEvent.change(screen.getByLabelText('道具名称'), { target: { value: '  精雕青铜剑  ' } })
  fireEvent.change(screen.getByLabelText('道具分类'), { target: { value: '兵器' } })
  fireEvent.change(screen.getByLabelText('道具描述'), { target: { value: '战国青铜短剑' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))

  // 宿主回调拿到实际新 ID(由它完成插入并恢复编辑器焦点)。
  await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
  const created = onCreated.mock.calls[0]![0] as { id: PropId; name: string }
  expect(created.name).toBe('精雕青铜剑')
  expect(runtime.entityStore.getProp(created.id)).toMatchObject({
    name: '精雕青铜剑',
    category: '兵器',
    description: '战国青铜短剑',
  })
  expect(onClose).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
})

test('createProp 空白名称保存后回传实际默认名而非原查询词', async () => {
  const onCreated = vi.fn()
  const onClose = vi.fn()
  const { runtime } = renderBridge()

  callCreateProp({ name: '将被清空', onCreated, onClose })
  await screen.findByTestId('entity-edit-drawer')
  fireEvent.change(screen.getByLabelText('道具名称'), { target: { value: '   ' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))

  await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
  const created = onCreated.mock.calls[0]![0] as { id: PropId; name: string }
  expect(created.name).toBe('未命名道具')
  expect(runtime.entityStore.getProp(created.id)?.name).toBe('未命名道具')
  expect(onClose).not.toHaveBeenCalled()
})

test('createProp 取消只调用 onClose 恰好一次(遮罩关闭),不写库', async () => {
  const onCreated = vi.fn()
  const onClose = vi.fn()
  const { runtime } = renderBridge()

  callCreateProp({ name: '青铜剑', onCreated, onClose })
  await screen.findByTestId('entity-edit-drawer')

  const overlay = document.querySelector('[data-slot="sheet-overlay"]')!
  fireEvent.click(overlay)

  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(onCreated).not.toHaveBeenCalled()
  expect(runtime.entityStore.getProps()).toHaveLength(1)
})

test('openProp 打开对应已有道具详情', async () => {
  renderBridge()

  const openProp = getScriptComponents().propActions?.openProp
  if (!openProp) throw new Error('propActions.openProp not registered')
  act(() => {
    openProp('prop_001' as PropId)
  })

  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(drawer).toHaveTextContent('编辑道具')
  expect(screen.getByLabelText('道具名称')).toHaveValue('怀表')
})

test('连续两次 createProp 生成两个不同 ID 的道具', async () => {
  const createdIds: PropId[] = []
  const { runtime } = renderBridge()

  for (const name of ['青铜剑', '黄铜罗盘']) {
    const onClose = vi.fn()
    const before = createdIds.length
    callCreateProp({ name, onCreated: (created) => createdIds.push(typeof created === 'string' ? created : created.id), onClose })
    expect(await screen.findByLabelText('道具名称')).toHaveValue(name)
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(createdIds).toHaveLength(before + 1))
    await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
    expect(onClose).not.toHaveBeenCalled()
  }

  expect(createdIds[0]).not.toBe(createdIds[1])
  expect(runtime.entityStore.getProp(createdIds[0]!)).toMatchObject({ name: '青铜剑' })
  expect(runtime.entityStore.getProp(createdIds[1]!)).toMatchObject({ name: '黄铜罗盘' })
})

test('卸载注销注册动作并清理 pending 回调,不把收尾写进旧 drama', async () => {
  const onCreated = vi.fn()
  const onClose = vi.fn()
  const { runtime, unmount } = renderBridge()

  callCreateProp({ name: '青铜剑', onCreated, onClose })
  await screen.findByTestId('entity-edit-drawer')
  // pending 创建流挂在桥上,抽屉仍开着。
  expect(screen.getByLabelText('道具名称')).toHaveValue('青铜剑')

  unmount()

  // 注册表注销:行动作卡回到无宿主态(查看/新建入口隐藏)。
  expect(getScriptComponents().propActions).toBeUndefined()

  // pending 回调随卸载清理:旧 drama 的创建流没有被收尾(不写库、
  // 不触发任何一次 onCreated/onClose),也不抛错。
  expect(onCreated).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  expect(runtime.entityStore.getProps()).toHaveLength(1)
})
