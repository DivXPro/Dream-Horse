import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Prop, PropId } from '@dreamloom/script-core'
import { PropsView } from '../src/views/PropsView.js'
import { Toaster } from '../src/components/ui/sonner.js'
import { AppRuntimeContext } from '../src/runtime.js'
import type { AppRuntime } from '../src/runtime.js'
import { createTestRuntime } from './helpers.js'

const PROP_WATCH: Prop = {
  id: 'prop_watch' as PropId,
  name: '旧怀表',
  category: '随身物品',
  description: '表盖内侧刻着一行小字',
  imageAssetId: 'asset_watch',
  createdAt: 0,
}

const PROP_TICKET: Prop = {
  id: 'prop_ticket' as PropId,
  name: '褪色戏票',
  createdAt: 0,
}

/** 用例只要这两颗道具:固定种子 prop_001 先清掉再写入。 */
function seedProps(runtime: AppRuntime, props: Prop[]) {
  act(() => {
    runtime.entityStore.deleteProp('prop_001' as PropId)
    for (const prop of props) runtime.entityStore.upsertProp(prop)
  })
}

function renderProps(props: Prop[]) {
  const runtime = createTestRuntime()
  seedProps(runtime, props)
  return {
    runtime,
    ...render(
      <AppRuntimeContext.Provider value={runtime}>
        <PropsView />
      </AppRuntimeContext.Provider>,
    ),
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeImageGenFetch(posted: Record<string, unknown>[]) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/image-gen/providers')) {
      return jsonResponse({ providers: [], defaultProvider: null })
    }
    if (url.includes('/image-gen/entity-image-jobs') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      posted.push(body)
      return jsonResponse({
        job: {
          id: 'job_1',
          dramaId: 'dreamloom',
          provider: 'mock',
          model: null,
          status: 'running',
          request: { refId: body.entityId, targetAssetType: 'prop_image' },
          assetIds: null,
          error: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      })
    }
    if (url.includes('/image-gen/jobs')) return jsonResponse({ jobs: [] })
    return jsonResponse({}, 404)
  }) as unknown as typeof fetch
}

test('总览展示道具卡片与分类徽章，道具清单渲染语义表格', async () => {
  const { runtime } = renderProps([PROP_WATCH, PROP_TICKET])
  expect(await screen.findByTestId('props-view')).toBeInTheDocument()
  expect(screen.getByText('旧怀表')).toBeInTheDocument()
  expect(screen.getByText('随身物品')).toBeInTheDocument()
  expect(screen.getByRole('img', { name: '旧怀表' })).toHaveAttribute('src', '/api/assets/asset_watch')
  // 无图道具显示无边框的占位图标和分类、描述兜底。
  const ticketCard = screen.getByTestId('entity-card-prop_ticket')
  const placeholder = ticketCard.querySelector('[data-placeholder-variant="icon"]')
  expect(placeholder?.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument()
  expect(placeholder).not.toHaveClass('border-dashed')
  expect(within(ticketCard).queryByText('上传堪景图')).not.toBeInTheDocument()
  expect(within(ticketCard).getByText('未分类')).toBeInTheDocument()
  expect(within(ticketCard).getByText('暂无描述…')).toBeInTheDocument()
  // 无 imageGen 时生图按钮整体不渲染(显式隐藏,非禁用占位)。
  expect(within(ticketCard).queryByRole('button', { name: '生图' })).toBeNull()
  expect(runtime.entityStore.getProps()).toHaveLength(2)

  fireEvent.click(screen.getByRole('tab', { name: '道具清单' }))
  const table = screen.getByRole('table')
  expect(table).toBeInTheDocument()
  expect(screen.getAllByText('旧怀表')).not.toHaveLength(0)
  expect(within(table).getByRole('button', { name: '编辑旧怀表' })).toBeInTheDocument()
})

test('新建道具保存后出现在总览，保存前不落库', async () => {
  const { runtime } = renderProps([PROP_WATCH, PROP_TICKET])
  await screen.findByText('旧怀表')
  fireEvent.click(screen.getByRole('button', { name: '新建道具' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  // 创建态抽屉:实体在保存前不存在。
  expect(runtime.entityStore.getProps()).toHaveLength(2)

  fireEvent.change(within(drawer).getByLabelText('道具名称'), { target: { value: '黄铜罗盘' } })
  fireEvent.change(within(drawer).getByLabelText('道具分类'), { target: { value: '探险装备' } })
  fireEvent.click(within(drawer).getByRole('button', { name: '保存' }))
  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())
  expect(screen.getByText('黄铜罗盘')).toBeInTheDocument()
  const created = runtime.entityStore.getProps().find((prop) => prop.name === '黄铜罗盘')
  expect(created?.category).toBe('探险装备')
  expect(runtime.entityStore.getProps()).toHaveLength(3)
})

test('道具清单的编辑动作打开同一个道具抽屉', async () => {
  renderProps([PROP_WATCH, PROP_TICKET])
  await screen.findByText('旧怀表')
  fireEvent.click(screen.getByRole('tab', { name: '道具清单' }))
  fireEvent.click(screen.getByRole('button', { name: '编辑旧怀表' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  expect(within(drawer).getByLabelText('道具名称')).toHaveValue('旧怀表')
  expect(within(drawer).getByLabelText('道具分类')).toHaveValue('随身物品')
})

test('删除确认后清单行与总览卡片一并消失', async () => {
  renderProps([PROP_WATCH, PROP_TICKET])
  await screen.findByText('旧怀表')
  fireEvent.click(screen.getByRole('tab', { name: '道具清单' }))
  fireEvent.click(screen.getByRole('button', { name: '编辑旧怀表' }))
  const drawer = await screen.findByTestId('entity-edit-drawer')
  fireEvent.click(within(drawer).getByRole('button', { name: '删除' }))

  const confirm = await screen.findByRole('alertdialog')
  expect(within(confirm).getByText('确定删除该道具吗？此操作不可撤销。')).toBeInTheDocument()
  fireEvent.click(within(confirm).getByRole('button', { name: '确认删除' }))
  await waitFor(() => expect(screen.queryByTestId('entity-edit-drawer')).not.toBeInTheDocument())

  // 仍在清单 tab:行消失,另一道具的行保留。
  expect(screen.queryByRole('button', { name: '编辑旧怀表' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '编辑褪色戏票' })).toBeInTheDocument()
  // 返回总览:卡片消失。
  fireEvent.click(screen.getByRole('tab', { name: '总览' }))
  expect(screen.queryByTestId('entity-card-prop_watch')).not.toBeInTheDocument()
  expect(screen.getByTestId('entity-card-prop_ticket')).toBeInTheDocument()
})

test('上传道具图走 assetStore.upload(prop_image) 并写回 imageAssetId', async () => {
  const { runtime } = renderProps([PROP_TICKET])
  await screen.findByText('褪色戏票')
  const uploadSpy = vi.spyOn(runtime.assetStore, 'upload')
  const file = new File(['png-bytes'], 'ticket.png', { type: 'image/png' })
  fireEvent.change(screen.getByTestId('avatar-input-prop_ticket'), {
    target: { files: [file] },
  })
  await waitFor(() => {
    expect(runtime.entityStore.getProp('prop_ticket' as PropId)?.imageAssetId).toBe('asset_test')
  })
  expect(uploadSpy).toHaveBeenCalledWith(file, 'prop_image')
  const image = await screen.findByRole('img', { name: '褪色戏票' })
  expect(image).toHaveAttribute('src', '/api/assets/asset_test')
})

test('道具卡片通过操作菜单上传和删除图片', async () => {
  const { runtime } = renderProps([PROP_WATCH])
  const card = within(await screen.findByTestId('entity-card-prop_watch'))
  expect(card.getByRole('button', { name: '编辑' })).toBeInTheDocument()
  expect(card.queryByRole('button', { name: '上传' })).not.toBeInTheDocument()
  fireEvent.click(card.getByRole('button', { name: '操作' }))
  expect(await screen.findByRole('menuitem', { name: '上传' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('menuitem', { name: '删除设定图' }))
  const dialog = await screen.findByRole('alertdialog')
  fireEvent.click(within(dialog).getByRole('button', { name: '删除' }))
  await waitFor(() => expect(runtime.entityStore.getProp('prop_watch' as PropId)?.imageAssetId).toBeUndefined())
  expect(runtime.entityStore.getProp('prop_watch' as PropId)?.name).toBe('旧怀表')
})

test('上传失败显示错误提示并保留原道具图', async () => {
  const runtime = createTestRuntime()
  seedProps(runtime, [PROP_WATCH])
  vi.spyOn(runtime.assetStore, 'upload').mockRejectedValue(new Error('network unavailable'))
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <PropsView />
      <Toaster />
    </AppRuntimeContext.Provider>,
  )
  const originalImage = await screen.findByRole('img', { name: '旧怀表' })
  expect(originalImage).toHaveAttribute('src', '/api/assets/asset_watch')
  const file = new File(['png-bytes'], 'watch.png', { type: 'image/png' })

  fireEvent.change(screen.getByTestId('avatar-input-prop_watch'), {
    target: { files: [file] },
  })

  await waitFor(() => expect(screen.getByText('道具图片上传失败，请重试')).toBeVisible())
  expect(runtime.entityStore.getProp('prop_watch' as PropId)?.imageAssetId).toBe('asset_watch')
  expect(screen.getByRole('img', { name: '旧怀表' })).toHaveAttribute('src', '/api/assets/asset_watch')
})

test('已有道具图重抽直接提交，无需确认或编辑提示词', async () => {
  const posted: Record<string, unknown>[] = []
  const runtime = {
    ...createTestRuntime(),
    imageGen: { baseUrl: '/api', dramaId: 'dreamloom', fetchFn: makeImageGenFetch(posted) },
  }
  seedProps(runtime, [PROP_WATCH, PROP_TICKET])
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <PropsView />
    </AppRuntimeContext.Provider>,
  )

  const card = await screen.findByTestId('entity-card-prop_watch')
  fireEvent.click(within(card).getByTestId('gen-image-prop_watch'))
  // 直出模式:不弹确认框或提示词编辑弹窗。
  expect(screen.queryByTestId('image-gen-dialog')).toBeNull()
  expect(screen.queryByRole('alertdialog')).toBeNull()
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toEqual({ entityId: 'prop_watch', kind: 'prop' })
})

test('道具为空时两个 tab 都展示空状态提示', async () => {
  renderProps([])
  await screen.findByTestId('props-view')
  expect(screen.getByRole('heading', { name: '让小物件也有故事' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('tab', { name: '道具清单' }))
  expect(screen.getByRole('heading', { name: '让小物件也有故事' })).toBeInTheDocument()
})
